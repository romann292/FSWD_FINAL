// Query plan, write cost, cache timings and a real alert, on the native stack.
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { Client } = require("pg");
const { start } = require("./stack.cjs");
async function main() {
  const s = await start(18500);
  let prom;
  const out = {};
  try {
    await s.launch();
    const c = new Client(s.url);
    await c.connect();
    const rows = async (q) => (await c.query(q)).rows;
    await c.query(`INSERT INTO campaign(id,state,version,world)
      SELECT 'bulk-'||i, '{}', 40, '{}' FROM generate_series(1,5000) i`);
    const bulk = (from, to) => `INSERT INTO decision
      (campaign,version,actor,key,command,snapshot,"at")
      SELECT 'bulk-'||i, v, 'director', 'k'||v, '{"action":"plan"}',
        repeat('x',300), '2026-01-01' FROM generate_series(1,5000) i,
        generate_series(${from},${to}) v`;
    await c.query(bulk(1, 40));
    await c.query("ANALYZE decision");
    const lookup = `EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM decision
      WHERE campaign = 'bulk-2500' ORDER BY version`;
    const text = (r) => r.map((x) => x["QUERY PLAN"]);
    out.journalRows = 200000;
    out.planWithIndex = text(await rows(lookup));
    const timed = async (q) => {
      const t = performance.now();
      await c.query(q);
      return +(performance.now() - t).toFixed(1);
    };
    out.insert10000RowsWithIndexesMs = await timed(bulk(41, 42));
    await c.query("BEGIN");
    const names = await rows(`SELECT conname FROM pg_constraint
      WHERE conrelid = 'decision'::regclass AND contype = 'u'`);
    for (const { conname } of names)
      await c.query(`ALTER TABLE decision DROP CONSTRAINT "${conname}"`);
    out.planWithoutIndex = text(await rows(lookup));
    out.insert10000RowsWithoutUniqueIndexesMs = await timed(bulk(43, 44));
    await c.query("ROLLBACK");
    await c.end();

    const call = async (path, token, body) => {
      const t = performance.now();
      const r = await fetch(s.base + "/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await r.json();
      return { data, node: r.headers.get("x-node"), ms: performance.now() - t };
    };
    const { token } = (
      await call("login", "", { name: "director", password: "director-local" })
    ).data;
    const plan = (version, sites) =>
      call("api/night/cachetest", token, {
        key: "c" + version,
        version,
        action: "plan",
        sites,
      });
    await plan(0, ["Gul"]);
    const read = async (label) => {
      const r = await call("api/night/cachetest", token);
      return {
        label,
        version: r.data.version,
        node: r.node,
        ms: +r.ms.toFixed(2),
      };
    };
    out.cache = [await read("cold"), await read("warm"), await read("warm")];
    await plan(1, ["Dadu"]);
    out.cache.push(
      await read("after a committed decision"),
      await read("warm"),
    );

    // Prometheus runs with the shipped rules and scrape settings.
    const port = 18509;
    let conf = fs.readFileSync("ops/prometheus.yml", "utf8");
    conf = conf
      .replace("/etc/prometheus/alerts.yml", process.cwd() + "/ops/alerts.yml")
      .replace("east:3000", s.direct("east").slice(7))
      .replace("west:3000", s.direct("west").slice(7));
    fs.writeFileSync(s.dir + "/prometheus.yml", conf);
    prom = spawn(
      s.find("prometheus"),
      [
        "--config.file=" + s.dir + "/prometheus.yml",
        "--storage.tsdb.path=" + s.dir + "/tsdb",
        "--web.listen-address=127.0.0.1:" + port,
      ],
      { stdio: "ignore" },
    );
    const alert = async () => {
      const r = await fetch(`http://127.0.0.1:${port}/api/v1/alerts`).catch(
        () => null,
      );
      if (!r?.ok) return "starting";
      const a = (await r.json()).data.alerts.find(
        (x) => x.labels.alertname === "UmbraRedundancyLost",
      );
      return a?.state ?? "inactive";
    };
    const until = async (state) => {
      for (let i = 0; i < 90; i++) {
        if ((await alert()) === state) return new Date().toISOString();
        await s.wait(500);
      }
      throw Error("Alert never became " + state);
    };
    await s.wait(12000);
    out.alert = { name: "UmbraRedundancyLost", quiet: await until("inactive") };
    await s.kill("west");
    out.alert.replicaStopped = new Date().toISOString();
    out.alert.firing = await until("firing");
    await s.replica("west");
    out.alert.replicaRestored = new Date().toISOString();
    out.alert.resolved = await until("inactive");
    const lines =
      fs.readFileSync(s.dir + "/east.log", "utf8") +
      fs.readFileSync(s.dir + "/west.log", "utf8");
    out.sampleLog = lines
      .split("\n")
      .filter((l) => l.includes('"cachetest"'))
      .map((l) => JSON.parse(l));
    fs.writeFileSync("evidence/operations.json", JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 1));
  } finally {
    prom?.kill("SIGKILL");
    await s.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
