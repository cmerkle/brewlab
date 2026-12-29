import { useEffect, useState } from "react";
import { api, type Brew } from "../api";
import type { CaffeineDrink, drinkCups } from "../../shared/caffeine";
import type { dailyCaffeine, Unit } from "../../shared/insights";
import { CaffeineInfo } from "../CaffeineInfo";
import { ChartCard, ColumnChart } from "./charts";

/** A cup of a brew, or a drink you didn't brew. */
export type CaffeineCup = Brew | ReturnType<typeof drinkCups<CaffeineDrink>>[number];
const mg = (value: number) => Math.round(value).toLocaleString();
/** The daily limit of the person in view: your own setting, or another person's (null while it loads or if it can't be read). */
export function useCaffeineLimit(personId: number | undefined, ownLimit: number): number | null {
  // Kept with whose it is, so switching people never shows the last person's limit while the new one loads.
  const [otherLimit, setOtherLimit] = useState<{ personId: number; limitMg: number } | null>(null);
  useEffect(() => {
    if (personId == null) return;
    let live = true;
    api.get<{ limitMg: number }>(`/api/caffeine-limit?who=${personId}`)
      .then(({ limitMg }) => { if (live) setOtherLimit({ personId, limitMg }); }, () => { if (live) setOtherLimit(null); });
    return () => { live = false; };
  }, [personId]);
  return personId == null ? ownLimit : otherLimit?.personId === personId ? otherLimit.limitMg : null;
}

/** "Today · 180 / 400 mg" (no limit: "Today · 180 mg"). */
export const caffeineTodayWords = (today: number, limit: number | null) => `Today · ${mg(today)}${limit != null ? ` / ${mg(limit)}` : ""}\u00a0mg`;

const fullDate = (date: Date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** `limit`: the page's `useCaffeineLimit` (one lookup, so the Overview card and the chart agree). */
export function CaffeineChart({ intake, unit, limit, onAdd, onBucket }: {
  intake: ReturnType<typeof dailyCaffeine<CaffeineCup>>; unit: Unit;
  limit: number | null; onBucket: (label: string, cups: CaffeineCup[]) => void;
  /** Your own chart: adds a drink you didn't brew. */ onAdd?: () => void;
}) {
  const { today, buckets } = intake;
  const title = unit === "day" ? "Daily caffeine intake" : `Average daily caffeine by ${unit}`;
  const amountUnit = unit === "day" ? "mg" : "mg/day";
  const bucketTitle = (bucket: (typeof buckets)[number]) => unit === "week" ? `Week of ${fullDate(bucket.start)}`
    : unit === "day" ? fullDate(bucket.start) : bucket.label;
  return <ChartCard wide title={title} testId="chart-caffeine"
    sub={<span data-testid="caffeine-today">{caffeineTodayWords(today, limit)} estimated</span>}
    action={<>{onAdd && <button type="button" className="link small" aria-label="Add caffeine from a drink you didn't brew" onClick={onAdd}>Add</button>}<CaffeineInfo /></>}
    table={{ head: [unit, `Estimated caffeine (${amountUnit})`, "Drinks"], rows: buckets.map((bucket) => [bucketTitle(bucket), mg(bucket.value), bucket.items.length]) }}>
    <ColumnChart unit={[amountUnit, amountUnit]} format={mg} ariaLabel={title}
      reference={limit != null ? { value: limit, label: `${mg(limit)} mg daily limit` } : undefined}
      data={buckets.map((bucket) => ({ label: bucket.label, value: bucket.value,
        open: bucket.items.length ? () => onBucket(bucketTitle(bucket), bucket.items) : undefined }))} />
  </ChartCard>;
}
