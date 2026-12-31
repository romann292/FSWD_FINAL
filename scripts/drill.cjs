// Healthy run, then the same seed while one replica is lost and restored.
// Uses the native stack: node scripts/drill.cjs
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { start } = require("./stack.cjs");
const { load } = require("./load.cjs");
async function main() {
  fs.mkdirSync("evidence", { recursive: true });
  const s = await start(18200);
  try {
    await s.launch();
    const healthy = await load({
      base: s.base,
      out: "evidence/load-healthy.json",
    });
    const times = {};
    let restore;
    const interrupted = await load({
      base: s.base,
      out: "evidence/load-interrupted.json",
      event: (n) => {
        if (n === 300) {
          times.lost = Date.now();
          s.kill("west");
        }
        if (n === 600)
          restore = s.replica("west").then(() => (times.restored = Date.now()));
      },
    });
    await restore;
    // nginx retries a failed upstream after fail_timeout.
    let west = false;
    for (let i = 0; i < 100 && !west; i++) {
      const r = await fetch(s.base + "/health");
      west = r.headers.get("x-node") === "west";
      if (!west) await s.wait(100);
    }
    times.serving = Date.now();
    const sql = (q) =>
      execFileSync(s.find("psql"), [s.url, "-Atc", q]).toString().trim();
    const report = {
      healthy,
      interrupted,
      incident: {
        westServesAgain: west,
        redundancyLostMs: times.restored - times.lost,
        untilTrafficReturnedMs: times.serving - times.lost,
        lostAt: new Date(times.lost).toISOString(),
        restoredAt: new Date(times.restored).toISOString(),
      },
      database: {
        journalRows: +sql("SELECT count(*) FROM decision"),
        gaps: +sql(
          "SELECT count(*) FROM (SELECT campaign FROM decision GROUP BY 1 HAVING count(*) <> max(version)) g",
        ),
      },
    };
    fs.writeFileSync("evidence/drill.json", JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await s.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
