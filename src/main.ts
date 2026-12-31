import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  Controller,
  ExceptionFilter,
  ExecutionContext,
  Get,
  Header,
  HttpException,
  Injectable,
  Module,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  ValidationPipe,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare as checkPassword, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { collectDefaultMetrics, register, Gauge, Histogram } from "prom-client";
import { init, db, Ledger } from "./store";
import { Command, Login } from "./night";
import { compare, review } from "./compare";
import { archive } from "./archive";
import {
  bind,
  chord,
  duration,
  evaluate,
  forecast,
  model,
  search,
  sky,
  World,
} from "./sky";
const node = process.env.INSTANCE || hostname();
const release = process.env.RELEASE || "umbra-2.0.0-local";
const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("Set a shared signing key");
const credentials = new Map(
  ["director", "observer", "analyst"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const auth = { issuer: "umbra", audience: "console" };
type Call = Request & {
  actor?: string;
  request: string;
  outcome?: Record<string, unknown>;
};
const latency = new Histogram({
  name: "umbra_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status", "route"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
new Gauge({
  name: "umbra_release_info",
  help: "Running release",
  labelNames: ["release"],
}).set({ release }, 1);
collectDefaultMetrics();
/** A fixed set of route names keeps the metric's cardinality bounded. */
const route = (r: Request) => {
  if (/^\/(health|metrics)\/?$/i.test(r.path)) return "probe";
  if (r.path === "/login") return "login";
  if (/^\/api\/night\/[^/]+\/?$/.test(r.path))
    return r.method === "POST"
      ? "decision"
      : r.query.at === undefined
        ? "live"
        : "history";
  return r.path.startsWith("/api/") ? "analysis" : "static";
};
@Injectable()
class Session {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    try {
      const payload = jwt.verify(
        (req.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { ...auth, algorithms: ["HS256"] },
      );
      if (!credentials.has(String(payload.sub))) throw new Error();
      req.actor = payload.sub;
    } catch {
      throw new UnauthorizedException("Sign in to continue");
    }
    if (req.params.id && !/^[a-z0-9-]{1,40}$/.test(req.params.id))
      throw new BadRequestException("Invalid campaign name");
    return true;
  }
}
/** One error shape. Lost database connections are 503, never "empty". */
@Catch()
class Failures implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Call>(),
      res = host.switchToHttp().getResponse<Response>();
    let status = 500,
      message: unknown = "Unexpected failure";
    const code = String(e?.driverError?.code ?? e?.code ?? "");
    if (e instanceof HttpException) {
      status = e.getStatus();
      const body = e.getResponse() as any;
      message = body?.message ?? body;
    } else if (code === "55P03") {
      status = 503;
      message = "The campaign is busy; retry the same command";
    } else if (code === "23505") {
      status = 409;
      message = "Another decision was accepted first";
    } else if (e?.status >= 400 && e?.status < 500) {
      status = e.status;
      message = "Malformed request";
    } else if (
      /^(08|57|53|ECONN|ENOTFOUND|EPIPE|ETIMEDOUT)/.test(code) ||
      /connect|terminat/i.test(String(e?.message))
    ) {
      status = 503;
      message = "The authoritative database is unavailable";
    }
    req.outcome = { ...req.outcome, error: message };
    if (status === 500) console.error(e);
    if (status === 503) res.setHeader("Retry-After", "2");
    res.status(status).json({
      statusCode: status,
      message: Array.isArray(message) ? message.join("; ") : message,
      request: req.request,
    });
  }
}
/** A repeated or absent query value must not reach the science layer. */
const text = (v: unknown, name: string) => {
  if (v === undefined || v === "") return undefined;
  if (typeof v !== "string") throw new BadRequestException("Repeated " + name);
  return v;
};
const list = (v: unknown, name: string) => text(v, name)?.split(",") ?? [];
const whole = (v: unknown, name: string) => {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !/^\d{1,9}$/.test(v))
    throw new BadRequestException(name + " must be a whole number");
  return Number(v);
};
@Controller()
class Public {
  @Get("health") async health() {
    await db.query("SELECT 1");
    return { ok: true, node, release };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    if (
      typeof input?.password !== "string" ||
      !(await checkPassword(input.password, credentials.get(input.name)!))
    )
      throw new UnauthorizedException("Unknown console or password");
    return {
      role: input.name,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        expiresIn: (process.env.SESSION_TTL || "45m") as "45m",
      }),
    };
  }
}
@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}
  private async world(q: Record<string, unknown>): Promise<World> {
    const id = text(q.campaign, "campaign");
    if (id && !/^[a-z0-9-]{1,40}$/.test(id))
      throw new BadRequestException("Invalid campaign name");
    const which = text(q.model, "model");
    if (which && !["constant", "current"].includes(which))
      throw new BadRequestException("model must be constant or current");
    const w = await this.ledger.world(id);
    if (which) return bind(w, model, which === "constant");
    return w;
  }
  private excluded(q: Record<string, unknown>, w: World) {
    const ids = list(q.exclude, "exclude");
    const odd = ids.find((i) => !w.stations.some((s) => s.id === i));
    if (odd !== undefined)
      throw new BadRequestException("Unknown station " + odd);
    return ids;
  }
  @Get("sky") async catalogue(@Query() q: Record<string, unknown>) {
    const w = await this.world(q);
    return {
      ...w,
      model,
      release,
      stations: w.stations.map((s) => ({
        ...s,
        source: s.p === forecast(s).p ? forecast(s).source : w.modelId,
        predictions: w.hypotheses.map((h) => {
          const c = chord(s, h, w.speed);
          return c && { ...c, duration: duration(s, h, w.speed) };
        }),
      })),
    };
  }
  @Get("archive") archive(@Query() q: Record<string, unknown>) {
    return archive(text(q.station, "station"), text(q.zone, "zone"));
  }
  @Get("search") async solve(@Query() q: Record<string, unknown>) {
    const w = await this.world(q);
    return { ...search(w, this.excluded(q, w)), modelId: w.modelId };
  }
  @Get("score") async score(@Query() q: Record<string, unknown>) {
    return evaluate(await this.world(q), list(q.sites, "sites"));
  }
  @Get("compare") async plans(@Query() q: Record<string, unknown>) {
    const w = await this.world(q);
    const sites = list(q.sites, "sites");
    return compare(
      w,
      this.excluded(q, w),
      whole(q.extra, "extra") ?? 0,
      sites.length ? sites : undefined,
    );
  }
  @Get("night/:id") state(@Param("id") id: string, @Query("at") at?: string) {
    return this.ledger.read(id, whole(at, "at"));
  }
  @Get("night/:id/events") events(@Param("id") id: string) {
    return this.ledger.events(id);
  }
  @Get("night/:id/review") async review(
    @Param("id") id: string,
    @Query("omit") omit?: string,
    @Query("at") at?: string,
  ) {
    return review(
      await this.ledger.world(id),
      await this.ledger.state(id, whole(at, "at")),
      text(omit, "omit"),
    );
  }
  /** Portable package: opening data, journal and the published result. */
  @Get("night/:id/export") async export(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const publication = await this.ledger.read(id, whole(at, "at"));
    return {
      format: "umbra-publication-1",
      release,
      campaign: id,
      version: publication.version,
      opening: { world: await this.ledger.world(id), model },
      events: await this.ledger.events(id, publication.version),
      publication,
      account: [
        publication.statement,
        ...publication.observations.map((o) => {
          const top = publication.posterior[0],
            next = publication.posterior[1];
          const l = (h: typeof top) =>
            h.factors.find((f) => f.station === o.station)!.log;
          const gap = l(top) - l(next);
          return `${o.station} r${o.revision} ${o.kind}: ${
            Math.abs(gap) < 1e-12
              ? "does not separate"
              : gap > 0
                ? "strengthens"
                : "weakens"
          } ${top.id} against ${next.id} (log ratio ${gap.toFixed(3)}).`;
        }),
      ],
    };
  }
  @Post("night/:id") async command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Call,
    @Res({ passthrough: true }) res: Response,
  ) {
    req.outcome = { campaign: id, action: c?.action, key: c?.key };
    const { replayed, data } = await this.ledger.apply(
      id,
      c,
      req.actor!,
      req.request,
    );
    req.outcome = { ...req.outcome, version: data.version, replayed };
    if (replayed) res.setHeader("X-Replayed", "true");
    return data;
  }
}
@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
class App {}
async function main() {
  await init();
  const app = await NestFactory.create(App, { logger: ["error", "warn"] });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new Failures());
  app.use((r: Request, res: Response, next: NextFunction) => {
    const req = r as Call;
    const stop = latency.startTimer();
    req.request = randomUUID();
    res.setHeader("X-Request-Id", req.request);
    res.setHeader("X-Node", node);
    res.setHeader("X-Release", release);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.path.startsWith("/api/"))
      res.setHeader("Cache-Control", "no-store");
    const name = route(req),
      { path } = req;
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
        route: name,
      });
      if (name !== "probe")
        console.log(
          JSON.stringify({
            at: new Date().toISOString(),
            request: req.request,
            node,
            method: req.method,
            path,
            status: res.statusCode,
            seconds,
            actor: req.actor,
            ...req.outcome,
          }),
        );
    });
    next();
  });
  app.use(files("public"));
  app.enableShutdownHooks();
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
  console.log(JSON.stringify({ event: "listening", node, release }));
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
