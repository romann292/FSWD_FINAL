import { BadRequestException } from "@nestjs/common";
import {
  ascii,
  assess,
  evaluate,
  Plan,
  probability,
  search,
  Sky,
  World,
} from "./sky";
import { conclude, State } from "./night";
export const THRESHOLD = 0.7;
/** Visit by decreasing forecast, accepting each station that fits. */
export function greedy(world: Sky, exclude: string[] = [], above = -1) {
  let left = world.budget;
  const ids: string[] = [];
  for (const s of [...world.stations].sort(
    (a, b) => probability(b) - probability(a) || ascii(a.id, b.id),
  )) {
    if (ids.length === world.limit) break;
    if (exclude.includes(s.id) || s.cost > left || probability(s) <= above)
      continue;
    ids.push(s.id);
    left -= s.cost;
  }
  return assess(world, ids);
}
export function changes(from: Plan, to: Plan) {
  return to.pairs
    .map((p, i) => ({
      left: p.left,
      right: p.right,
      from: from.pairs[i].gain,
      to: p.gain,
      change: p.gain - from.pairs[i].gain,
      gained: p.sites.filter((s) => !from.pairs[i].sites.includes(s)),
      lost: from.pairs[i].sites.filter((s) => !p.sites.includes(s)),
    }))
    .filter((p) => p.change || p.gained.length || p.lost.length)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
}
export function compare(
  base: World,
  exclude: string[],
  extra: number,
  manual?: string[],
) {
  if (![0, 1].includes(extra))
    throw new BadRequestException("Invalid budget adjustment");
  const world = { ...base, budget: base.budget + extra };
  const original = search(base);
  const optimum = search(world, exclude);
  const baseline = greedy(world, exclude);
  const threshold = greedy(world, exclude, THRESHOLD);
  return {
    budget: world.budget,
    modelId: base.modelId,
    original,
    optimum,
    greedy: baseline,
    threshold: {
      ...threshold,
      above: THRESHOLD,
      note: threshold.sites.length
        ? null
        : "No station qualifies: the policy makes no deployment",
    },
    manual: manual ? evaluate(world, manual) : null,
    difference: optimum.score - baseline.score,
    fromOriginal: changes(original, optimum),
    fromGreedy: changes(baseline, optimum),
  };
}
export function review(world: World, s: State, omit?: string) {
  if (omit && !s.reports.some((r) => r.station === omit))
    throw new BadRequestException("No reading from " + omit);
  const all = conclude(world, s.reports);
  const now = omit
    ? conclude(
        world,
        s.reports.filter((r) => r.station !== omit),
      )
    : all;
  const leader = all.ranking[0].id;
  return {
    ...now,
    omitted: omit || null,
    published: {
      verdict: all.verdict,
      leader,
      p: all.ranking[0].p,
      afterOmission: now.ranking.find((h) => h.id === leader)!.p,
    },
    supportChanged: all.verdict !== now.verdict,
  };
}
