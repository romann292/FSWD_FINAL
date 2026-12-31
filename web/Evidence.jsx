import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, query } from "./api.js";
import { useRemote } from "./hooks.js";
import { pct, useDesk } from "./shared.js";
const time = (c) => (c ? `${c.start} to ${c.end}` : "MISS");
function Ranking({ rows }) {
  return rows.map((h) => (
    <details key={h.id} className="panel">
      <summary>
        {h.id}, {pct(h.p)}, centre {h.centre} km, radius {h.radius} km
      </summary>
      <progress value={h.p} max="1" aria-label={h.id + " probability"} />
      <p>
        Prior {pct(h.prior)}, posterior {h.p.toPrecision(6)}
      </p>
      {h.factors.map((f) => (
        <div key={f.station}>
          {f.station}: factor {f.likelihood.toPrecision(4)}, predicted{" "}
          {time(f.predicted)}
        </div>
      ))}
    </details>
  ));
}
function Contacts({ night }) {
  const top = night.posterior[0];
  if (!night.observations.length) return <p>No observations recorded yet.</p>;
  return (
    <div className="table-responsive">
      <table>
        <caption>
          Corrected readings against {top.id}, network milliseconds
        </caption>
        <thead>
          <tr>
            {["Site", "Reading", "Observed", "Predicted", "Factor"].map((n) => (
              <th key={n}>{n}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {night.observations.map((o) => {
            const f = top.factors.find((x) => x.station === o.station);
            return (
              <tr key={o.station}>
                <td>{o.station}</td>
                <td>
                  {o.kind} r{o.revision}
                </td>
                <td>{o.network ? time(o.network) : "none"}</td>
                <td>{time(f.predicted)}</td>
                <td>{f.likelihood.toPrecision(4)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
export function Evidence() {
  const { night, id, past, run } = useDesk();
  const [params, go] = useSearchParams();
  const omit = params.get("omit") || "";
  const events = useRemote(
    "api/night/" + id + "/events?" + query({ v: past ? "" : night.version }),
  );
  const review = useRemote(
    "api/night/" + id + "/review?" + query({ at: night.version, omit }),
  );
  const select = (v) => {
    const p = new URLSearchParams(params);
    if (v) p.set("omit", v);
    else p.delete("omit");
    go(p);
  };
  const save = () =>
    run(async () => {
      const data = await api(
        "api/night/" + id + "/export?" + query({ at: night.version }),
      );
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      a.download = `${id}-v${night.version}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  const r = review.data;
  return (
    <div className="row g-4">
      <section className="col-lg-7">
        <h2>Evidence at v{night.version}</h2>
        <label>
          Evidence set
          <select value={omit} onChange={(e) => select(e.target.value)}>
            <option value="">All readings</option>
            {night.reports.map((s) => (
              <option key={s.station} value={s.station}>
                Without {s.station}
              </option>
            ))}
          </select>
        </label>
        {review.error && <p role="alert">{review.error}</p>}
        {r && (
          <p className={omit ? "panel preview" : "panel"} data-testid="verdict">
            <b>{omit ? "Temporary comparison" : "Assessment"}:</b> {r.verdict},{" "}
            {r.clear} clear station(s).
            {omit &&
              ` ${r.published.leader} moves from ${pct(r.published.p)} to ${pct(r.published.afterOmission)}. The verdict ${r.supportChanged ? "changes" : "is unchanged"}. The record is untouched.`}
          </p>
        )}
        {night.indistinguishable.map((g) => (
          <p key={g.join()}>
            {g.join(" and ")} predict identical contacts at every deployed
            station. No reading here can separate them.
          </p>
        ))}
        <Contacts night={night} />
        <Ranking rows={r?.ranking || night.posterior} />
      </section>
      <section className="col-lg-5">
        <h2>Decision history</h2>
        <button onClick={save}>Export publication</button>
        <Link to={`/c/${id}/publication?at=${night.version}`}>
          Publication view
        </Link>
        {events.error && <p role="alert">{events.error}</p>}
        {events.data?.length === 0 && <p>No decisions yet.</p>}
        <ol className="journal">
          {(events.data || []).map((e) => (
            <li key={e.seq}>
              <Link
                to={`/c/${id}/evidence?at=${e.version}`}
                aria-current={
                  past && e.version === night.version ? "true" : undefined
                }
              >
                v{e.version}
              </Link>{" "}
              {e.actor}: {e.command.action} {e.command.station} {e.command.kind}{" "}
              {e.command.revision ? "r" + e.command.revision : ""}
              <small className="d-block">{e.at}</small>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
export function Publication() {
  const { night, id, world } = useDesk();
  const top = night.posterior[0];
  return (
    <article className="publication">
      <h2>
        Publication: {id}, version {night.version}
      </h2>
      <p>
        <b>{night.phase === "Sealed" ? "Sealed" : "Provisional, not sealed"}</b>
        , verdict {night.verdict}
      </p>
      <p>{night.statement}</p>
      <h3>Observed track</h3>
      <p>
        Leading candidate {top.id}: centre {top.centre} km, radius {top.radius}{" "}
        km, speed {world.speed} km/s along +x.
      </p>
      <Contacts night={night} />
      <h3>Remaining uncertainty</h3>
      <table>
        <thead>
          <tr>
            <th>Candidate</th>
            <th>Centre km</th>
            <th>Radius km</th>
            <th>Probability</th>
          </tr>
        </thead>
        <tbody>
          {night.posterior.map((h) => (
            <tr key={h.id}>
              <td>{h.id}</td>
              <td>{h.centre}</td>
              <td>{h.radius}</td>
              <td>{h.p.toPrecision(5)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {night.indistinguishable.map((g) => (
        <p key={g.join()}>Not separable here: {g.join(", ")}.</p>
      ))}
      <p className="note">
        Release {world.release}. Catalogue {night.catalogueId}. Model{" "}
        {night.modelId}. Weather {night.weatherOrigin}.
      </p>
      <button className="no-print" onClick={() => window.print()}>
        Print
      </button>
    </article>
  );
}
