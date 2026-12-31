import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  ArrayMaxSize,
  IsArray,
  Min,
  Max,
  Length,
} from "class-validator";
import {
  ascii,
  evaluate,
  indistinguishable,
  infer,
  present,
  Report,
  World,
} from "./sky";
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["plan", "lock", "report", "seal"]) action!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(18)
  @IsString({ each: true })
  sites?: string[];
  @IsOptional() @IsString() @Length(1, 40) station?: string;
  @IsOptional() @IsIn(["HIT", "MISS", "CLOUD"]) kind?: Report["kind"];
  @IsOptional() @IsInt() @Min(1) revision?: number;
  @IsOptional() @IsInt() @Min(-60000) @Max(60000) start?: number;
  @IsOptional() @IsInt() @Min(-60000) @Max(60000) end?: number;
}
export class Login {
  @IsIn(["director", "observer", "analyst"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export type State = {
  phase: string;
  version: number;
  sites: string[];
  reports: Report[];
};
export const opening = (): State => ({
  phase: "Draft",
  version: 0,
  sites: [],
  reports: [],
});
export function permit(c: Command, actor: string) {
  if (actor !== (c.action === "report" ? "observer" : "director"))
    throw new ForbiddenException(`The ${actor} may not ${c.action}`);
}
/** Each action admits only its own payload. Null counts as supplied. */
export function shape(c: Command) {
  const bad = (m: string) => new BadRequestException(m);
  if (!c || typeof c !== "object" || Array.isArray(c) || !c.key)
    throw bad("One command object is required");
  const own: Record<string, string[]> = {
    plan: ["sites"],
    lock: [],
    seal: [],
    report:
      c.kind === "HIT"
        ? ["station", "kind", "revision", "start", "end"]
        : ["station", "kind", "revision"],
  };
  const allowed = own[c.action];
  if (!allowed) throw bad("Unknown action");
  const given = c as unknown as Record<string, unknown>;
  for (const f of ["sites", "station", "kind", "revision", "start", "end"]) {
    if (given[f] === undefined && allowed.includes(f))
      throw bad(`${f} is required for this ${c.kind ?? c.action}`);
    if (given[f] !== undefined && !allowed.includes(f))
      throw bad(`${f} does not belong to this ${c.kind ?? c.action}`);
    if (given[f] === null) throw bad(`${f} must not be null`);
  }
  if (c.kind === "HIT" && c.end! <= c.start!)
    throw bad("The last contact must be strictly later than the first");
}
/** Order-free meaning of a validated command, used for key reuse. */
export function meaning(c: Command) {
  const { action, version, sites, station, kind, revision, start, end } = c;
  return JSON.stringify([
    action,
    version,
    sites ? [...sites].sort(ascii) : null,
    station ?? null,
    kind ?? null,
    revision ?? null,
    start ?? null,
    end ?? null,
  ]);
}
export function decide(
  before: State,
  c: Command,
  actor: string,
  world: World = present,
): State {
  permit(c, actor);
  shape({ ...c, key: c.key ?? "replay" });
  if (c.version !== before.version)
    throw new ConflictException(
      `Campaign is at version ${before.version}, not ${c.version}`,
    );
  const state = structuredClone(before);
  const stop = (m: string) => new ConflictException(m);
  if (c.action === "plan") {
    if (state.phase !== "Draft") throw stop("The network is already locked");
    state.sites = evaluate(world, c.sites!).sites;
  } else if (c.action === "lock") {
    if (state.phase !== "Draft") throw stop("The network is already locked");
    if (!state.sites.length) throw stop("Save a plan before locking");
    state.phase = "Live";
  } else if (c.action === "report") {
    if (state.phase !== "Live") throw stop("The campaign is not live");
    if (!state.sites.includes(c.station!))
      throw new BadRequestException(c.station + " is not deployed");
    const last =
      state.reports.find((r) => r.station === c.station)?.revision ?? 0;
    if (c.revision !== last + 1)
      throw stop(`${c.station} expects revision ${last + 1}`);
    const r: Report = {
      station: c.station!,
      kind: c.kind!,
      revision: c.revision!,
    };
    if (c.kind === "HIT") {
      r.start = c.start;
      r.end = c.end;
    }
    state.reports = [
      ...state.reports.filter((o) => o.station !== c.station),
      r,
    ];
  } else {
    if (state.phase !== "Live")
      throw stop("Only a live campaign can be sealed");
    const pending = state.sites.filter(
      (s) => !state.reports.some((r) => r.station === s),
    );
    if (pending.length) throw stop("Still pending: " + pending.join(", "));
    state.phase = "Sealed";
  }
  state.version++;
  return state;
}
export function conclude(world: World, reports: Report[]) {
  const ranking = infer(world, reports);
  const clear = new Set(
    reports.filter((r) => r.kind !== "CLOUD").map((r) => r.station),
  ).size;
  return {
    ranking,
    clear,
    verdict: clear >= 2 && ranking[0].p >= 0.8 ? ranking[0].id : "Inconclusive",
  };
}
export function statement(
  name: string,
  s: State,
  world: World,
  result: ReturnType<typeof conclude>,
) {
  const top = result.ranking[0];
  const pct = (100 * top.p).toFixed(top.p > 0.999 ? 3 : 1) + "%";
  const caveat =
    " This ranks a fixed family of simulated disks; it is not a direct measurement of the asteroid's radius.";
  if (result.verdict === "Inconclusive")
    return (
      `${name} is inconclusive. ${result.clear} station(s) supplied clear readings and the leading candidate ${top.id} holds ${pct}. No radius can be published.` +
      caveat
    );
  const ties = indistinguishable(world, s.sites).find((g) =>
    g.includes(top.id),
  );
  return (
    `Among the ${world.hypotheses.length} candidate disks considered, ${name} supports ${top.id} (radius ${top.radius} km, centre ${top.centre} km) with probability ${pct} from ${result.clear} clear stations.` +
    (ties
      ? ` The deployed stations cannot separate ${ties.join(" and ")}.`
      : "") +
    caveat
  );
}
export function view(s: State, world: World = present, name = "The campaign") {
  const result = conclude(world, s.reports);
  return {
    ...s,
    plan: s.sites.length ? evaluate(world, s.sites) : null,
    posterior: result.ranking,
    verdict: result.verdict,
    clear: result.clear,
    pending: s.sites.filter((i) => !s.reports.some((r) => r.station === i)),
    observations: s.reports.map((r) => {
      const { clock } = world.stations.find((x) => x.id === r.station)!;
      return {
        ...r,
        clock,
        network:
          r.kind === "HIT"
            ? { start: r.start! - clock, end: r.end! - clock }
            : null,
      };
    }),
    indistinguishable: indistinguishable(world, s.sites),
    statement: statement(name, s, world, result),
    catalogueId: world.catalogueId,
    modelId: world.modelId,
    weatherOrigin: world.origin ?? "accepted",
  };
}
export type View = ReturnType<typeof view>;
