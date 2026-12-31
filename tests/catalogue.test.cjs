// The panel may replace data/sky.json before the service starts.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process"),
  O = require("../scripts/oracle.cjs");
function run(world, code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "umbra-sky-"));
  fs.mkdirSync(dir + "/data");
  fs.copyFileSync("data/model.json", dir + "/data/model.json");
  fs.writeFileSync(dir + "/data/sky.json", JSON.stringify(world));
  const dist = JSON.stringify(path.resolve("dist/sky"));
  const js = `const S=require(${dist});${code}`;
  return spawnSync(process.execPath, ["-e", js], {
    cwd: dir,
    encoding: "utf8",
  });
}
test("a substituted catalogue drives the whole calculation", () => {
  const { world } = O.synthetic(99, 14, 8);
  const r = run(
    world,
    "const r=S.search(S.present);console.log(JSON.stringify({sites:r.sites,q:S.present.stations.map(s=>[s.id,s.p])}))",
  );
  const { sites, q } = JSON.parse(r.stdout);
  assert.deepEqual(sites, O.best(world, Object.fromEntries(q)).ids);
});
test("an invalid catalogue stops the service with a plain reason", () => {
  const { world } = O.synthetic(99, 14, 8);
  world.stations[3].cost = -2;
  const r = run(world, "");
  assert.equal(r.status, 1);
  assert.equal(
    r.stderr.trim(),
    "Catalogue rejected: Station S3: cost must be a positive number.",
  );
});
