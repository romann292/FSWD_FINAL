import { BadRequestException } from "@nestjs/common";
import { forecast, model, read, sky } from "./sky";
type Row = {
  night: number;
  id: string;
  cloud: number;
  humidity: number;
  wind: number;
  usable: number;
};
const mean = (a: number[]) =>
  a.length ? a.reduce((n, v) => n + v, 0) / a.length : null;
export function summarise(rows: Row[], predict: (r: Row) => number) {
  const obs = rows.map((r) => ({ p: predict(r), y: r.usable }));
  return {
    n: obs.length,
    brier: mean(obs.map((o) => (o.p - o.y) ** 2)),
    usable: mean(obs.map((o) => o.y)),
    bands: [0, 1, 2, 3, 4].map((i) => {
      const b = obs.filter((o) => Math.min(4, Math.floor(o.p * 5)) === i);
      return {
        lower: i / 5,
        upper: (i + 1) / 5,
        n: b.length,
        predicted: mean(b.map((o) => o.p)),
        observed: mean(b.map((o) => o.y)),
      };
    }),
  };
}
/** Empirical table: smoothed usable rate per cloud and humidity cell. */
export function cell(r: { cloud: number; humidity: number }) {
  return Math.min(4, Math.floor(r.cloud / 20)) * 2 + (r.humidity >= 55 ? 1 : 0);
}
/** Final comparison only: nights 91 to 120, never used for fitting. */
export function archive(station?: string, zone?: string) {
  const zoneOf = new Map(sky.stations.map((s) => [s.id, s.zone]));
  if (station && !zoneOf.has(station))
    throw new BadRequestException("Unknown station " + station);
  if (zone && ![...zoneOf.values()].includes(zone))
    throw new BadRequestException("Unknown weather zone " + zone);
  const rows = (read("nights") as Row[]).filter(
    (r) =>
      r.night > 90 &&
      (!station || r.id === station) &&
      (!zone || zoneOf.get(r.id) === zone),
  );
  const table = model.table as number[];
  return {
    model: model.version,
    nights: "91-120",
    filter: { station: station || null, zone: zone || null },
    candidates: {
      constant: summarise(rows, () => model.constant),
      logistic: summarise(rows, (r) => forecast(r as any).p),
      table: summarise(rows, (r) => table[cell(r)]),
    },
  };
}
