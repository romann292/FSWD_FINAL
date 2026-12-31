// Second site debate: node scripts/debate.cjs [catalogue] [station] [zone]
const fs = require("node:fs");
const { assess, bind, search, validate } = require("../dist/sky");
const [file = "data/debate.json", station = "Second", zone = "E"] =
  process.argv.slice(2);
const base = validate(JSON.parse(fs.readFileSync(file, "utf8")));
const moved = structuredClone(base);
moved.stations.find((s) => s.id === station).zone = zone;
function plans(input) {
  const world = bind(input),
    rows = [];
  for (let mask = 1; mask < 2 ** world.stations.length; mask++) {
    const ids = world.stations
      .filter((_, i) => (mask >> i) & 1)
      .map((s) => s.id);
    const plan = assess(world, ids);
    if (ids.length <= world.limit && plan.unused >= 0) rows.push(plan);
  }
  return { rows, best: search(world) };
}
const a = plans(base),
  b = plans(moved);
const name = (p) => p.sites.join("+");
console.table(
  a.rows.map((r, i) => ({
    plan: name(r),
    cost: r.cost,
    shared: r.score.toFixed(6),
    moved: b.rows[i].score.toFixed(6),
    chosen: [
      name(r) === name(a.best) && "shared",
      name(r) === name(b.best) && "moved",
    ]
      .filter(Boolean)
      .join(" "),
  })),
);
console.log("Shared zone:", name(a.best), a.best.score);
console.log("Moved to " + zone + ":", name(b.best), b.best.score);
console.log("Value of the move:", b.best.score - a.best.score);
b.best.pairs.forEach((p, i) =>
  console.log(p.left + "/" + p.right, a.best.pairs[i].gain, "->", p.gain),
);
