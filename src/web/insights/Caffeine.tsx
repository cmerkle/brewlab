import { useCallback, useEffect, useState } from "react";
import { api, type Brew } from "../api";
import type { dailyCaffeine } from "../../shared/insights";
import { Info } from "../ui";
import { ChartCard, ColumnChart } from "./charts";

const mg = (value: number) => Math.round(value).toLocaleString();
const fullDate = (date: Date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export function CaffeineChart({ days, personId, ownLimit, onDay }: {
  days: ReturnType<typeof dailyCaffeine<Brew>>["days"]; personId?: number; ownLimit: number; onDay: (label: string, cups: Brew[]) => void;
}) {
  const [otherLimit, setOtherLimit] = useState<number | null>(null);
  const limit = personId == null ? ownLimit : otherLimit;
  const today = days.at(-1)?.value ?? 0;
  const scrollable = days.length > 31;
  useEffect(() => {
    if (personId == null) return;
    let live = true;
    api.get<{ limitMg: number }>(`/api/caffeine-limit?who=${personId}`)
      .then(({ limitMg }) => { if (live) setOtherLimit(limitMg); }, () => { if (live) setOtherLimit(null); });
    return () => { live = false; };
  }, [personId]);
  const scroll = useCallback((area: HTMLDivElement | null) => {
    if (area) area.scrollLeft = area.scrollWidth - area.clientWidth;
  }, [days.length]);

  const columns = <ColumnChart unit={["mg", "mg"]} format={mg} ariaLabel="Estimated daily caffeine in milligrams"
    reference={limit != null ? { value: limit, label: `${mg(limit)} mg limit` } : undefined}
    data={days.map((day) => ({ label: day.label, value: day.value, detail: scrollable ? fullDate(day.start) : undefined,
      open: day.items.length ? () => onDay(fullDate(day.start), day.items) : undefined }))} />;
  return <ChartCard wide title="Daily caffeine intake" testId="chart-caffeine"
    sub={<span data-testid="caffeine-today">Today · {mg(today)}{limit != null ? ` / ${mg(limit)}` : ""} mg estimated</span>}
    action={<Info about="the caffeine estimate">Estimated from coffee dose, bean type, decaf or blend information when available, and brew method. Shared brews are split evenly. Only logged brews count.</Info>}
    table={{ head: ["Day", "Estimated caffeine (mg)", "Cups"], rows: days.map((day) => [fullDate(day.start), mg(day.value), day.items.length]) }}>
    {scrollable ? <div className="table-wrap" ref={scroll} tabIndex={0} role="region" aria-label="Daily caffeine chart, scroll for previous dates">
      <div style={{ minWidth: 40 + days.length * 12 }}>{columns}</div>
    </div> : columns}
  </ChartCard>;
}
