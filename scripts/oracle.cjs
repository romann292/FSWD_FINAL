// Independent calculation. It imports nothing from src and uses different
// methods: bitmask enumeration, weather integrated over threshold intervals,
// and pairwise likelihood ratios in base ten.
const inside = (s, h) => (s.y - h.centre) ** 2 < h.radius ** 2;
function contacts(s, h, v) {
  if (!inside(s, h)) return null;
  const root = Math.sqrt(h.radius ** 2 - (s.y - h.centre) ** 2);
  const up = (n) => Math.floor(n + 0.5) || 0;
  return [up(((s.x - root) / v) * 1000), up(((s.x + root) / v) * 1000)];
}
function seen(sites, q) {
  let none = 1;
  for (const z of new Set(sites.map((s) => s.zone))) {
    const cuts = sites.filter((s) => s.zone === z).map((s) => q[s.id]);
    const edges = [0, ...cuts, 1].sort((a, b) => a - b);
    let dark = 0;
    for (let i = 1; i < edges.length; i++) {
      const mid = (edges[i] + edges[i - 1]) / 2;
      if (cuts.every((c) => mid >= c)) dark += edges[i] - edges[i - 1];
    }
    none *= dark;
  }
  return 1 - none;
}
function score(world, sites, q) {
  const all = world.hypotheses.reduce((n, h) => n + h.weight, 0);
  let sum = 0;
  for (let i = 0; i < world.hypotheses.length; i++)
    for (let j = 0; j < i; j++) {
      const [a, b] = [world.hypotheses[i], world.hypotheses[j]];
      const useful = sites.filter((s) => inside(s, a) !== inside(s, b));
      sum += (seen(useful, q) * a.weight * b.weight) / all / all;
    }
  return sum;
}
function best(world, q) {
  const list = [];
  for (let mask = 1; mask < 2 ** world.stations.length; mask++) {
    const sites = world.stations.filter((_, i) => (mask >> i) & 1);
    const cost = sites.reduce((n, s) => n + s.cost, 0);
    if (sites.length > world.limit || cost > world.budget) continue;
    const ids = sites.map((s) => s.id).sort();
    list.push({ ids, cost, score: score(world, sites, q) });
  }
  const top = Math.max(...list.map((l) => l.score));
  const tied = list.filter((l) => top - l.score <= 1e-9);
  tied.sort(
    (a, b) =>
      a.cost - b.cost ||
      a.ids.length - b.ids.length ||
      (a.ids.join("\0") < b.ids.join("\0") ? -1 : 1),
  );
  return { ...tied[0], examined: list.length };
}
function posterior(world, reports) {
  const log = world.hypotheses.map((h) => {
    let l = Math.log10(h.weight);
    for (const r of reports) {
      if (r.kind === "CLOUD") continue;
      const s = world.stations.find((x) => x.id === r.station);
      const c = contacts(s, h, world.speed);
      if (r.kind === "MISS") l += Math.log10(c ? 0.02 : 0.98);
      else if (!c) l += Math.log10(0.02);
      else {
        const a = r.start - s.clock - c[0],
          b = r.end - s.clock - c[1];
        l += Math.log10(0.98) - ((a * a + b * b) / 80000) * Math.log10(Math.E);
      }
    }
    return l;
  });
  return Object.fromEntries(
    world.hypotheses.map((h, i) => [
      h.id,
      1 / log.reduce((n, l) => n + 10 ** (l - log[i]), 0),
    ]),
  );
}
/** Seeded synthetic catalogue within the assessed range. */
function synthetic(seed, n, m) {
  let t = seed;
  const r = () => (t = (t * 48271) % 2147483647) / 2147483647;
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  for (let i = 0; i < 5; i++) r();
  const stations = Array.from({ length: n }, (_, i) => ({
    id: "S" + i,
    x: int(-15, 15),
    y: int(-15, 15),
    zone: "NESW"[int(0, 3)],
    cost: int(1, 5),
    clock: int(-200, 200),
    cloud: int(0, 100),
    humidity: int(0, 100),
    wind: int(0, 25),
  }));
  const hypotheses = Array.from({ length: m }, (_, i) => ({
    id: "D" + i,
    centre: int(-10, 10),
    radius: int(2, 12),
    weight: int(1, 20),
  }));
  const reports = stations.slice(0, 4).map((s, i) => {
    const kind = ["HIT", "MISS", "CLOUD", "HIT"][(i + seed) % 4];
    const start = int(-4000, 1000);
    return {
      station: s.id,
      revision: 1,
      kind,
      ...(kind === "HIT" ? { start, end: start + int(1, 3000) } : {}),
    };
  });
  const speed = int(3, 12),
    budget = int(8, 15),
    limit = int(1, 6);
  return { world: { speed, budget, limit, stations, hypotheses }, reports };
}
module.exports = { contacts, score, best, posterior, synthetic };
