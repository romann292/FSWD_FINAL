// Seeded workload: 100 warm reads, then 1,000 operations from 20 clients.
// Every client writes to its own campaign, so conflicts are deliberate.
const fs = require("node:fs"),
  os = require("node:os");
async function load({ base, seed = 301, total = 1000, out, event }) {
  const clients = 20,
    tokens = {};
  let t0 = seed;
  const rand = () => (t0 = (t0 * 16807) % 2147483647) / 2147483647;
  const call = async (path, body, role) => {
    const r = await fetch(base + "/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + (tokens[role] || ""),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    const raw = await r.text();
    const json = r.headers.get("content-type")?.includes("json");
    return {
      status: r.status,
      node: r.headers.get("x-node") || "edge",
      request: r.headers.get("x-request-id"),
      data: json ? JSON.parse(raw) : null,
    };
  };
  for (const name of ["director", "analyst"]) {
    const password =
      process.env[name.toUpperCase() + "_PASSWORD"] || name + "-local";
    const r = await call("login", { name, password });
    if (r.status !== 201) throw Error("Sign-in failed for " + name);
    tokens[name] = r.data.token;
  }
  const { data: sky } = await call("api/sky", null, "analyst");
  const sites = sky.stations.filter((s) => s.cost <= sky.budget);
  const run = "load-" + Date.now().toString(36);
  const lanes = Array.from({ length: clients }, (_, i) => ({
    id: run + "-" + i,
    version: 0,
  }));
  const kinds = Array.from({ length: total }, () => {
    const r = rand();
    if (r < 0.18) return "decision";
    if (r < 0.2) return "conflict";
    return r < 0.3 ? "history" : "live";
  });
  for (let i = 0; i < 100; i++)
    await call("api/night/" + lanes[i % clients].id, null, "analyst");
  const rows = [],
    issued = new Map(),
    begun = Date.now();
  let next = 0;
  async function client(lane) {
    while (next < total) {
      const n = next++;
      event?.(n);
      const kind = lane.version ? kinds[n] : "decision";
      const write = kind === "decision" || kind === "conflict";
      let path = "api/night/" + lane.id;
      if (kind === "history") path += "?at=" + (1 + (n % lane.version));
      const body = write && {
        key: seed + "-" + n,
        action: "plan",
        version: lane.version - (kind === "conflict" ? 1 : 0),
        sites: [sites[n % sites.length].id],
      };
      if (kind === "decision") issued.set(body.key, false);
      for (let attempt = 0; attempt < 5; attempt++) {
        const sent = Date.now(),
          t = performance.now();
        const r = await call(path, body, write ? "director" : "analyst").catch(
          () => ({ status: 0, node: "none" }),
        );
        const { status, node, request } = r;
        const ms = performance.now() - t;
        rows.push({ n, kind, attempt, sent, ms, status, node, request });
        if (kind !== "decision") break;
        if (status === 201) {
          issued.set(body.key, true);
          lane.version = r.data.version;
          break;
        }
        // Undecided outcome: repeat the identical command. Else give up.
        if (status && status < 500) break;
      }
    }
  }
  await Promise.all(lanes.map(client));
  const seconds = (Date.now() - begun) / 1000;
  const keys = [];
  for (const l of lanes) {
    const r = await call(`api/night/${l.id}/events`, null, "analyst");
    keys.push(...r.data.map((e) => e.key));
  }
  const good = (r) => r.status === 200 || r.status === 201;
  const stats = (list) => {
    const d = list
      .filter(good)
      .map((r) => r.ms)
      .sort((a, b) => a - b);
    const rank = (q) => +(d[Math.ceil(q * d.length) - 1] ?? 0).toFixed(2);
    return {
      count: list.length,
      ok: d.length,
      p50ms: rank(0.5),
      p95ms: rank(0.95),
    };
  };
  const of = (k) => rows.filter((r) => r.kind === k);
  const conflicts = of("conflict").filter((r) => r.status === 409).length;
  const bad = rows.length - rows.filter(good).length - conflicts;
  const nodes = {};
  for (const r of rows) nodes[r.node] = (nodes[r.node] || 0) + 1;
  const kept = new Set(keys),
    list = [...issued];
  const summary = {
    seed,
    clients,
    operations: total,
    attempts: rows.length,
    seconds,
    throughput: +(total / seconds).toFixed(1),
    hardware: {
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryGiB: +(os.totalmem() / 2 ** 30).toFixed(1),
    },
    live: stats(of("live")),
    history: stats(of("history")),
    decision: stats(of("decision")),
    deliberateConflicts: conflicts,
    unexpectedFailures: bad,
    failureRate: +(bad / rows.length).toFixed(5),
    timeouts: rows.filter((r) => !r.status).length,
    nodes,
    reconciliation: {
      issued: issued.size,
      acknowledged: list.filter((i) => i[1]).length,
      journalled: keys.length,
      duplicates: keys.length - kept.size,
      acknowledgedButMissing: list.filter((i) => i[1] && !kept.has(i[0])),
      committedButUnacknowledged: list.filter((i) => !i[1] && kept.has(i[0])),
    },
  };
  if (out) fs.writeFileSync(out, JSON.stringify({ summary, rows }));
  return summary;
}
module.exports = { load };
if (require.main === module)
  load({
    base: process.env.BASE_URL || "http://127.0.0.1:3000",
    out: process.argv[2],
  }).then(
    (s) => {
      console.log(JSON.stringify(s, null, 2));
      if (s.failureRate >= 0.01 || s.live.p95ms >= 500) process.exitCode = 1;
    },
    (e) => {
      console.error(e.message);
      process.exitCode = 1;
    },
  );
