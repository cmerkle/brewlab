import { useId } from "react";

const AXES = [
  { id: "acidity", label: "Acidity", dx: 0, dy: -1, anchor: "middle", labelX: 160, labelY: 11 },
  { id: "body", label: "Body", dx: 1, dy: 0, anchor: "start", labelX: 252, labelY: 115 },
  { id: "sweetness", label: "Sweetness", dx: 0, dy: 1, anchor: "middle", labelX: 160, labelY: 213 },
  { id: "clarity", label: "Clarity", dx: -1, dy: 0, anchor: "end", labelX: 68, labelY: 115 },
] as const;

const CX = 160, CY = 116, RADIUS = 82;
const STOPS = [1, 2, 3, 4, 5];
const point = ({ dx, dy }: typeof AXES[number], value: number) => ({
  x: CX + dx * RADIUS * value / 5,
  y: CY + dy * RADIUS * value / 5,
});
const xy = ({ x, y }: { x: number; y: number }) => `${x},${y}`;

export function FlavourRadar({ scores }: { scores?: Record<string, number> }) {
  const titleId = useId();
  const axes = AXES.map((axis) => {
    const score = scores?.[axis.id];
    const value = score != null && score >= 1 && score <= 5 ? score : null;
    return { ...axis, value, mark: value == null ? null : point(axis, value) };
  });
  const marks = axes.flatMap((axis) => axis.mark ? [axis.mark] : []);
  if (marks.length < 2) return null;
  const complete = marks.length === axes.length;

  return (
    <svg className="flavour-radar" viewBox="0 0 320 234" role="img" aria-labelledby={titleId} data-testid="flavour-radar">
      <title id={titleId}>Flavour profile. {axes.map(({ label, value }) => `${label}: ${value == null ? "not rated" : `${value} of 5`}`).join(". ")}.</title>
      <g aria-hidden="true">
        {STOPS.map((stop) => (
          <polygon className="radar-grid" key={stop} points={AXES.map((axis) => xy(point(axis, stop))).join(" ")} />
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
              {value != null && <tspan className="radar-value" x={labelX} dy={14}>{value}/5</tspan>}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
}
