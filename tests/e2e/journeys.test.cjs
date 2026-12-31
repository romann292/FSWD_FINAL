// Three roles in separate browser sessions against one service.
const { test, before, after } = require("node:test"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { chromium } = require("playwright");
const base = "http://127.0.0.1:18400";
let server, browser;
const shots = process.env.SHOTS;
const problems = [];
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "umbra-e2e-"));
  server = spawn(process.execPath, ["dist/main.js"], {
    env: { ...process.env, PORT: "18400", DB_FILE: dir + "/e2e.sqlite" },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base + "/health").catch(() => null)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.kill();
});
async function open(role, where, width = 1366) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(base + "/#/c/" + where);
  await signIn(page, role);
  return page;
}
async function signIn(page, role) {
  await page.getByLabel("Console").selectOption(role);
  await page.getByLabel("Password").fill(role + "-local");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByTestId("status").waitFor();
}
const see = (page, text) =>
  page.getByTestId("status").filter({ hasText: text }).waitFor();
const snap = (page, name) =>
  shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
async function report(page, station, kind, start, end) {
  await page.locator("form.panel select").selectOption(station);
  await page.getByRole("radio", { name: new RegExp("^" + kind) }).check();
  if (kind === "HIT") {
    await page.locator("input[name=start]").fill(String(start));
    await page.locator("input[name=end]").fill(String(end));
  }
  await page.getByRole("button", { name: /^Submit/ }).click();
  await page.getByText("Accepted: report " + station).waitFor();
}
const noOverflow = async (page) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "page scrolls sideways",
  );

test("a campaign from plan to sealed publication across three sessions", async () => {
  const director = await open("director", "journey/plan");
  const observer = await open("observer", "journey/observe", 390);
  const analyst = await open("analyst", "journey/evidence");
  await observer.getByText("Waiting for the director").waitFor();
  for (const s of ["Bannu", "Dadu", "Gul", "Jhelum", "Kaghan"])
    await director.getByLabel("Select " + s).check();
  await director.getByText("Unsaved selection").waitFor();
  await director.getByRole("button", { name: "Save plan" }).click();
  await see(director, "Draft / v1");
  await director.getByRole("button", { name: "Lock saved plan" }).click();
  // The other consoles learn of the lock by polling, within ten seconds.
  await see(observer, "Live / v2");
  await report(observer, "Bannu", "MISS");
  await report(observer, "Dadu", "HIT", -1490, 10);
  await report(observer, "Gul", "CLOUD");
  await report(observer, "Jhelum", "HIT", -140, 1340);
  await snap(observer, "observer-390");
  await report(observer, "Kaghan", "MISS");
  await report(observer, "Gul", "HIT", -1325, 1175);
  await noOverflow(observer);
  await director.getByRole("link", { name: "Observe" }).click();
  await see(director, "v8");
  await director.getByRole("button", { name: "Seal campaign" }).click();
  await see(analyst, "Sealed / v9");
  await analyst.getByText("Assessment: H4").waitFor();
  await snap(analyst, "analyst-1366");
  await analyst.getByLabel("Evidence set").selectOption("Dadu");
  await analyst.getByText("The record is untouched").waitFor();
  await analyst.getByRole("link", { name: "Publish" }).click();
  await analyst.getByText("not a direct measurement").waitFor();
  await snap(analyst, "publication");
});
test("a historical link survives sign-in and live updates", async () => {
  const page = await open("analyst", "journey/evidence?at=4");
  await see(page, "HISTORICAL VIEW / Live / v4");
  await page.getByText("Assessment: Inconclusive").waitFor();
  await page.waitForTimeout(5000);
  await see(page, "v4");
  await page.getByRole("link", { name: "Return to live" }).click();
  await see(page, "LIVE / Sealed / v9");
});
test("a lost response is recovered with the same command", async () => {
  const page = await open("director", "lost/plan");
  let drop = true;
  const keys = [];
  await page.route("**/api/night/lost", async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    keys.push(r.request().postDataJSON().key);
    if (!drop) return r.continue();
    drop = false;
    await r.fetch(); // the server commits, the browser never hears
    return r.abort();
  });
  await page.getByLabel("Select Gul").check();
  await page.getByRole("button", { name: "Save plan" }).click();
  await page.getByText("Unconfirmed: plan").waitFor();
  await page.reload();
  await page.getByText("Unconfirmed: plan").waitFor();
  await snap(page, "recovery");
  await page.getByRole("button", { name: "Retry same command" }).click();
  await page.getByText("Accepted: plan").waitFor();
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  await see(page, "Draft / v1");
});
test("previews commit nothing and the map works from the keyboard", async () => {
  const page = await open("director", "preview/plan");
  await page.getByRole("button", { name: "Optimise", exact: true }).click();
  await page.getByText("996 feasible plans examined").waitFor();
  await page.getByLabel("Select Haro").check();
  await page
    .getByTestId("manual")
    .getByText("Added in my selection: Haro")
    .waitFor();
  await page.getByRole("button", { name: "Copy into my selection" }).click();
  const station = page.getByRole("button", { name: /^Dadu, selected/ });
  await station.focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("station").getByText("2 credits").waitFor();
  await snap(page, "planner-1366");
  await see(page, "Draft / v0");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await snap(page, "planner-390");
});
test("drafts survive a reload, stay private and end at sign-out", async () => {
  const page = await open("director", "private/plan");
  await page.getByLabel("Select Haro").check();
  await page.reload();
  assert.ok(await page.getByLabel("Select Haro").isChecked());
  await page.evaluate(() => (sessionStorage.token = "expired"));
  await page.getByText("Your session expired").waitFor();
  await signIn(page, "director");
  assert.ok(await page.getByLabel("Select Haro").isChecked());
  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, "director");
  await page.getByLabel("Select Haro").waitFor();
  assert.equal(await page.getByLabel("Select Haro").isChecked(), false);
  assert.deepEqual(problems, []);
});
