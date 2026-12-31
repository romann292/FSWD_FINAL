// Same minimal inputs on any build: node scripts/baseline.cjs [folder]
const path = require("node:path");
const root = path.resolve(process.argv[2] || ".");
process.chdir(root);
const S = require(root + "/dist/sky"),
  N = require(root + "/dist/night");
const base = S.present || S.sky;
const attempt = (f) => {
  try {
    return f();
  } catch (e) {
    return "refused: " + e.message;
  }
};
const disk = (id, centre, radius) => ({ id, centre, radius, weight: 1 });
const station = { ...base.stations[0], id: "A", x: 4, y: 0, clock: 100 };
const world = (hypotheses, s = station) => ({
  ...base,
  stations: [s],
  hypotheses,
});
const first = (w, r) => {
  const h = S.infer(w, [{ station: "A", revision: 1, ...r }])[0];
  return h.id + " " + h.p.toFixed(6);
};
const live = { phase: "Live", version: 2, sites: ["Gul", "Dadu"], reports: [] };
const act = (state, c, who = "observer") =>
  attempt(() => {
    const s = N.decide(state, { key: "k", version: state.version, ...c }, who);
    return "accepted, " + s.phase;
  });
const hit = { action: "report", station: "Gul", kind: "HIT", revision: 1 };
const out = {
  "tangent, d = R": attempt(() =>
    S.chord({ x: 0, y: 4 }, { centre: 0, radius: 4 }, 8) ? "HIT" : "MISS",
  ),
  "MISS when the first contact is 0 ms": first(
    world([disk("in", 0, 4), disk("out", 9, 1)]),
    { kind: "MISS" },
  ),
  "HIT at 100..1100 local, clock +100": first(
    world([disk("exact", 0, 4), disk("out", 9, 1)]),
    { kind: "HIT", start: 100, end: 1100 },
  ),
  "HIT one minute late": first(world([disk("a", 0, 4), disk("b", 0, 5)]), {
    kind: "HIT",
    start: 59000,
    end: 60000,
  }),
  "best network": attempt(() => S.search(base).sites.join(" ")),
  "Astore forecast": S.probability(base.stations[0]).toFixed(6),
  "equal contacts": act(live, { ...hit, start: 5, end: 5 }),
  "first report as revision 7": act(live, {
    ...hit,
    revision: 7,
    start: 1,
    end: 5,
  }),
  "seal with one of two reports": act(
    { ...live, reports: [{ station: "Gul", kind: "MISS", revision: 1 }] },
    { action: "seal" },
    "director",
  ),
};
console.log(JSON.stringify(out, null, 2));
