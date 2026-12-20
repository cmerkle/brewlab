import { useEffect, useMemo, useState } from "react";
import { api, type Brew } from "../api";
import { caffeineShareMg } from "../../shared/caffeine";
import { brewDate, dayKey, eventTimeline, periodRange, type Period } from "../../shared/insights";
import { Info } from "../ui";
import { ChartCard, ColumnChart } from "./charts";

const DAYS_PER_PAGE = 30;
const daysBefore = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - days);
const mg = (value: number) => Math.round(value).toLocaleString();

const useLocalDay = () => {
  const [day, setDay] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const update = () => setDay(dayKey(new Date()));
    const interval = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(interval); window.removeEventListener("focus", update); };
  }, []);
  return day;
};

export function CaffeineChart({ brews, period, personId, ownLimit, onDay }: {
  brews: Brew[]; period: Period; personId?: number; ownLimit: number; onDay: (label: string, cups: Brew[]) => void;
}) {
  const [otherLimit, setOtherLimit] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const day = useLocalDay();
  useEffect(() => {
    if (personId == null) return;
    let live = true;
    api.get<{ limitMg: number }>(`/api/caffeine-limit?who=${personId}`)
      .then(({ limitMg }) => { if (live) setOtherLimit(limitMg); }, () => { if (live) setOtherLimit(null); });
    return () => { live = false; };
  }, [personId]);
  const limit = personId == null ? ownLimit : otherLimit;
  const { today, buckets, earlier, later } = useMemo(() => {
    const now = brewDate(day);
    const events = brews.filter((b) => caffeineShareMg(b) > 0).map((b) => ({
      date: brewDate(b.brewedAt), value: caffeineShareMg(b), item: b,
    })).filter((e) => Number.isFinite(e.date.getTime()));
    const first = events.reduce((min, e) => e.date < min ? e.date : min, now);
    const { from, to } = periodRange(period, now, first);
    const requestedEnd = daysBefore(to, page * DAYS_PER_PAGE);
    const end = requestedEnd > from ? requestedEnd : daysBefore(from, -1);
    const start = new Date(Math.max(+from, +daysBefore(end, DAYS_PER_PAGE)));
    const today = events.reduce((sum, e) => dayKey(e.date) === day ? sum + e.value : sum, 0);
    return { today, buckets: eventTimeline(events, { from: start, to: end }, "day"), earlier: start > from, later: page > 0 };
  }, [brews, period, day, page]);

  return <ChartCard wide title="Daily caffeine intake" testId="chart-caffeine"
    sub={<span data-testid="caffeine-today">Today · {mg(today)}{limit != null ? ` / ${mg(limit)}` : ""} mg estimated</span>}
    action={<Info about="the caffeine estimate">Estimated from coffee dose, bean type, decaf or blend information when available, and brew method. Shared brews are split evenly. Only logged brews count.</Info>}
    controls={(earlier || later) && <div className="row wrap">
      <button type="button" onClick={() => setPage(page + 1)} disabled={!earlier}>Earlier days</button>
      <button type="button" onClick={() => setPage(page - 1)} disabled={!later}>Later days</button>
      <span className="muted small">{buckets[0]?.label} – {buckets.at(-1)?.label}</span>
    </div>}
    table={{ head: ["Day", "Estimated caffeine (mg)", "Cups"], rows: buckets.map((b) => [b.label, mg(b.value), b.items.length]) }}>
    <ColumnChart unit={["mg", "mg"]} format={mg} ariaLabel="Estimated daily caffeine in milligrams"
      reference={limit != null ? { value: limit, label: `${mg(limit)} mg limit` } : undefined}
      data={buckets.map((b) => ({ label: b.label, value: b.value, open: b.items.length ? () => onDay(b.label, b.items) : undefined }))} />
  </ChartCard>;
}
