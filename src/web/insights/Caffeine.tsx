import { useEffect, useMemo, useState } from "react";
import { api, type Brew } from "../api";
import { periodBuckets, type dailyCaffeine, type Unit } from "../../shared/insights";
import { Info } from "../ui";
import { ChartCard, ColumnChart } from "./charts";

const mg = (value: number) => Math.round(value).toLocaleString();
const fullDate = (date: Date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export function CaffeineChart({ days, range, unit, personId, ownLimit, onBucket }: {
  days: ReturnType<typeof dailyCaffeine<Brew>>["days"]; range: { from: Date; to: Date }; unit: Unit;
  personId?: number; ownLimit: number; onBucket: (label: string, cups: Brew[]) => void;
}) {
  const [otherLimit, setOtherLimit] = useState<number | null>(null);
  const limit = personId == null ? ownLimit : otherLimit;
  const today = days.at(-1)?.value ?? 0;
  useEffect(() => {
    if (personId == null) return;
    let live = true;
    api.get<{ limitMg: number }>(`/api/caffeine-limit?who=${personId}`)
      .then(({ limitMg }) => { if (live) setOtherLimit(limitMg); }, () => { if (live) setOtherLimit(null); });
    return () => { live = false; };
  }, [personId]);
  const buckets = useMemo(() => {
    if (unit === "day") return days;
    // The daily limit is comparable to a daily average, including partial weeks and months.
    return periodBuckets(days, (day) => day.start, range, unit).map(({ items, ...bucket }) => ({
      ...bucket, value: items.length ? items.reduce((sum, day) => sum + day.value, 0) / items.length : 0,
      items: items.flatMap((day) => day.items),
    }));
  }, [days, range, unit]);
  const title = unit === "day" ? "Daily caffeine intake" : `Average daily caffeine by ${unit}`;
  const amountUnit = unit === "day" ? "mg" : "mg/day";
  const bucketTitle = (bucket: (typeof buckets)[number]) => unit === "week" ? `Week of ${fullDate(bucket.start)}`
    : unit === "day" ? fullDate(bucket.start) : bucket.label;
  return <ChartCard wide title={title} testId="chart-caffeine"
    sub={<span data-testid="caffeine-today">Today · {mg(today)}{limit != null ? ` / ${mg(limit)}` : ""} mg estimated</span>}
    action={<Info about="the caffeine estimate">Estimated from coffee dose, bean type, decaf or blend information when available, and brew method. Shared brews are split evenly. Only logged brews count.</Info>}
    table={{ head: [unit, `Estimated caffeine (${amountUnit})`, "Cups"], rows: buckets.map((bucket) => [bucketTitle(bucket), mg(bucket.value), bucket.items.length]) }}>
    <ColumnChart unit={[amountUnit, amountUnit]} format={mg} ariaLabel={title}
      reference={limit != null ? { value: limit, label: `${mg(limit)} mg daily limit` } : undefined}
      data={buckets.map((bucket) => ({ label: bucket.label, value: bucket.value,
        open: bucket.items.length ? () => onBucket(bucketTitle(bucket), bucket.items) : undefined }))} />
  </ChartCard>;
}
