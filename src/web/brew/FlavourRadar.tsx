import { useId } from "react";
import { ROASTER_NOTE_SCALE } from "../../shared/roaster-notes";
import { useBrewVocab } from "./Advice";

const AXES = [
  { id: "acidity", label: "Acidity", anchor: "middle", labelX: 160, labelY: 13 },
  { id: "body", label: "Body", anchor: "start", labelX: 223, labelY: 53 },
  { id: "sweetness", label: "Sweetness", anchor: "start", labelX: 245, labelY: 110 },
  { id: ROASTER_NOTE_SCALE.id, label: "Roaster notes", anchor: "start", labelX: 223, labelY: 171 },
  { id: "extraction", label: "Extraction balance", anchor: "middle", labelX: 160, labelY: 207 },
  { id: "strength", label: "Strength", anchor: "end", labelX: 97, labelY: 171 },
  { id: "clarity", label: "Clarity", anchor: "end", labelX: 75, labelY: 110 },
  { id: "aroma", label: "Aroma", anchor: "end", labelX: 97, labelY: 53 },
] as const;
const CX = 160, CY = 117, RADIUS = 74;
const STOPS = [1, 2, 3, 4, 5];
const point = ({ dx, dy }: { dx: number; dy: number }, value: number) => ({
  x: CX + dx * RADIUS * value / 5,
  y: CY + dy * RADIUS * value / 5,
});
const xy = ({ x, y }: { x: number; y: number }) => `${x},${y}`;
const displayScore = (value: number) => Number(value.toFixed(1));

export function FlavourRadar({ scores, roasterNoteScore }: { scores?: Record<string, number>; roasterNoteScore?: number | null }) {
  const titleId = useId();
  const defs = useBrewVocab()?.sliders ?? [];
  const rated = AXES.flatMap((axis) => {
    const score = axis.id === ROASTER_NOTE_SCALE.id ? roasterNoteScore : scores?.[axis.id];
    const validScore = score != null && score >= 1 && score <= 5 ? score : null;
    // Extraction's middle stop is balanced. Both directions away from it reduce balance equally.
    const value = axis.id === "extraction" && validScore != null ? 5 - 2 * Math.abs(validScore - 3) : validScore;
    return value == null ? [] : [{ ...axis, value }];
  });
  if (rated.length < 3) return null;
  const axes = rated.map((axis, index) => {
    const angle = 2 * Math.PI * index / rated.length;
    const dx = Math.sin(angle), dy = -Math.cos(angle);
    const labelRadius = 104;
    return { ...axis, dx, dy, mark: point({ dx, dy }, axis.value), labelX: CX + dx * labelRadius,
      labelY: CY + dy * labelRadius, anchor: dx < -0.25 ? "end" as const : dx > 0.25 ? "start" as const : "middle" as const };
  });

  // "Extraction balance" is the longest name: beside the chart (not above or below it) it needs more room.
  const wide = axes.some((a) => a.id === "extraction" && a.anchor !== "middle");
  return (
    <svg className="flavour-radar" viewBox={wide ? "-65 -10 450 254" : "-40 -10 400 254"} role="img" aria-labelledby={titleId} data-testid="flavour-radar">
      <title id={titleId}>Flavor profile. {axes.map(({ id, label, value }) => {
        const def = defs.find((d) => d.id === id);
        const name = id === ROASTER_NOTE_SCALE.id ? ROASTER_NOTE_SCALE.label : def?.named ? def.label : label;
        return `${name}: ${value == null ? "not rated" : `${displayScore(value)} of 5`}`;
      }).join(". ")}.</title>
      <g aria-hidden="true">
        {STOPS.map((stop) => (
          <polygon className="radar-grid" key={stop} points={axes.map((axis) => xy(point(axis, stop))).join(" ")} />
        ))}
        {axes.map((axis) => <line className="radar-grid" key={axis.id} x1={CX} y1={CY} x2={CX + axis.dx * RADIUS} y2={CY + axis.dy * RADIUS} />)}
        <polygon className="radar-profile" points={axes.map((axis) => xy(axis.mark)).join(" ")} />
        {axes.map(({ id, mark, label, labelX, labelY, anchor, value }) => (
          <g key={id}>
            {mark && <circle className="radar-point" cx={mark.x} cy={mark.y} r="3.8" />}
            <text x={labelX} y={labelY} textAnchor={anchor} dominantBaseline="middle" className={value == null ? "radar-label unrated" : "radar-label"}>
              {label}
              {value != null && <tspan className="radar-value" x={labelX} dy={14}>{displayScore(value)}/5</tspan>}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
}
