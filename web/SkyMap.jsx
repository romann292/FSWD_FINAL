import React, { useEffect, useMemo, useState } from "react";
const chordText = (c) => (c ? `${c.start} to ${c.end} ms` : "MISS");
export function SkyMap({ world, ids, night, candidate, chosen, choose }) {
  const h = world.hypotheses[candidate];
  const [time, move] = useState(0),
    [playing, play] = useState(false);
  const frame = useMemo(() => {
    const xs = world.stations.map((s) => s.x),
      ys = [
        ...world.stations.map((s) => s.y),
        ...world.hypotheses.flatMap((b) => [
          b.centre - b.radius,
          b.centre + b.radius,
        ]),
      ];
    const x0 = Math.min(...xs) - 6,
      x1 = Math.max(...xs) + 6,
      y0 = Math.min(...ys) - 2,
      y1 = Math.max(...ys) + 2;
    const big = Math.max(...world.hypotheses.map((b) => b.radius));
    const raw = Math.max(x1 - x0, y1 - y0) / 8;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= raw);
    const ticks = (a, b) => {
      const out = [];
      for (let n = Math.ceil(a / step); n * step <= b; n++)
        out.push(+(n * step).toPrecision(6));
      return out;
    };
    const t = Math.ceil(
      (1000 * (Math.max(Math.abs(x0), Math.abs(x1)) + big)) / world.speed,
    );
    // One scale for both axes keeps the disk a true circle.
    const k = 600 / (x1 - x0);
    return { x0, x1, y0, y1, k, t, tx: ticks(x0, x1), ty: ticks(y0, y1) };
  }, [world]);
  const { x0, x1, y0, y1, k, t } = frame;
  const X = (x) => 48 + (x - x0) * k,
    Y = (y) => 10 + (y1 - y) * k;
  const H = (y1 - y0) * k;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () => move((v) => (v + 40 > t ? -t : v + 40)),
      40,
    );
    return () => clearInterval(timer);
  }, [playing, t]);
  const report = (id) => night.reports.find((r) => r.station === id);
  const status = (id) =>
    !night.sites.includes(id)
      ? "not deployed"
      : report(id)
        ? report(id).kind + " r" + report(id).revision
        : "pending";
  const s = world.stations.find((i) => i.id === chosen);
  return (
    <>
      <div className="d-flex align-items-center flex-wrap">
        <button type="button" onClick={() => play(!playing)}>
          {playing ? "Pause" : "Play"}
        </button>
        <label className="flex-grow-1">
          Network time {time} ms
          <input
            className="w-100"
            type="range"
            min={-t}
            max={t}
            step="1"
            value={time}
            onChange={(e) => {
              play(false);
              move(+e.target.value);
            }}
          />
        </label>
      </div>
      <svg
        viewBox={`0 0 660 ${H + 52}`}
        role="group"
        aria-label={`Station map with candidate ${h.id}. The table below lists the same data.`}
      >
        <clipPath id="field">
          <rect x="48" y="10" width="600" height={H} />
        </clipPath>
        <rect x="48" y="10" width="600" height={H} className="field" />
        <g clipPath="url(#field)">
          <rect
            x="48"
            width="600"
            y={Y(h.centre + h.radius)}
            height={2 * h.radius * k}
            className="band"
          />
          <circle
            cx={X((world.speed * time) / 1000)}
            cy={Y(h.centre)}
            r={h.radius * k}
            className="disk"
          />
        </g>
        {frame.ty.map((n) => (
          <g key={"y" + n}>
            <path d={`M48 ${Y(n)}h600`} className="grid" />
            <text x="42" y={Y(n) + 4} textAnchor="end">
              {n}
            </text>
          </g>
        ))}
        {frame.tx.map((n) => (
          <text key={"x" + n} x={X(n)} y={H + 26} textAnchor="middle">
            {n}
          </text>
        ))}
        <text x="348" y={H + 46} textAnchor="middle">
          x along track (km), shadow moves right
        </text>
        <text
          transform={`translate(12 ${H / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          y cross track (km)
        </text>
        {world.stations.map((i) => {
          const on = ids.includes(i.id);
          return (
            <g
              key={i.id}
              role="button"
              tabIndex="0"
              className={"station" + (chosen === i.id ? " chosen" : "")}
              aria-label={`${i.id}, ${on ? "selected" : "not selected"}, ${status(i.id)}`}
              transform={`translate(${X(i.x)} ${Y(i.y)})`}
              onClick={() => choose(i.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  choose(i.id);
                }
              }}
            >
              <circle r="14" fill="transparent" />
              {on ? (
                <rect x="-6" y="-6" width="12" height="12" className="on" />
              ) : (
                <circle r="5" className="off" />
              )}
              <text
                x={i.x < 0 ? -11 : 11}
                y="4"
                textAnchor={i.x < 0 ? "end" : "start"}
              >
                {i.id}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="note">
        Squares are selected stations, circles are not. The band is the path of{" "}
        {h.id}. Click a station, or reach it with Tab and press Enter.
      </p>
      {s && (
        <div className="panel" aria-live="polite" data-testid="station">
          <h3>{s.id}</h3>
          <dl className="facts">
            <dt>Cost</dt>
            <dd>{s.cost} credits</dd>
            <dt>Clear-sky forecast</dt>
            <dd>
              {(100 * s.p).toFixed(1)}% ({s.source}) from cloud {s.cloud ?? "?"}
              %, humidity {s.humidity ?? "?"}%, wind {s.wind ?? "?"} m/s
            </dd>
            <dt>Position and zone</dt>
            <dd>
              ({s.x}, {s.y}) km, zone {s.zone}, clock {s.clock} ms
            </dd>
            <dt>{h.id} contacts, network time</dt>
            <dd>
              {chordText(s.predictions[candidate])}
              {s.predictions[candidate] &&
                ` (${s.predictions[candidate].duration.toFixed(3)} ms)`}
            </dd>
            <dt>Latest evidence</dt>
            <dd>
              {status(s.id)}
              {report(s.id)?.kind === "HIT" &&
                `, local ${report(s.id).start} to ${report(s.id).end} ms`}
            </dd>
          </dl>
        </div>
      )}
      <details>
        <summary>Map as a table</summary>
        <div className="table-responsive">
          <table>
            <caption>Stations and predictions for {h.id}</caption>
            <thead>
              <tr>
                {[
                  "Site",
                  "x km",
                  "y km",
                  "Selected",
                  "Status",
                  "Predicted",
                ].map((n) => (
                  <th key={n} scope="col">
                    {n}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {world.stations.map((i) => (
                <tr key={i.id}>
                  <th scope="row">
                    <button type="button" onClick={() => choose(i.id)}>
                      {i.id}
                    </button>
                  </th>
                  <td>{i.x}</td>
                  <td>{i.y}</td>
                  <td>{ids.includes(i.id) ? "yes" : "no"}</td>
                  <td>{status(i.id)}</td>
                  <td>{chordText(i.predictions[candidate])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
