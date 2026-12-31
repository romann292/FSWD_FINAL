import React, { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { api, query } from "./api.js";
import { actions, workAt } from "./state.js";
import { useRemote } from "./hooks.js";
import { SkyMap } from "./SkyMap.jsx";
import { pct, useDesk } from "./shared.js";
const names = (a) => (a.length ? a.join(", ") : "none");
/** Pairs whose contribution differs between two scored plans. */
function differences(from, to) {
  return to.pairs
    .map((p, i) => ({
      name: p.left + " / " + p.right,
      by: p.gain - from.pairs[i].gain,
    }))
    .filter((p) => p.by)
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
}
function Delta({ from, to, a, b }) {
  const rows = differences(from, to);
  return (
    <div data-testid="delta">
      <p>
        Added in {b}: {names(to.sites.filter((s) => !from.sites.includes(s)))}.
        Removed: {names(from.sites.filter((s) => !to.sites.includes(s)))}. Score
        change from {a}: {(to.score - from.score).toFixed(6)}. Credit change:{" "}
        {to.cost - from.cost}.
      </p>
      {rows.length > 0 && (
        <details>
          <summary>
            Largest pair change: {rows[0].name} {rows[0].by.toFixed(6)}
          </summary>
          {rows.map((r) => (
            <div key={r.name}>
              {r.name}: {r.by > 0 ? "gained" : "lost"}{" "}
              {Math.abs(r.by).toFixed(6)}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
function Archive({ world }) {
  const [f, set] = useState({ station: "", zone: "" });
  const { data, error } = useRemote("api/archive?" + query(f));
  return (
    <details className="panel">
      <summary>Forecast evaluation, nights 91 to 120</summary>
      <label>
        Station
        <select
          value={f.station}
          onChange={(e) => set({ station: e.target.value, zone: "" })}
        >
          <option value="">All</option>
          {world.stations.map((s) => (
            <option key={s.id}>{s.id}</option>
          ))}
        </select>
      </label>
      <label>
        Weather zone
        <select
          value={f.zone}
          onChange={(e) => set({ station: "", zone: e.target.value })}
        >
          <option value="">All</option>
          {[...new Set(world.stations.map((s) => s.zone))].map((z) => (
            <option key={z}>{z}</option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {data &&
        Object.entries(data.candidates).map(([k, m]) => (
          <div key={k} className="table-responsive">
            <table>
              <caption>
                {k}: n = {m.n}, Brier {m.brier?.toFixed(4)}, usable{" "}
                {m.usable === null ? "n/a" : pct(m.usable)}
              </caption>
              <thead>
                <tr>
                  <th>Band</th>
                  <th>n</th>
                  <th>Mean forecast</th>
                  <th>Observed</th>
                </tr>
              </thead>
              <tbody>
                {m.bands.map((b) => (
                  <tr key={b.lower}>
                    <td>
                      {b.lower} to {b.upper}
                    </td>
                    <td>{b.n || "empty"}</td>
                    <td>{b.n ? pct(b.predicted) : "none"}</td>
                    <td>{b.n ? pct(b.observed) : "none"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </details>
  );
}
export function Planner() {
  const { world, night, send, role, id, place, run, past, busy } = useDesk();
  const work = useSelector(workAt(place)),
    dispatch = useDispatch();
  const ids = past ? night.sites : (work.sites ?? night.sites);
  const [which, pick] = useState(0),
    [chosen, choose] = useState(null),
    [excluded, omit] = useState([]),
    [constant, useConstant] = useState(false),
    [preview, show] = useState(null);
  const set = (sites) => dispatch(actions.sites({ at: place, sites }));
  const cost = world.stations
    .filter((s) => ids.includes(s.id))
    .reduce((n, s) => n + s.cost, 0);
  const valid =
    ids.length > 0 && ids.length <= world.limit && cost <= world.budget;
  const scored = useRemote(
    valid
      ? "api/score?" + query({ campaign: id, sites: [...ids].sort().join(",") })
      : null,
  );
  const same = [...ids].sort().join() === night.sites.join();
  const toggle = (list, s) =>
    list.includes(s) ? list.filter((i) => i !== s) : [...list, s];
  const ask = (extra) =>
    run(async () =>
      show(
        await api(
          "api/compare?" +
            query({
              campaign: id,
              extra,
              exclude: excluded.join(","),
              model: constant ? "constant" : undefined,
              sites: night.sites.join(","),
            }),
        ),
      ),
    );
  return (
    <div className="row g-4">
      <section className="col-lg-7">
        <h2>Shadow track</h2>
        <div role="group" aria-label="Candidate disk">
          {world.hypotheses.map((h, i) => (
            <button
              key={h.id}
              aria-pressed={i === which}
              onClick={() => pick(i)}
            >
              {h.id}
            </button>
          ))}
        </div>
        <SkyMap
          world={world}
          ids={ids}
          night={night}
          candidate={which}
          chosen={chosen}
          choose={choose}
        />
        <Archive world={world} />
      </section>
      <section className="col-lg-5">
        <h2>Station selection</h2>
        <div className="row g-2">
          <div className="col-sm-6">
            <div className="panel h-100">
              <b>
                {same ? "Selection matches saved plan" : "Unsaved selection"}
              </b>
              <p data-testid="draft">
                {names([...ids].sort())}
                <br />
                {ids.length} / {world.limit} stations, {cost} / {world.budget}{" "}
                credits
                <br />
                Score {scored.data?.score.toFixed(6) ?? "not available"}
              </p>
            </div>
          </div>
          <div className="col-sm-6">
            <div className="panel h-100">
              <b>
                {night.phase === "Draft" ? "Last saved plan" : "Locked network"}
              </b>
              <p data-testid="saved">
                {names(night.sites)}
                <br />
                {night.plan
                  ? `${night.plan.cost} credits, ${night.plan.unused} unused`
                  : "Nothing saved"}
                <br />
                Score {night.plan?.score.toFixed(6) ?? "not available"}
              </p>
            </div>
          </div>
        </div>
        {!valid && ids.length > 0 && (
          <p role="alert">This selection exceeds the limits.</p>
        )}
        {scored.error && <p role="alert">{scored.error}</p>}
        {night.plan && scored.data && !same && (
          <Delta from={night.plan} to={scored.data} a="saved" b="selection" />
        )}
        {!past && role === "director" && night.phase === "Draft" && (
          <>
            <button
              disabled={!valid || same || busy}
              onClick={() => send({ action: "plan", sites: ids })}
            >
              Save plan
            </button>
            <button
              disabled={!night.sites.length || !same || busy}
              onClick={() =>
                window.confirm("Lock " + names(night.sites) + "?") &&
                send({ action: "lock" })
              }
            >
              Lock saved plan
            </button>
          </>
        )}
        {!past && <button onClick={() => set(null)}>Use saved</button>}
        <div className="table-responsive">
          <table>
            <thead>
              <tr>
                {["Use", "Site", "Zone", "Cost", "Clear", "Exclude"].map(
                  (n) => (
                    <th key={n}>{n}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {world.stations.map((s) => (
                <tr key={s.id}>
                  <td>
                    <input
                      aria-label={"Select " + s.id}
                      type="checkbox"
                      disabled={past}
                      checked={ids.includes(s.id)}
                      onChange={() => set(toggle(ids, s.id))}
                    />
                  </td>
                  <td>{s.id}</td>
                  <td>{s.zone}</td>
                  <td>{s.cost}</td>
                  <td>{pct(s.p)}</td>
                  <td>
                    <input
                      aria-label={"Exclude " + s.id}
                      type="checkbox"
                      checked={excluded.includes(s.id)}
                      onChange={() => omit(toggle(excluded, s.id))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">
          Forecasts: {world.modelId}. Catalogue {world.catalogueId}.
        </p>
        <div className="panel preview">
          <h3>Preview only, nothing is committed</h3>
          <label>
            <input
              type="checkbox"
              checked={constant}
              onChange={(e) => useConstant(e.target.checked)}
            />{" "}
            Use the constant forecast
          </label>
          <button onClick={() => ask(0)}>Optimise</button>
          <button onClick={() => ask(1)}>Optimise with one extra credit</button>
          {preview && (
            <div data-testid="preview">
              <p>
                Budget {preview.budget}, {preview.modelId},{" "}
                {preview.optimum.examined} feasible plans examined
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Policy</th>
                    <th>Stations</th>
                    <th>Cost</th>
                    <th>Score</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Original best", preview.original],
                    ["Recommended", preview.optimum],
                    ["Best forecast first", preview.greedy],
                    ["Forecast above 70%", preview.threshold],
                    ["Saved plan, this model", preview.manual],
                  ]
                    .filter(([, p]) => p)
                    .map(([n, p]) => (
                      <tr key={n}>
                        <td>{n}</td>
                        <td>{p.note || names(p.sites)}</td>
                        <td>{p.cost}</td>
                        <td>{p.score.toFixed(6)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <Delta
                from={preview.original}
                to={preview.optimum}
                a="original"
                b="recommendation"
              />
              {scored.data && !constant && (
                <div data-testid="manual">
                  <h4 className="h6">My selection against recommendation</h4>
                  <Delta
                    from={preview.optimum}
                    to={scored.data}
                    a="recommendation"
                    b="my selection"
                  />
                </div>
              )}
              <details>
                <summary>Pair contributions</summary>
                {preview.optimum.pairs.map((p) => (
                  <div key={p.left + p.right}>
                    {p.left} / {p.right}: {p.gain.toFixed(6)}, seen{" "}
                    {pct(p.probability)} via{" "}
                    {p.zones
                      .map(
                        (z) => `${z.zone} ${pct(z.m)} (${z.sites.join(", ")})`,
                      )
                      .join("; ") || "no station"}
                  </div>
                ))}
              </details>
              {!past && (
                <button onClick={() => set(preview.optimum.sites)}>
                  Copy into my selection
                </button>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
