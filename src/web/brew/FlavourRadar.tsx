import { useId } from "react";
import { ROASTER_NOTE_SCALE } from "../../shared/roaster-notes";

const AXES = [
  { id: "acidity", label: "Acidity", anchor: "middle", labelX: 160, labelY: 17 },
  { id: "body", label: "Body", anchor: "start", labelX: 230, labelY: 69 },
  { id: "sweetness", label: "Sweetness", anchor: "start", labelX: 241, labelY: 133 },
  { id: ROASTER_NOTE_SCALE.id, label: "Roaster notes", anchor: "start", labelX: 199, labelY: 206 },
  { id: "extraction", label: "Extraction balance", anchor: "end", labelX: 136, labelY: 206 },
  { id: "strength", label: "Strength", anchor: "end", labelX: 76, labelY: 133 },
  { id: "clarity", label: "Clarity", anchor: "end", labelX: 90, labelY: 69 },
] as const;
const directions = AXES.map((axis, index) => {
  const angle = 2 * Math.PI * index / AXES.length;
  return { ...axis, dx: Math.sin(angle), dy: -Math.cos(angle) };
});

const CX = 160, CY = 123, RADIUS = 74;
const STOPS = [1, 2, 3, 4, 5];
const point = ({ dx, dy }: typeof directions[number], value: number) => ({
  x: CX + dx * RADIUS * value / 5,
  y: CY + dy * RADIUS * value / 5,
});
const xy = ({ x, y }: { x: number; y: number }) => `${x},${y}`;
const displayScore = (value: number) => Number(value.toFixed(1));

export function FlavourRadar({ scores, roasterNoteScore }: { scores?: Record<string, number>; roasterNoteScore?: number | null }) {
  const titleId = useId();
  const axes = directions.map((axis) => {
    const score = axis.id === ROASTER_NOTE_SCALE.id ? roasterNoteScore : scores?.[axis.id];
    const validScore = score != null && score >= 1 && score <= 5 ? score : null;
    // Extraction's middle stop is balanced. Both directions away from it reduce balance equally.
    const value = axis.id === "extraction" && validScore != null ? 5 - 2 * Math.abs(validScore - 3) : validScore;
    return { ...axis, value, mark: value == null ? null : point(axis, value) };
  });
  const marks = axes.flatMap((axis) => axis.mark ? [axis.mark] : []);
  if (marks.length < 2) return null;
  const complete = marks.length === axes.length;

  return (
    <svg className="flavour-radar" viewBox="-10 0 340 234" role="img" aria-labelledby={titleId} data-testid="flavour-radar">
      <title id={titleId}>Flavour profile. {axes.map(({ id, label, value }) => {
        const name = id === ROASTER_NOTE_SCALE.id ? ROASTER_NOTE_SCALE.label : label;
        return `${name}: ${value == null ? "not rated" : `${displayScore(value)} of 5`}`;
      }).join(". ")}.</title>
      <g aria-hidden="true">
        {STOPS.map((stop) => (
          <polygon className="radar-grid" key={stop} points={directions.map((axis) => xy(point(axis, stop))).join(" ")} />
        ))}
        {axes.map((axis) => {
          const end = point(axis, 5);
          return <line className="radar-grid" key={axis.id} x1={CX} y1={CY} x2={end.x} y2={end.y} />;
        })}
        {complete ? <polygon className="radar-profile" points={marks.map(xy).join(" ")} />
          : axes.map(({ id, mark }, i) => {
            const next = axes[(i + 1) % axes.length].mark;
            return mark && next ? <line className="radar-segment" key={id} x1={mark.x} y1={mark.y} x2={next.x} y2={next.y} /> : null;
          })}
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
