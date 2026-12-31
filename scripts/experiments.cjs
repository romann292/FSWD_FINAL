// Reproduces the planning and reconstruction figures in the report, offline.
const fs = require("node:fs");
const S = require("../dist/sky");
const { compare } = require("../dist/compare");
const { opening, decide, view, conclude, statement } = require("../dist/night");
const O = require("./oracle.cjs");
const brief = (p) => ({ sites: p.sites, cost: p.cost, score: p.score });
const w = S.present,
  c = compare(w, [], 0),
  flat = compare(S.bind(S.sky, S.model, true), [], 0).optimum;
const q = Object.fromEntries(w.stations.map((s) => [s.id, s.p]));
let s = opening();
const rehearsal = [];
for (const a of JSON.parse(fs.readFileSync("data/meridian.json", "utf8"))) {
  const actor = a.action === "report" ? "observer" : "director";
  s = decide(s, { ...a, version: s.version }, actor);
  const v = view(s, w, "Meridian");
  rehearsal.push({
    version: v.version,
    action: [a.action, a.station, a.kind].filter(Boolean).join(" "),
    verdict: v.verdict,
    p: Object.fromEntries(v.posterior.map((h) => [h.id, h.p])),
  });
}
const final = view(s, w, "Meridian");
const clouds = s.reports.map((r) => ({
  station: r.station,
  revision: r.revision,
  kind: "CLOUD",
}));
const big = O.synthetic(7, 18, 10).world;
Object.assign(big, { limit: 6, budget: 1000 });
const t = performance.now(),
  hard = S.search(S.bind(big)),
  ms = performance.now() - t;
const result = {
  recommended: { ...brief(c.optimum), examined: c.optimum.examined },
  independent: O.best(w, q),
  bestForecastFirst: brief(c.greedy),
  above70: brief(c.threshold),
  extraCredit: brief(compare(w, [], 1).optimum),
  constantForecast: {
    ...brief(flat),
    underTrainedModel: S.assess(w, flat.sites).score,
  },
  removals: c.optimum.sites.map((id) => {
    const r = compare(w, [id], 0);
    return { removed: id, ...brief(r.optimum), largest: r.fromOriginal[0] };
  }),
  forecasts: q,
  meridian: {
    rehearsal,
    observations: final.observations,
    statement: final.statement,
    independent: O.posterior(w, s.reports),
    allCloud: statement("Meridian", s, w, conclude(w, clouds)),
    omissions: s.reports.map((r) => {
      const x = conclude(
        w,
        s.reports.filter((o) => o !== r),
      );
      const { id, p } = x.ranking[0];
      return { without: r.station, verdict: x.verdict, leader: id, p };
    }),
  },
  largestSearch: { stations: 18, disks: 10, examined: hard.examined, ms },
};
console.log(JSON.stringify(result, null, 2));
