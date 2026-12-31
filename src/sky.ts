import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
export type Station = {
  id: string;
  x: number;
  y: number;
  zone: string;
  cost: number;
  clock: number;
  cloud?: number | null;
  humidity?: number | null;
  wind?: number | null;
  /** Forecast frozen with the campaign. */
  p?: number;
};
export type Body = {
  id: string;
  centre: number;
  radius: number;
  weight: number;
};
export type Sky = {
  speed: number;
  budget: number;
  limit: number;
  stations: Station[];
  hypotheses: Body[];
};
export type Model = {
  version: string;
  w: number[];
  scale: { cloud: number; humidity: number; wind: number };
  constant: number;
  brier: number;
  [extra: string]: unknown;
};
/** Everything a campaign needs to stay reproducible. */
export type World = Sky & {
  catalogueId: string;
  modelId: string;
  origin?: string;
};
export type Report = {
  station: string;
  kind: "HIT" | "MISS" | "CLOUD";
  start?: number;
  end?: number;
  revision: number;
};
export const read = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));
/** ASCII order: localeCompare depends on the machine's locale. */
export const ascii = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
/** Returns plain-language problems; an empty list admits the catalogue. */
export function problems(input: any): string[] {
  const out: string[] = [];
  if (!input || typeof input !== "object")
    return ["The catalogue is not an object"];
  const positive = (v: unknown, name: string) => {
    if (!finite(v) || v <= 0) out.push(name + " must be a positive number");
  };
  positive(input.speed, "Speed");
  positive(input.budget, "Budget");
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 6)
    out.push("Deployment limit must be a whole number from 1 to 6");
  const list = (v: unknown, name: string, lo: number, hi: number): any[] => {
    if (!Array.isArray(v) || v.length < lo || v.length > hi) {
      out.push(`The catalogue needs ${lo} to ${hi} ${name}`);
      return Array.isArray(v) ? v : [];
    }
    return v;
  };
  const stations = list(input.stations, "stations", 6, 18);
  const disks = list(input.hypotheses, "candidate disks", 3, 10);
  const identify = (rows: any[], name: string) => {
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      if (typeof r?.id !== "string" || !/^[^,\s][^,]{0,39}$/.test(r.id))
        out.push(`${name} ${i + 1} has no usable identifier`);
      else if (seen.has(r.id))
        out.push(`${name} identifier ${r.id} is duplicated`);
      else seen.add(r.id);
    });
  };
  identify(stations, "Station");
  identify(disks, "Candidate");
  for (const s of stations) {
    const n = "Station " + s?.id;
    for (const f of ["x", "y", "clock"])
      if (!finite(s?.[f])) out.push(`${n}: ${f} must be a finite number`);
    positive(s?.cost, n + ": cost");
    if (typeof s?.zone !== "string" || !s.zone)
      out.push(n + ": weather zone is missing");
    for (const [f, top] of [
      ["cloud", 100],
      ["humidity", 100],
      ["wind", 150],
    ] as const) {
      const v = s?.[f];
      // Absent readings are allowed and fall back to the constant forecast.
      if (v !== undefined && v !== null && (!finite(v) || v < 0 || v > top))
        out.push(`${n}: ${f} must lie between 0 and ${top}`);
    }
  }
  for (const h of disks) {
    const n = "Candidate " + h?.id;
    if (!finite(h?.centre)) out.push(n + ": centre must be a finite number");
    positive(h?.radius, n + ": radius");
    positive(h?.weight, n + ": weight");
  }
  if (!out.length && !stations.some((s) => s.cost <= input.budget))
    out.push("No station is affordable within the budget");
  return out;
}
export function validate(input: any): Sky {
  const found = problems(input);
  if (found.length)
    throw new Error("Catalogue rejected: " + found.join("; ") + ".");
  return input;
}
export const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

export const model: Model = read("model");
function admit(): Sky {
  try {
    return validate(read("sky"));
  } catch (e) {
    // Stop before serving anything, with the reason and no stack trace.
    console.error((e as Error).message);
    process.exit(1);
  }
}
export const sky: Sky = admit();

export function forecast(s: Station, m: Model = model) {
  if (![s.cloud, s.humidity, s.wind].every(finite))
    return { p: m.constant, source: "constant (weather reading absent)" };
  // Divisors live in the model file, so training and inference cannot drift.
  const x = [
    1,
    s.cloud! / m.scale.cloud,
    s.humidity! / m.scale.humidity,
    s.wind! / m.scale.wind,
  ];
  const z = x.reduce((a, b, i) => a + b * m.w[i], 0);
  return { p: 1 / (1 + Math.exp(-z)), source: m.version };
}
export const probability = (s: Station) => s.p ?? forecast(s).p;

/** Freeze a catalogue together with the forecasts of one model. */
export function bind(world: Sky, m: Model = model, constant = false): World {
  const { speed, budget, limit, hypotheses } = world;
  return {
    speed,
    budget,
    limit,
    stations: world.stations.map(({ p: _old, ...s }) => ({
      ...s,
      p: constant ? m.constant : forecast(s, m).p,
    })),
    hypotheses,
    catalogueId: digest({
      speed,
      budget,
      limit,
      stations: world.stations.map(({ p: _old, ...s }) => s),
      hypotheses,
    }),
    modelId: constant ? "constant-of-" + m.version : m.version,
  };
}
export const present: World = bind(sky);

/** Math.round already resolves exact halves towards +infinity. */
const ms = (v: number) => Math.round(v) + 0;
export function chord(
  s: Pick<Station, "x" | "y">,
  h: Pick<Body, "centre" | "radius">,
  v: number,
) {
  const d = Math.abs(s.y - h.centre);
  if (d >= h.radius) return null; // a tangent has no measurable duration
  const half = Math.sqrt((h.radius - d) * (h.radius + d));
  return {
    start: ms((1000 * (s.x - half)) / v),
    end: ms((1000 * (s.x + half)) / v),
  };
}

/** Full-precision time inside the shadow, for display only. */
export function duration(
  s: Pick<Station, "y">,
  h: Pick<Body, "centre" | "radius">,
  v: number,
) {
  const d = Math.abs(s.y - h.centre);
  return d >= h.radius
    ? 0
    : (2000 * Math.sqrt((h.radius - d) * (h.radius + d))) / v;
}

export type Pair = {
  left: string;
  right: string;
  sites: string[];
  zones: { zone: string; m: number; sites: string[] }[];
  probability: number;
  gain: number;
};
/** Scores any selection, including an empty one, without judging it. */
export function assess(world: Sky, ids: string[]) {
  const sites = world.stations
    .filter((s) => ids.includes(s.id))
    .sort((a, b) => ascii(a.id, b.id));
  const cost = sites.reduce((n, s) => n + s.cost, 0);
  const total = world.hypotheses.reduce((n, h) => n + h.weight, 0);
  const disks = [...world.hypotheses].sort((a, b) => ascii(a.id, b.id));
  const pairs: Pair[] = [];
  let score = 0;
  disks.forEach((a, i) =>
    disks.slice(i + 1).forEach((b) => {
      const useful = sites.filter(
        (s) => !!chord(s, a, world.speed) !== !!chord(s, b, world.speed),
      );
      const zones = [...new Set(useful.map((s) => s.zone))]
        .sort(ascii)
        .map((zone) => {
          const local = useful.filter((s) => s.zone === zone);
          // One shared threshold per zone: only its best forecast matters.
          return {
            zone,
            m: Math.max(...local.map(probability)),
            sites: local.map((s) => s.id),
          };
        });
      const p = 1 - zones.reduce((q, z) => q * (1 - z.m), 1);
      const gain = p * (a.weight / total) * (b.weight / total);
      score += gain;
      pairs.push({
        left: a.id,
        right: b.id,
        sites: useful.map((s) => s.id),
        zones,
        probability: p,
        gain,
      });
    }),
  );
  return {
    sites: sites.map((s) => s.id),
    cost,
    unused: world.budget - cost,
    score,
    pairs,
  };
}
export type Plan = ReturnType<typeof assess>;
export function evaluate(world: Sky, ids: string[]): Plan {
  const bad = (why: string) => new BadRequestException(why);
  if (!Array.isArray(ids) || !ids.length || (ids.length === 1 && !ids[0]))
    throw bad("Select at least one station");
  if (new Set(ids).size !== ids.length)
    throw bad("A station is selected twice");
  const unknown = ids.find((i) => !world.stations.some((s) => s.id === i));
  if (unknown !== undefined) throw bad("Unknown station " + unknown);
  if (ids.length > world.limit)
    throw bad(`At most ${world.limit} stations may be deployed`);
  const plan = assess(world, ids);
  if (plan.cost > world.budget)
    throw bad(`The plan costs ${plan.cost} of ${world.budget} credits`);
  return plan;
}
export const TIE = 1e-9;
/**
 * Exhaustive search over affordable subsets. At most sum C(18,k), k=1..6 =
 * 31,179 plans exist, so every one is scored and the optimum is exact.
 */
export function search(world: Sky, excluded: string[] = []) {
  const pool = world.stations
    .filter((s) => !excluded.includes(s.id))
    .sort((a, b) => ascii(a.id, b.id));
  const total = world.hypotheses.reduce((n, h) => n + h.weight, 0);
  const zones = [...new Set(pool.map((s) => s.zone))];
  const pairs: { weight: number; seen: boolean[] }[] = [];
  const hit = pool.map((s) =>
    world.hypotheses.map((h) => !!chord(s, h, world.speed)),
  );
  world.hypotheses.forEach((a, i) =>
    world.hypotheses.slice(i + 1).forEach((b, k) =>
      pairs.push({
        weight: (a.weight / total) * (b.weight / total),
        seen: hit.map((row) => row[i] !== row[i + 1 + k]),
      }),
    ),
  );
  const q = pool.map(probability),
    zone = pool.map((s) => zones.indexOf(s.zone));
  const found: { ids: number[]; cost: number; score: number }[] = [];
  let top = -1;
  function visit(from: number, ids: number[], cost: number) {
    if (ids.length) {
      let score = 0;
      for (const p of pairs) {
        const m = new Array(zones.length).fill(0);
        for (const i of ids)
          if (p.seen[i] && q[i] > m[zone[i]]) m[zone[i]] = q[i];
        score += p.weight * (1 - m.reduce((r, v) => r * (1 - v), 1));
      }
      if (score > top) top = score;
      found.push({ ids, cost, score });
    }
    if (ids.length === world.limit) return;
    for (let i = from; i < pool.length; i++)
      if (cost + pool[i].cost <= world.budget)
        visit(i + 1, [...ids, i], cost + pool[i].cost);
  }
  visit(0, [], 0);
  if (!found.length)
    throw new BadRequestException(
      "No feasible deployment remains after these exclusions",
    );
  const name = (ids: number[]) => ids.map((i) => pool[i].id);
  const order = (a: string[], b: string[]) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++)
      if (a[i] !== b[i]) return ascii(a[i], b[i]);
    return a.length - b.length;
  };
  // Ties are measured from the global maximum, never from a running best.
  const best = found
    .filter((f) => f.score >= top - TIE)
    .sort(
      (a, b) =>
        a.cost - b.cost ||
        a.ids.length - b.ids.length ||
        order(name(a.ids), name(b.ids)),
    )[0];
  return { ...assess(world, name(best.ids)), examined: found.length };
}

export const SIGMA = 200;
export function infer(world: Sky, reports: Report[]) {
  const total = world.hypotheses.reduce((n, h) => n + h.weight, 0);
  const rows = world.hypotheses.map((h) => {
    let log = 0;
    const factors = reports.map((r) => {
      const station = world.stations.find((s) => s.id === r.station)!;
      const predicted = chord(station, h, world.speed);
      let l = 0;
      if (r.kind === "HIT" && predicted) {
        // local = network + clock, therefore network = local - clock
        const a = r.start! - station.clock - predicted.start,
          b = r.end! - station.clock - predicted.end;
        l = Math.log(0.98) - (a * a + b * b) / (2 * SIGMA ** 2);
      } else if (r.kind === "HIT") l = Math.log(0.02);
      else if (r.kind === "MISS") l = Math.log(predicted ? 0.02 : 0.98);
      log += l;
      return {
        station: r.station,
        likelihood: Math.exp(l),
        log: l,
        predicted,
      };
    });
    return { ...h, prior: h.weight / total, log, factors };
  });
  // Shift by the largest exponent so the best supported disk keeps exp(0).
  const top = Math.max(...rows.map((r) => r.log));
  // Raw weights stay outside the exponent, so priors remain exact.
  const share = (r: (typeof rows)[number]) => r.weight * Math.exp(r.log - top);
  const sum = rows.reduce((n, r) => n + share(r), 0);
  return rows
    .map((r) => ({ ...r, p: share(r) / sum }))
    .sort((a, b) => b.p - a.p || ascii(a.id, b.id));
}
/** Disks whose contact predictions agree at every deployed station. */
export function indistinguishable(world: Sky, sites: string[]) {
  const groups = new Map<string, string[]>();
  const used = world.stations.filter((s) => sites.includes(s.id));
  if (!used.length) return [];
  for (const h of world.hypotheses) {
    const k = JSON.stringify(
      used.map((s) => {
        const c = chord(s, h, world.speed);
        return c && [c.start, c.end];
      }),
    );
    groups.set(k, [...(groups.get(k) ?? []), h.id]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}
