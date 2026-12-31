// Deterministic training: Newton's method, no random seed.
const fs = require("node:fs");
const rows = JSON.parse(fs.readFileSync("data/nights.json", "utf8"));
const scale = { cloud: 100, humidity: 100, wind: 25 };
const x = (s) => [
  1,
  s.cloud / scale.cloud,
  s.humidity / scale.humidity,
  s.wind / scale.wind,
];
const dot = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0);
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length;
function solve(A, b) {
  const m = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < b.length; i++) {
    let p = i;
    for (let j = i; j < b.length; j++)
      if (Math.abs(m[j][i]) > Math.abs(m[p][i])) p = j;
    [m[i], m[p]] = [m[p], m[i]];
    for (let j = 0; j < b.length; j++)
      if (j !== i) {
        const f = m[j][i] / m[i][i];
        m[j] = m[j].map((v, k) => v - f * m[i][k]);
      }
  }
  return m.map((r, i) => r[b.length] / r[i]);
}
function logistic(data) {
  let w = [0, 0, 0, 0];
  for (let step = 0; step < 25; step++) {
    const g = [0, 0, 0, 0],
      H = g.map(() => [0, 0, 0, 0]);
    for (const s of data) {
      const v = x(s),
        p = sigmoid(dot(v, w));
      v.forEach((a, i) => {
        g[i] += (s.usable - p) * a;
        v.forEach((b, j) => (H[i][j] += p * (1 - p) * a * b));
      });
    }
    // A slight ridge keeps the system solvable on degenerate data.
    g.forEach((_, i) => {
      g[i] -= 1e-3 * w[i];
      H[i][i] += 1e-3;
    });
    const d = solve(H, g);
    w = w.map((v, i) => v + d[i]);
    if (Math.max(...d.map(Math.abs)) < 1e-12) break;
  }
  return w;
}
const cell = (r) =>
  Math.min(4, Math.floor(r.cloud / 20)) * 2 + (r.humidity >= 55 ? 1 : 0);
function table(data) {
  const base = mean(data.map((r) => r.usable));
  return Array.from({ length: 10 }, (_, c) => {
    const b = data.filter((r) => cell(r) === c);
    return (b.reduce((n, r) => n + r.usable, 0) + 4 * base) / (b.length + 4);
  });
}
const span = (a, b) => rows.filter((r) => r.night >= a && r.night <= b);
const fit = span(1, 75),
  dev = span(76, 90),
  final = span(1, 90),
  test = span(91, 120);
const brier = (data, f) => mean(data.map((r) => (f(r) - r.usable) ** 2));
function candidates(data) {
  const constant = mean(data.map((r) => r.usable)),
    w = logistic(data),
    t = table(data);
  return {
    constant,
    w,
    table: t,
    score: (d) => ({
      constant: brier(d, () => constant),
      logistic: brier(d, (r) => sigmoid(dot(x(r), w))),
      table: brier(d, (r) => t[cell(r)]),
    }),
  };
}
const development = candidates(fit).score(dev);
const chosen = Object.entries(development).sort((a, b) => a[1] - b[1])[0][0];
const last = candidates(final),
  held = last.score(test);
if (chosen !== "logistic")
  console.warn("Development evidence prefers " + chosen + "; review the model");
const model = {
  version: "logit-2",
  method: "logistic regression, Newton steps, ridge 0.001",
  features: ["bias", "cloud", "humidity", "wind"],
  scale,
  w: last.w,
  constant: last.constant,
  table: last.table,
  brier: held.logistic,
  trainingRows: final.length,
  split: { fit: "1-75", development: "76-90", refit: "1-90", test: "91-120" },
  seed: null,
  command: "npm run train",
  tolerance: 1e-9,
  selectedBy: "lowest development Brier score",
  chosen,
  development,
  test: held,
};
fs.writeFileSync(
  process.argv[2] || "data/model.json",
  JSON.stringify(model, null, 2) + "\n",
);
console.log(model);
