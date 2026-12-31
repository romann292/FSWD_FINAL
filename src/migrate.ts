import "reflect-metadata";
import { db } from "./store";
/** node dist/migrate.js [down] : a controlled step, run before the API. */
async function main() {
  await db.initialize();
  if (process.argv[2] === "down") {
    await db.undoLastMigration();
    console.log("Reverted the latest migration");
  } else {
    const done = await db.runMigrations({ transaction: "all" });
    console.log("Applied:", done.map((m) => m.name).join(", ") || "nothing");
  }
  await db.destroy();
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
