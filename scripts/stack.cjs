// Native copy of the Compose topology for machines without a registry:
// PostgreSQL, Redis, two API processes and nginx on private local ports.
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function find(name) {
  const dirs = [
    ...(process.env.PATH || "").split(":"),
    "/usr/sbin",
    ...["18", "17", "16", "15"].map((v) => `/usr/lib/postgresql/${v}/bin`),
  ];
  const dir = dirs.find((d) => fs.existsSync(path.join(d, name)));
  if (!dir) throw Error(name + " is not installed");
  return path.join(dir, name);
}
async function start(port = 18080) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "umbra-"));
  fs.chmodSync(dir, 0o755);
  const pg = port + 1,
    rd = port + 2,
    api = { east: port + 3, west: port + 4 };
  const data = path.join(dir, "pg"),
    as = { cwd: dir };
  fs.mkdirSync(data);
  if (process.getuid?.() === 0) {
    // PostgreSQL refuses to run as root.
    as.uid = +execFileSync("id", ["-u", "postgres"]);
    as.gid = +execFileSync("id", ["-g", "postgres"]);
    fs.chownSync(data, as.uid, as.gid);
  }
  execFileSync(find("initdb"), ["-D", data, "-U", "sky", "-A", "trust"], {
    ...as,
    stdio: "ignore",
  });
  const kids = {};
  const run = (name, bin, args, options = {}) => {
    const out = fs.openSync(path.join(dir, name + ".log"), "a");
    kids[name] = spawn(bin, args, { stdio: ["ignore", out, out], ...options });
  };
  const ip = "127.0.0.1";
  const db = async () => {
    const flags = ["-D", data, "-p", String(pg), "-k", data];
    run("db", find("postgres"), [...flags, "-h", ip], as);
    for (let i = 0; ; i++)
      try {
        execFileSync(find("pg_isready"), ["-h", ip, "-p", String(pg)]);
        return;
      } catch (e) {
        if (i > 50) throw e;
        await wait(100);
      }
  };
  const cache = () => {
    const flags = ["--port", String(rd), "--save", "", "--bind", ip];
    run("cache", find("redis-server"), flags, { cwd: dir });
  };
  await db();
  cache();
  const url = `postgres://sky@${ip}:${pg}/postgres`;
  const env = {
    ...process.env,
    DATABASE_URL: url,
    REDIS_URL: `redis://${ip}:${rd}`,
    JWT_SECRET: "isolated-test-key-isolated-test-key",
    DIRECTOR_PASSWORD: "director-local",
    OBSERVER_PASSWORD: "observer-local",
    ANALYST_PASSWORD: "analyst-local",
  };
  const migrate = () =>
    execFileSync(process.execPath, ["dist/migrate.js"], { env }).toString();
  const base = `http://${ip}:${port}`;
  const healthy = async (at) => {
    for (let i = 0; i < 100; i++) {
      if (
        await fetch(at + "/health").then(
          (r) => r.ok,
          () => false,
        )
      )
        return;
      await wait(100);
    }
    throw Error(at + " did not become ready");
  };
  const direct = (name) => `http://${ip}:${api[name]}`;
  const replica = (name) => {
    const own = { ...env, PORT: String(api[name]), INSTANCE: name };
    run(name, process.execPath, ["dist/main.js"], { env: own });
    return healthy(direct(name));
  };
  const kill = (name, signal = "SIGKILL") =>
    new Promise((r) => {
      kids[name].once("exit", r);
      kids[name].kill(signal);
    });
  const stop = async () => {
    for (const n of ["edge", "east", "west", "cache", "db"])
      if (kids[n] && kids[n].exitCode === null && !kids[n].signalCode)
        await kill(n, n === "db" ? "SIGINT" : "SIGTERM");
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const launch = async () => {
    migrate();
    await Promise.all([replica("east"), replica("west")]);
    const conf = fs
      .readFileSync("ops/nginx.conf", "utf8")
      .replace("east:3000", `${ip}:${api.east}`)
      .replace("west:3000", `${ip}:${api.west}`)
      .replace("listen 80;", `listen ${ip}:${port};`)
      .replace("/dev/stdout", dir + "/access.log");
    const temp = ["client_body", "proxy", "fastcgi", "uwsgi", "scgi"]
      .map((n) => `${n}_temp_path ${dir}/${n};`)
      .join(" ");
    fs.writeFileSync(
      dir + "/nginx.conf",
      `daemon off; pid ${dir}/nginx.pid; events {}\nhttp { ${temp}\n${conf} }`,
    );
    const log = dir + "/edge.log";
    run("edge", find("nginx"), ["-c", dir + "/nginx.conf", "-e", log]);
    await healthy(base);
  };
  return {
    base,
    dir,
    url,
    env,
    pg,
    find,
    direct,
    launch,
    migrate,
    replica,
    kill,
    cache,
    db,
    stop,
    wait,
  };
}
module.exports = { start };
if (require.main === module)
  start(Number(process.env.PORT || 18080)).then(async (s) => {
    await s.launch();
    console.log("Ready at " + s.base + ". Logs in " + s.dir);
    for (const e of ["SIGINT", "SIGTERM"])
      process.on(e, () => s.stop().then(() => process.exit(0)));
  });
