// Real PostgreSQL, Redis, nginx and two API processes.
const { test, before, after } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  { execFileSync } = require("node:child_process"),
  { Client } = require("pg"),
  { start } = require("../../scripts/stack.cjs"),
  { replay } = require("../../scripts/replay.cjs");
let s;
const tokens = {};
const sites = ["Bannu", "Dadu", "Gul", "Jhelum", "Kaghan"];
const key = () => crypto.randomUUID();
async function call(path, role, body, base = s.base) {
  const r = await fetch(base + "/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + (tokens[role] || ""),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = r.headers.get("content-type")?.includes("json");
  return {
    status: r.status,
    headers: r.headers,
    data: json ? await r.json() : await r.text(),
  };
}
const send = (id, role, body, base) =>
  call("api/night/" + id, role, { key: key(), ...body }, base);
async function meridian(id) {
  let version = 0;
  for (const a of JSON.parse(fs.readFileSync("data/meridian.json", "utf8"))) {
    const role = a.action === "report" ? "observer" : "director";
    const r = await send(id, role, { ...a, version });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    version = r.data.version;
  }
}
async function sql(text, values, url = s.url) {
  const c = new Client(url);
  await c.connect();
  try {
    return (await c.query(text, values)).rows;
  } finally {
    await c.end();
  }
}
before(async () => {
  s = await start(18300);
  // A database made by the starter, holding one decision, is upgraded first.
  const state = { phase: "Draft", version: 1, sites: ["Gul"], reports: [] };
  await sql(`CREATE TABLE campaign (id varchar PRIMARY KEY, state text NOT NULL);
    CREATE TABLE decision (seq serial PRIMARY KEY,
      campaign varchar NOT NULL REFERENCES campaign(id), version integer NOT NULL,
      actor varchar NOT NULL, key varchar NOT NULL, command text NOT NULL,
      snapshot text NOT NULL, "at" varchar NOT NULL,
      UNIQUE(campaign,version), UNIQUE(campaign,key))`);
  await sql("INSERT INTO campaign VALUES ('legacy', $1)", [
    JSON.stringify(state),
  ]);
  await sql(
    `INSERT INTO decision(campaign,version,actor,key,command,snapshot,"at")
     VALUES ('legacy',1,'director','old',$1,$2,'2026-01-01T00:00:00Z')`,
    [
      JSON.stringify({
        key: "old",
        version: 0,
        action: "plan",
        sites: ["Gul"],
      }),
      JSON.stringify(state),
    ],
  );
  await s.launch();
  for (const name of ["director", "observer", "analyst"])
    tokens[name] = (
      await call("login", "", { name, password: name + "-local" })
    ).data.token;
});
after(() => s?.stop());

test("upgrade keeps existing campaigns and their keys", async () => {
  const r = await call("api/night/legacy", "analyst");
  assert.deepEqual([r.data.version, r.data.sites], [1, ["Gul"]]);
  const again = { key: "old", version: 0, action: "plan", sites: ["Gul"] };
  const repeat = await send("legacy", "director", again);
  assert.equal(repeat.headers.get("x-replayed"), "true");
  assert.match(s.migrate(), /nothing/);
});
test("authentication, roles and malformed input", async () => {
  const plan = { version: 0, action: "plan", sites: ["Gul"] };
  assert.equal((await call("api/sky", "nobody")).status, 401);
  assert.equal((await send("auth", "analyst", plan)).status, 403);
  assert.equal((await send("auth", "observer", plan)).status, 403);
  for (const body of [
    { ...plan, colour: "red" },
    { ...plan, station: "Gul" },
    { ...plan, sites: ["Gul", "Gul"] },
    { ...plan, sites: ["Nowhere"] },
    { ...plan, version: "0" },
    { ...plan, key: "not valid!" },
  ])
    assert.equal((await send("auth", "director", body)).status, 400);
  assert.equal((await call("api/night/auth", "director", [plan])).status, 400);
  assert.equal((await call("api/night/BAD", "director")).status, 400);
  assert.equal(
    (await call("api/score?sites=a&sites=b", "director")).status,
    400,
  );
  assert.equal((await call("api/night/auth", "analyst")).data.version, 0);
});
test("metrics are hidden at the public address", async () => {
  for (const p of ["metrics", "metrics/", "METRICS"])
    assert.equal((await call(p)).status, 404);
  const r = await call("metrics", "", undefined, s.direct("east"));
  assert.match(r.data, /umbra_http_seconds_bucket/);
});
test("a repeated command returns its original response", async () => {
  const c = { key: key(), version: 0, action: "plan", sites: ["Gul", "Dadu"] };
  const first = await send("repeat", "director", c);
  await send("repeat", "director", {
    version: 1,
    action: "plan",
    sites: ["Haro"],
  });
  const again = await send("repeat", "director", {
    ...c,
    sites: ["Dadu", "Gul"],
  });
  assert.deepEqual(again.data, first.data);
  assert.equal(again.headers.get("x-replayed"), "true");
  const other = await send("repeat", "director", { ...c, sites: ["Gul"] });
  assert.equal(other.status, 409);
  assert.equal((await call("api/night/repeat", "analyst")).data.version, 2);
});
test("first decisions race across replicas and one wins", async () => {
  for (let round = 0; round < 10; round++) {
    const id = "race-" + round;
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        send(
          id,
          "director",
          { version: 0, action: "plan", sites: [sites[i % 5]] },
          s.direct(i % 2 ? "east" : "west"),
        ),
      ),
    );
    const codes = results.map((r) => r.status).sort();
    assert.deepEqual(codes, [201, ...Array(7).fill(409)]);
    assert.equal(
      (await call(`api/night/${id}/events`, "analyst")).data.length,
      1,
    );
  }
});
test("identical concurrent commands commit once", async () => {
  const c = { key: key(), version: 0, action: "plan", sites: ["Gul"] };
  const all = await Promise.all(
    ["east", "west", "east", "west"].map((n) =>
      send("twins", "director", c, s.direct(n)),
    ),
  );
  assert.ok(all.every((r) => r.status === 201));
  assert.equal(all.filter((r) => r.headers.get("x-replayed")).length, 3);
});
test("history is stable, cached per version and equal on both replicas", async () => {
  await meridian("stable");
  for (const at of [4, 9, 4, 0, 6]) {
    const [a, b] = await Promise.all(
      ["east", "west"].map((n) =>
        call("api/night/stable?at=" + at, "analyst", undefined, s.direct(n)),
      ),
    );
    assert.equal(a.data.version, at);
    assert.deepEqual(a.data, b.data);
  }
  assert.equal((await call("api/night/stable?at=10", "analyst")).status, 400);
  assert.equal((await call("api/night/stable?at=x", "analyst")).status, 400);
  assert.equal((await call("api/night/stable", "analyst")).data.version, 9);
});
test("a held lock is waited for, bounded, and blocks no other campaign", async () => {
  const holder = new Client(s.url);
  await holder.connect();
  await holder.query("BEGIN");
  await holder.query("SELECT pg_advisory_xact_lock(hashtext('held'))");
  const plan = { version: 0, action: "plan", sites: ["Gul"] };
  const t = performance.now();
  const blocked = send("held", "director", plan);
  assert.equal((await send("free", "director", plan)).status, 201);
  assert.ok(performance.now() - t < 1000);
  const r = await blocked;
  assert.equal(r.status, 503);
  assert.ok(performance.now() - t >= 2900);
  await holder.query("ROLLBACK");
  await holder.end();
  assert.equal((await send("held", "director", plan)).status, 201);
});
test("the journal refuses edits", async () => {
  for (const q of [
    "UPDATE decision SET actor = 'analyst'",
    "DELETE FROM decision",
    "TRUNCATE decision",
  ])
    await assert.rejects(sql(q), /append-only/);
});
test("a tampered publication reveals its earliest divergence", async () => {
  await meridian("export");
  const { data } = await call("api/night/export/export", "analyst");
  const file = s.dir + "/export.json";
  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal(replay(file).publication, "matches");
  assert.equal(replay(file, 4).verdict, "Inconclusive");
  data.events[3].command.end = 400;
  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal(replay(file).divergence.version, 4);
});
test("a restored backup replays to the same result", async () => {
  await meridian("backup");
  const dump = s.dir + "/backup.dump";
  execFileSync(s.find("pg_dump"), ["-Fc", "-f", dump, s.url]);
  await sql("CREATE DATABASE restored");
  const url = s.url.replace(/postgres$/, "restored");
  execFileSync(s.find("pg_restore"), ["-d", url, dump]);
  const events = await sql(
    `SELECT campaign, version, actor, command::json, snapshot::json
     FROM decision WHERE campaign = 'backup' ORDER BY version`,
    [],
    url,
  );
  const file = s.dir + "/restored.json";
  fs.writeFileSync(file, JSON.stringify(events));
  const live = (await call("api/night/backup", "analyst")).data;
  const again = replay(file);
  assert.equal(again.divergence, null);
  assert.deepEqual(
    again.posterior.map((h) => h.p),
    live.posterior.map((h) => h.p),
  );
});
test("decisions continue without Redis and recover with it", async () => {
  await s.kill("cache");
  const plan = { version: 0, action: "plan", sites: ["Gul"] };
  assert.equal((await send("nocache", "director", plan)).status, 201);
  assert.equal((await call("api/night/nocache", "analyst")).data.version, 1);
  s.cache();
});
test("a lost database is 503, not an empty campaign", async () => {
  await s.kill("db", "SIGINT");
  const r = await call("api/night/stable", "analyst");
  assert.equal(r.status, 503);
  await s.db();
  assert.equal((await call("api/night/stable", "analyst")).data.version, 9);
});
