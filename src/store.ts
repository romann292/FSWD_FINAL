import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
} from "@nestjs/common";
import { createClient } from "redis";
import {
  Command,
  State,
  View,
  decide,
  meaning,
  opening,
  permit,
  shape,
  view,
} from "./night";
import { present, World } from "./sky";
import { Baseline1767100000000, Custody1767200000000 } from "./migrations";
import { Counter, Histogram } from "prom-client";
@Entity()
export class Campaign {
  @PrimaryColumn() id!: string;
  @Column("simple-json") state!: State;
  @Column("integer") version!: number;
  @Column("simple-json") world!: World;
}
@Entity()
@Index(["campaign", "version"], { unique: true })
@Index(["campaign", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() campaign!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column() at!: string;
  @Column("simple-json", { nullable: true, select: false })
  response!: View | null;
  @Column("varchar", { nullable: true }) catalogueId!: string | null;
  @Column("varchar", { nullable: true }) modelId!: string | null;
  @Column("varchar", { nullable: true }) request!: string | null;
}
const url = process.env.DATABASE_URL;
const common = { entities: [Campaign, Decision], synchronize: !url };
export const db = new DataSource(
  url
    ? {
        type: "postgres",
        url,
        ...common,
        migrations: [Baseline1767100000000, Custody1767200000000],
        extra: {
          max: Number(process.env.DB_POOL || 12),
          connectionTimeoutMillis: 3000,
          statement_timeout: 10000,
        },
      }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "umbra.sqlite",
        autoSave: true,
        ...common,
      },
);
const reads = new Counter({
  name: "umbra_cache_reads_total",
  help: "Campaign reads by cache outcome",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "umbra_decisions_total",
  help: "Newly accepted decisions",
  labelNames: ["action"],
});
const replays = new Counter({
  name: "umbra_replayed_commands_total",
  help: "Repeated commands answered from the journal",
});
const lockWait = new Histogram({
  name: "umbra_lock_wait_seconds",
  help: "Wait for the per-campaign lock",
  buckets: [0.001, 0.005, 0.02, 0.1, 0.5, 1, 3],
});
const cache = process.env.REDIS_URL
  ? createClient({
      url: process.env.REDIS_URL,
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 500,
        reconnectStrategy: (n) => Math.min(200 * 2 ** n, 5000),
      },
    })
  : null;
let warned = 0;
cache?.on("error", () => {
  if (Date.now() - warned > 10000) {
    warned = Date.now();
    console.warn(JSON.stringify({ level: "warn", event: "cache_offline" }));
  }
});
/** A slow cache must never cost more than reading the database. */
const soon = <T>(work: Promise<T>) =>
  Promise.race([
    work,
    new Promise<never>((_, no) =>
      setTimeout(() => no(new Error("cache timeout")), 100).unref(),
    ),
  ]);
export async function init() {
  await db.initialize();
  if (url && (await db.showMigrations()))
    throw new Error("Pending migrations: run node dist/migrate.js first");
  if (cache) void cache.connect().catch(() => {});
}
const TTL = 300;
@Injectable()
export class Ledger {
  private tail: Promise<unknown> = Promise.resolve();
  async world(id?: string): Promise<World> {
    if (!id) return present;
    const c = await db.getRepository(Campaign).findOneBy({ id });
    return c?.world ?? present;
  }
  events(id: string, upTo?: number) {
    const q = db
      .getRepository(Decision)
      .createQueryBuilder("d")
      .where("d.campaign = :id", { id });
    if (upTo !== undefined) q.andWhere("d.version <= :upTo", { upTo });
    return q.orderBy("d.version", "ASC").getMany();
  }
  private async at(id: string, cut?: number) {
    const row = await db
      .getRepository(Campaign)
      .findOne({ select: { id: true, version: true }, where: { id } });
    const last = row?.version ?? 0;
    if (cut !== undefined && (!Number.isInteger(cut) || cut < 0 || cut > last))
      throw new BadRequestException(
        `Unknown version: ${id} has decisions 0 to ${last}`,
      );
    return cut ?? last;
  }
  async state(id: string, cut?: number): Promise<State> {
    const n = await this.at(id, cut);
    if (!n) return opening();
    return (await db
      .getRepository(Decision)
      .findOneBy({ campaign: id, version: n }))!.snapshot;
  }
  /**
   * PostgreSQL always names the current version. Redis holds only immutable
   * versioned views, so no invalidation race can expose an older decision.
   */
  async read(id: string, cut?: number): Promise<View> {
    const n = await this.at(id, cut);
    if (!n) return view(opening(), await this.world(id), id);
    const k = `umbra:view:2:${id}:${n}`;
    if (cache?.isReady) {
      const hit = await soon(cache.get(k)).catch(() => null);
      if (hit) {
        reads.inc({ result: "hit" });
        return JSON.parse(hit);
      }
      reads.inc({ result: "miss" });
    } else reads.inc({ result: "bypass" });
    const data = await this.stored(id, n);
    if (cache?.isReady)
      await soon(cache.set(k, JSON.stringify(data), { EX: TTL })).catch(
        () => null,
      );
    return data;
  }
  private async stored(id: string, version: number): Promise<View> {
    const d = await db
      .getRepository(Decision)
      .createQueryBuilder("d")
      .addSelect("d.response")
      .where("d.campaign = :id AND d.version = :version", { id, version })
      .getOneOrFail();
    // Rows written by the starter carry no response; derive it.
    return d.response ?? view(d.snapshot, await this.world(id), id);
  }
  async apply(id: string, c: Command, actor: string, request = "") {
    permit(c, actor);
    shape(c);
    const run = () =>
      db.transaction(async (manager) => {
        // Lock order: advisory campaign lock, campaign row, journal insert.
        // The advisory lock also orders the first decision, when no row exists.
        if (url) {
          const stop = lockWait.startTimer();
          await manager.query("SET LOCAL lock_timeout = '3s'");
          await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            id,
          ]);
          stop();
        }
        const repo = manager.getRepository(Campaign);
        const journal = manager.getRepository(Decision);
        const prev = await journal
          .createQueryBuilder("d")
          .addSelect("d.response")
          .where("d.campaign = :id AND d.key = :key", { id, key: c.key })
          .getOne();
        let night = await repo.findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        if (prev) {
          if (prev.actor !== actor || meaning(prev.command) !== meaning(c))
            throw new ConflictException(
              "This command key already identifies a different decision",
            );
          return {
            replayed: true,
            data: prev.response ?? view(prev.snapshot, night!.world, id),
          };
        }
        if (!night)
          night = repo.create({
            id,
            state: opening(),
            version: 0,
            world: present,
          });
        night.state = decide(night.state, c, actor, night.world);
        night.version = night.state.version;
        await repo.save(night);
        const data = view(night.state, night.world, id);
        await journal.insert({
          campaign: id,
          version: night.version,
          key: c.key,
          actor,
          command: c,
          snapshot: night.state,
          response: data,
          catalogueId: night.world.catalogueId,
          modelId: night.world.modelId,
          request,
          at: new Date().toISOString(),
        });
        return { replayed: false, data };
      });
    const op = url ? run() : this.tail.then(run);
    if (!url)
      this.tail = op.then(
        () => {},
        () => {},
      );
    const { replayed, data } = await op;
    if (replayed) replays.inc();
    else commits.inc({ action: c.action });
    return { replayed, data };
  }
}
