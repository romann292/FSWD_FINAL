const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const S = require("../dist/sky"),
  N = require("../dist/night"),
  C = require("../dist/compare"),
  O = require("../scripts/oracle.cjs");
const w = S.present;
const near = (a, b, e = 1e-9) =>
  assert.ok(Math.abs(a - b) <= e, `${a} is not near ${b}`);
const meridian = JSON.parse(fs.readFileSync("data/meridian.json", "utf8"));
const play = (n, world = w) =>
  meridian
    .slice(0, n)
    .reduce(
      (s, a) =>
        N.decide(
          s,
          { ...a, version: s.version },
          a.action === "report" ? "observer" : "director",
          world,
        ),
      N.opening(),
    );
const status = (code) => (e) => e.getStatus?.() === code;

test("a tangent station is a MISS", () => {
  assert.equal(S.chord({ x: 0, y: 4 }, { centre: 0, radius: 4 }, 8), null);
  assert.equal(S.duration({ y: 4 }, { centre: 0, radius: 4 }, 8), 0);
});
test("halves round towards positive infinity", () => {
  // Contacts at -0.5 and 0.5 ms, then at -1.5 and -0.5 ms.
  const h = { centre: 0, radius: 0.5 };
  assert.deepEqual(S.chord({ x: 0, y: 0 }, h, 1000), { start: 0, end: 1 });
  assert.deepEqual(S.chord({ x: -1, y: 0 }, h, 1000), { start: -1, end: 0 });
});
test("a zero first contact still counts as a disappearance", () => {
  const world = {
    ...w,
    stations: [{ ...w.stations[0], id: "A", x: 4, y: 0, clock: 0 }],
    hypotheses: [
      { id: "in", centre: 0, radius: 4, weight: 1 },
      { id: "out", centre: 9, radius: 1, weight: 1 },
    ],
  };
  const r = S.infer(world, [{ station: "A", kind: "MISS", revision: 1 }]);
  assert.equal(r[0].id, "out");
  near(r[0].p, 0.98);
});
test("shared weather zones do not add independent chances", () => {
  const base = { x: 0, cost: 1, clock: 0 };
  const world = {
    speed: 1,
    budget: 9,
    limit: 2,
    stations: [
      { ...base, id: "a", y: 0, zone: "W", p: 0.5 },
      { ...base, id: "b", y: 1, zone: "W", p: 0.4 },
    ],
    hypotheses: [
      { id: "A", centre: 0, radius: 2, weight: 1 },
      { id: "B", centre: 9, radius: 2, weight: 1 },
    ],
  };
  near(S.evaluate(world, ["a", "b"]).score, 0.125); // 0.5 * 1/2 * 1/2
  world.stations[1].zone = "E";
  near(S.evaluate(world, ["a", "b"]).score, 0.175); // (1 - 0.5 * 0.6) / 4
});
test("reference optimum agrees with independent enumeration", () => {
  const q = Object.fromEntries(w.stations.map((s) => [s.id, s.p]));
  const a = S.search(w),
    b = O.best(w, q);
  assert.deepEqual(a.sites, b.ids);
  assert.equal(a.examined, b.examined);
  near(a.score, b.score, 1e-12);
});
test("40 seeded campaigns agree with the oracle", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const c = O.synthetic(seed, 6 + (seed % 6), 3 + (seed % 8));
    const world = S.bind(c.world);
    const q = Object.fromEntries(world.stations.map((s) => [s.id, s.p]));
    const a = S.search(world),
      b = O.best(world, q);
    assert.deepEqual(a.sites, b.ids, "seed " + seed);
    near(a.score, b.score, 1e-12);
    const p = O.posterior(world, c.reports);
    for (const h of S.infer(world, c.reports)) near(h.p, p[h.id], 1e-9);
  }
});
test("ties prefer cost, then count, then ASCII order", () => {
  const s = (id, cost) => ({
    id,
    x: 0,
    y: 0,
    zone: "W",
    clock: 0,
    cost,
    p: 0.5,
  });
  const world = {
    speed: 1,
    budget: 9,
    limit: 3,
    stations: [s("b", 2), s("a", 2), s("Z", 2), s("c", 3)],
    hypotheses: [
      { id: "A", centre: 0, radius: 2, weight: 1 },
      { id: "B", centre: 9, radius: 2, weight: 1 },
    ],
  };
  assert.deepEqual(S.search(world).sites, ["Z"]);
});
test("exclusions that leave nothing give a readable refusal", () =>
  assert.throws(
    () =>
      S.search(
        w,
        w.stations.map((s) => s.id),
      ),
    /No feasible deployment/,
  ));
test("largest catalogue is searched exhaustively in bounded time", () => {
  const c = O.synthetic(7, 18, 10).world;
  const t = performance.now();
  const r = S.search(S.bind({ ...c, limit: 6, budget: 1000 }));
  assert.equal(r.examined, 31179); // sum of C(18,k) for k = 1..6
  assert.ok(performance.now() - t < 5000);
});
test("Meridian matches the independent posterior", () => {
  const s = play(9),
    v = N.view(s),
    p = O.posterior(w, s.reports);
  assert.equal(v.verdict, "H4");
  v.posterior.forEach((h) => near(h.p, p[h.id], 1e-12));
  assert.deepEqual(v.observations.find((o) => o.station === "Gul").network, {
    start: -1375,
    end: 1125,
  });
});
test("the distribution preserved after Dadu is inconclusive", () => {
  const v = N.view(play(4));
  assert.equal(v.verdict, "Inconclusive");
  near(v.posterior[0].p, 0.6014275164, 1e-9);
});
test("extreme evidence stays finite and sums to one", () => {
  const reports = w.stations.map((s) => ({
    station: s.id,
    kind: "HIT",
    revision: 1,
    start: 59000,
    end: 60000,
  }));
  const r = S.infer(w, reports);
  assert.ok(r.every((h) => Number.isFinite(h.p)));
  near(
    r.reduce((n, h) => n + h.p, 0),
    1,
    1e-6,
  );
});
test("cloud leaves the priors and cannot support a claim", () => {
  const r = N.conclude(
    w,
    ["Gul", "Dadu"].map((station) => ({ station, kind: "CLOUD", revision: 1 })),
  );
  assert.equal(r.verdict, "Inconclusive");
  assert.equal(r.clear, 0);
  near(r.ranking[0].p, 0.22);
});
test("one clear station is never enough", () => {
  const world = {
    ...w,
    hypotheses: w.hypotheses.map((h) => ({
      ...h,
      weight: h.id === "H4" ? 1e6 : 1,
    })),
  };
  const r = N.conclude(world, [
    { station: "Bannu", kind: "MISS", revision: 1 },
  ]);
  assert.ok(r.ranking[0].p > 0.8);
  assert.equal(r.verdict, "Inconclusive");
});
test("identical disks share support and are reported together", () => {
  const h = w.hypotheses[3];
  const world = { ...w, hypotheses: [...w.hypotheses, { ...h, id: "H9" }] };
  const v = N.view(play(9, world), world);
  assert.deepEqual(v.indistinguishable, [["H4", "H9"]]);
  assert.deepEqual(
    v.posterior.slice(0, 2).map((x) => x.id),
    ["H4", "H9"],
  );
  assert.equal(v.verdict, "Inconclusive");
});
test("payloads must belong to their action", () => {
  const live = play(2),
    base = { version: 2, action: "report", station: "Gul", revision: 1 };
  for (const extra of [
    { kind: "MISS", start: 1, end: 2 },
    { kind: "HIT", start: 5, end: 5 },
    { kind: "HIT", start: 5 },
    { kind: "HIT", start: null, end: 5 },
    { kind: "CLOUD", sites: ["Gul"] },
  ])
    assert.throws(
      () => N.decide(live, { ...base, ...extra }, "observer"),
      status(400),
    );
});
test("revisions advance by exactly one", () => {
  const live = play(3),
    c = { version: 3, action: "report", station: "Bannu", kind: "CLOUD" };
  for (const revision of [1, 3])
    assert.throws(
      () => N.decide(live, { ...c, revision }, "observer"),
      status(409),
    );
  assert.equal(
    N.decide(live, { ...c, revision: 2 }, "observer").reports[0].revision,
    2,
  );
});
test("sealing waits for every deployed station and is final", () => {
  const seal = (s) =>
    N.decide(s, { version: s.version, action: "seal" }, "director");
  assert.throws(() => seal(play(6)), /Still pending: Kaghan/);
  assert.throws(() => seal(play(9)), status(409));
});
test("command meaning ignores site order only", () => {
  const c = { action: "plan", version: 0, sites: ["Gul", "Dadu"] };
  assert.equal(N.meaning(c), N.meaning({ ...c, sites: ["Dadu", "Gul"] }));
  assert.notEqual(N.meaning(c), N.meaning({ ...c, version: 1 }));
});
test("invalid catalogues are refused in plain language", () => {
  const cases = [
    [(c) => (c.stations[1].id = c.stations[0].id), /Astore is duplicated/],
    [(c) => (c.stations[0].cost = 0), /Astore: cost/],
    [(c) => (c.hypotheses[0].weight = -1), /H1: weight/],
    [(c) => (c.stations[2].x = null), /Chitral: x/],
    [(c) => (c.speed = Infinity), /Speed/],
    [(c) => (c.stations[0].cloud = 140), /cloud must lie/],
    [(c) => (c.limit = 7), /limit/],
    [(c) => (c.budget = 1), /affordable/],
  ];
  for (const [damage, message] of cases) {
    const c = structuredClone(S.sky);
    damage(c);
    assert.throws(() => S.validate(c), message);
  }
});
test("absent weather uses the constant forecast", () =>
  assert.equal(
    S.forecast({ ...w.stations[0], cloud: null }).p,
    S.model.constant,
  ));
test("training from a clean run recreates the model", () => {
  const file = require("node:os").tmpdir() + "/umbra-model.json";
  require("node:child_process").execFileSync(process.execPath, [
    "scripts/train.cjs",
    file,
  ]);
  const again = JSON.parse(fs.readFileSync(file, "utf8"));
  again.w.forEach((v, i) => near(v, S.model.w[i], 1e-9));
  near(again.brier, S.model.brier, 1e-9);
  const { archive } = require("../dist/archive");
  near(archive().candidates.logistic.brier, S.model.brier, 1e-12);
});
test("greedy and threshold policies are reported beside the optimum", () => {
  const c = C.compare(w, [], 0);
  assert.ok(c.optimum.score > c.greedy.score);
  const none = C.greedy(w, [], 0.99);
  assert.deepEqual([none.sites, none.score], [[], 0]);
});
