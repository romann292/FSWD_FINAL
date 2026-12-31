import React, { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { actions, workAt } from "./state.js";
import { useDesk } from "./shared.js";
const blank = { kind: "", start: "", end: "" };
export function Capture() {
  const { night, role, send, world, place, past, busy } = useDesk();
  const work = useSelector(workAt(place)),
    dispatch = useDispatch();
  const [site, pick] = useState("");
  const current = night.sites.includes(site)
    ? site
    : night.pending[0] || night.sites[0];
  const form = work.forms[current] || blank;
  const edit = (change) =>
    dispatch(
      actions.form({
        at: place,
        station: current,
        form: { ...form, ...change },
      }),
    );
  const last = night.reports.find((r) => r.station === current);
  const rev = (last?.revision || 0) + 1;
  const whole = (v) => /^-?\d+$/.test(v) && Math.abs(+v) <= 60000;
  const problem = !form.kind
    ? "Choose a signal."
    : form.kind !== "HIT"
      ? ""
      : !whole(form.start) || !whole(form.end)
        ? "Enter whole milliseconds between -60000 and 60000."
        : +form.end <= +form.start
          ? "The last contact must be later than the first."
          : "";
  async function submit(e) {
    e.preventDefault();
    const ok = await send({
      action: "report",
      station: current,
      kind: form.kind,
      revision: rev,
      ...(form.kind === "HIT" ? { start: +form.start, end: +form.end } : {}),
    });
    // The typed readings stay until the server acknowledges them.
    if (ok)
      dispatch(actions.form({ at: place, station: current, form: blank }));
  }
  return (
    <div className="row g-4">
      <section className="col-lg-5">
        <h2>Observation console</h2>
        {!past && night.phase === "Live" && role === "observer" ? (
          <form className="panel" onSubmit={submit}>
            <label>
              Station
              <select value={current} onChange={(e) => pick(e.target.value)}>
                {night.sites.map((s) => (
                  <option key={s} value={s}>
                    {s}
                    {night.pending.includes(s) ? " (pending)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend>Signal</legend>
              {[
                ["HIT", "Star disappeared"],
                ["MISS", "Clear, no disappearance"],
                ["CLOUD", "No optical evidence"],
              ].map(([k, t]) => (
                <label key={k} className="choice">
                  <input
                    type="radio"
                    name="kind"
                    value={k}
                    checked={form.kind === k}
                    onChange={() => edit({ kind: k })}
                  />{" "}
                  {k} <small>{t}</small>
                </label>
              ))}
            </fieldset>
            {form.kind === "HIT" &&
              [
                ["start", "First contact"],
                ["end", "Last contact"],
              ].map(([k, t]) => (
                <label key={k}>
                  {t} (local ms)
                  <span className="d-flex">
                    <button
                      type="button"
                      aria-label={"Change sign of " + t.toLowerCase()}
                      onClick={() =>
                        edit({
                          [k]: form[k].startsWith("-")
                            ? form[k].slice(1)
                            : "-" + form[k],
                        })
                      }
                    >
                      ±
                    </button>
                    <input
                      name={k}
                      className="flex-grow-1"
                      inputMode="numeric"
                      autoComplete="off"
                      value={form[k]}
                      onChange={(e) => edit({ [k]: e.target.value.trim() })}
                    />
                  </span>
                </label>
              ))}
            <p className="note">
              Station clock offset{" "}
              {world.stations.find((s) => s.id === current)?.clock} ms. Enter
              the times exactly as the instrument shows them.
            </p>
            {problem && <p id="problem">{problem}</p>}
            <button className="primary" disabled={!!problem || busy}>
              Submit {current} revision {rev}
            </button>
          </form>
        ) : (
          <p className="panel">
            {past
              ? "This is a historical view. Return to live to submit evidence."
              : night.phase === "Draft"
                ? "Waiting for the director to lock a network."
                : night.phase === "Sealed"
                  ? "This campaign is sealed. No evidence can be added."
                  : "Only the observer can submit evidence."}
          </p>
        )}
        {!past && role === "director" && night.phase === "Live" && (
          <button
            disabled={night.pending.length > 0 || busy}
            onClick={() =>
              window.confirm("Seal this campaign permanently?") &&
              send({ action: "seal" })
            }
          >
            Seal campaign
          </button>
        )}
      </section>
      <section className="col-lg-7">
        <h2>Deployed stations</h2>
        {!night.sites.length && <p>No network has been saved.</p>}
        {night.pending.length > 0 && night.phase === "Live" && (
          <p>Still pending: {night.pending.join(", ")}</p>
        )}
        {night.sites.map((s) => {
          const o = night.observations.find((x) => x.station === s);
          return (
            <div key={s} className="panel" data-testid={"report-" + s}>
              <b>{s}</b>{" "}
              <span className={"badge-" + (o?.kind || "PENDING")}>
                {o ? `${o.kind}, revision ${o.revision}` : "PENDING"}
              </span>
              {o?.network && (
                <div>
                  Local {o.start} to {o.end} ms, clock {o.clock} ms, network{" "}
                  {o.network.start} to {o.network.end} ms
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
