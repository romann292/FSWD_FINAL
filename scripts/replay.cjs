// Recomputes a campaign offline: node scripts/replay.cjs FILE [decision]
const fs = require("node:fs");
const { opening, decide, view } = require("../dist/night");
const { present } = require("../dist/sky");
const same = (a, b) => {
  if (typeof a === "number" && typeof b === "number")
    return Math.abs(a - b) <= 1e-12;
  if (a && b && typeof a === "object" && typeof b === "object")
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) =>
      same(a[k], b[k]),
    );
  return a === b;
};
function replay(file, wanted) {
  const input = JSON.parse(fs.readFileSync(file, "utf8"));
  const bundle = Array.isArray(input) ? null : input;
  const rows = bundle ? bundle.events : input;
  const world = bundle ? bundle.opening.world : present;
  const cut = Number(wanted ?? rows.length);
  if (!Number.isInteger(cut) || cut < 0 || cut > rows.length)
    throw Error("Unknown decision");
  let state = opening(),
    divergence = null;
  for (const e of rows.slice(0, cut)) {
    if (e.version !== state.version + 1) throw Error("Unexpected sequence");
    try {
      state = decide(state, e.command, e.actor, world);
    } catch (x) {
      divergence = { version: e.version, reason: x.message };
      break;
    }
    if (!same(state, e.snapshot)) {
      divergence = { version: e.version, reason: "state differs" };
      break;
    }
  }
  const name = bundle?.campaign ?? rows[0]?.campaign ?? "campaign";
  const v = view(state, world, name);
  let publication = "not supplied for this decision";
  if (bundle && !divergence && cut === bundle.version) {
    // A JSON round trip removes undefined members before comparing.
    const ok = same(JSON.parse(JSON.stringify(v)), bundle.publication);
    publication = ok ? "matches" : "differs";
    if (!ok) divergence = { version: cut, reason: "published result differs" };
  }
  return { ...v, name, divergence, publication };
}
module.exports = { replay };
if (require.main === module) {
  if (!process.argv[2]) throw Error("Pass an exported publication or journal");
  const v = replay(process.argv[2], process.argv[3]);
  console.log(
    JSON.stringify(
      {
        campaign: v.name,
        version: v.version,
        phase: v.phase,
        sites: v.sites,
        reports: v.reports,
        posterior: v.posterior.map(({ id, p }) => ({ id, p })),
        total: v.posterior.reduce((n, h) => n + h.p, 0),
        verdict: v.verdict,
        catalogueId: v.catalogueId,
        modelId: v.modelId,
        publication: v.publication,
        earliestDivergence: v.divergence,
      },
      null,
      2,
    ),
  );
  if (v.divergence) process.exitCode = 1;
}
