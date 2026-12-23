import { useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { WarningCircle } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";

export interface TrendPoint {
  label: string;
  value: number;
  display: string;
  disputed?: boolean;
  href?: string;
  note?: string;
  /** A projected (not reported) value: drawn hatched and labelled, never mistaken for a fact. */
  projected?: boolean;
}

const W = 520;
const H = 220;
const PAD = { top: 22, right: 12, bottom: 30, left: 46 };

function niceMax(v: number) {
  if (v <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  const n = v / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * mag;
}

/**
 * One series over periods. Bars for amounts (anchored at zero), a 2px line with markers for rates.
 * Thin marks, recessive grid, one direct label (the latest value), hover tooltips with the source,
 * and a table view. A single series needs no legend; the title names it.
 */
export function TrendChart({
  title,
  points,
  variant = "bar",
  unitLabel,
}: {
  title: string;
  points: TrendPoint[];
  variant?: "bar" | "line";
  unitLabel?: string;
}) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { max, ticks } = useMemo(() => {
    const raw = Math.max(...points.map((p) => p.value), 0);
    const top = niceMax(raw * 1.08);
    return { max: top, ticks: [0, top / 2, top] };
  }, [points]);
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const slot = iw / Math.max(points.length, 1);
  const bw = Math.min(34, slot * 0.46);
  const x = (i: number) => PAD.left + slot * i + slot / 2;
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const last = points.length - 1;
  const fmtTick = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `${+v.toFixed(2)}`);

  return (
    <figure className="min-w-0" aria-labelledby={`${id}-t`}>
      <figcaption className="flex items-baseline justify-between gap-3">
        <span id={`${id}-t`} className="text-sm text-paper-100">
          {title}
          {unitLabel && <span className="catalogue ml-2 text-[10px] text-paper-500">{unitLabel}</span>}
        </span>
        <button className="catalogue text-[10px] text-paper-500 hover:text-paper-100" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? "Chart" : "Table"}
        </button>
      </figcaption>

      {table ? (
        <table className="figures mt-3 w-full text-[12px]">
          <thead>
            <tr className="catalogue border-b border-ink-700 text-left text-[10px] text-paper-500">
              <th className="py-1.5 font-normal">Period</th>
              <th className="py-1.5 text-right font-normal">Value</th>
              <th className="py-1.5 text-right font-normal">Source</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.label} className="border-b border-ink-800">
                <td className="py-1.5 text-paper-300">
                  {p.label}
                  {p.projected && <span className="ml-1 text-paper-500">(projected)</span>}
                </td>
                <td className="py-1.5 text-right text-paper-100">
                  {p.display}
                  {p.disputed && <span className="ml-1 text-signal-400">(disputed)</span>}
                </td>
                <td className="py-1.5 text-right">
                  {p.href ? (
                    <Link to={p.href} className="text-lamp-300 underline-offset-4 hover:underline">
                      {p.note ?? "open"}
                    </Link>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative mt-2">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${title}: ${points.map((p) => `${p.label} ${p.display}`).join(", ")}`}>
            <defs>
              <pattern id={`${id}-hatch`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="5" height="5" fill="#F2A541" fillOpacity="0.14" />
                <line x1="0" y1="0" x2="0" y2="5" stroke="#F2A541" strokeWidth="1.6" />
              </pattern>
            </defs>
            {points.some((p) => p.projected) && (() => {
              const first = points.findIndex((p) => p.projected);
              const x0 = x(first) - slot / 2;
              return (
                <g aria-hidden>
                  <line x1={x0} x2={x0} y1={PAD.top - 6} y2={y(0)} stroke="rgb(239 232 218 / 0.25)" strokeDasharray="3 3" />
                  <text x={x0 + 6} y={PAD.top - 8} className="fill-paper-500 font-mono text-[10px]">
                    PROJECTED
                  </text>
                </g>
              );
            })()}
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="rgb(239 232 218 / 0.08)" strokeWidth={1} />
                <text x={PAD.left - 8} y={y(t) + 3.5} textAnchor="end" className="fill-paper-500 font-mono text-[10px]">
                  {fmtTick(t)}
                </text>
              </g>
            ))}
            <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} stroke="rgb(239 232 218 / 0.3)" strokeWidth={1} />
            {variant === "line" && points.length > 1 && (
              <polyline
                fill="none"
                stroke="#F2A541"
                strokeWidth={2}
                strokeLinejoin="round"
                points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")}
              />
            )}
            {points.map((p, i) => {
              const on = hover === i;
              return (
                <g key={p.label}>
                  {variant === "bar" ? (
                    <path
                      d={`M${x(i) - bw / 2},${y(0)} V${y(p.value) + 4} Q${x(i) - bw / 2},${y(p.value)} ${x(i) - bw / 2 + 4},${y(p.value)} H${x(i) + bw / 2 - 4} Q${x(i) + bw / 2},${y(p.value)} ${x(i) + bw / 2},${y(p.value) + 4} V${y(0)} Z`}
                      fill={p.projected ? `url(#${id}-hatch)` : "#F2A541"}
                      stroke={p.projected ? "#F2A541" : "none"}
                      strokeWidth={p.projected ? 1 : 0}
                      fillOpacity={p.projected ? 1 : on || hover === null ? (i === last || points[i + 1]?.projected ? 1 : 0.55) : 0.3}
                    />
                  ) : (
                    <circle cx={x(i)} cy={y(p.value)} r={on ? 5.5 : 4} fill="#F2A541" stroke="#12100E" strokeWidth={2} />
                  )}
                  {p.disputed && (
                    <circle cx={x(i)} cy={y(p.value) - 10} r={3.5} fill="#D9452B" stroke="#12100E" strokeWidth={1.5}>
                      <title>Sources disagree for this period</title>
                    </circle>
                  )}
                  {i === last && (
                    <text x={x(i)} y={y(p.value) - (p.disputed ? 18 : 7)} textAnchor="middle" className="fill-paper-100 font-mono text-[11px]">
                      {p.display}
                    </text>
                  )}
                  <text x={x(i)} y={H - 10} textAnchor="middle" className="fill-paper-500 font-mono text-[10px]">
                    {p.label.replace(/^FY20(\d\d)-(\d\d)$/, "FY$2")}
                  </text>
                  {/* Hit target: the whole column, bigger than the mark. */}
                  <rect
                    x={x(i) - slot / 2}
                    y={PAD.top}
                    width={slot}
                    height={ih}
                    fill="transparent"
                    onPointerEnter={() => setHover(i)}
                    onPointerLeave={() => setHover(null)}
                  />
                </g>
              );
            })}
          </svg>
          {hover !== null && points[hover] && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full border border-ink-700 bg-ink-900 px-2.5 py-1.5 shadow-lg"
              style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(points[hover].value) / H) * 100}%` }}
              role="status"
            >
              <p className="catalogue text-[10px] text-paper-500">
                {points[hover].label}
                {points[hover].projected ? " · projected" : ""}
              </p>
              <p className="figures text-sm text-paper-100">{points[hover].display}</p>
              {points[hover].note && <p className="text-[11px] text-paper-500">{points[hover].note}</p>}
              {points[hover].disputed && (
                <p className="flex items-center gap-1 text-[11px] text-signal-400">
                  <WarningCircle size={12} /> sources disagree
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}

export function StatTile({ label, value, note, href, tone }: { label: string; value: string; note?: string; href?: string; tone?: "signal" }) {
  const body = (
    <>
      <p className="catalogue text-[10.5px] text-paper-500">{label}</p>
      <p className={cn("figures mt-2 text-3xl", tone === "signal" ? "text-signal-400" : "text-paper-100")}>{value}</p>
      {note && <p className="mt-1.5 text-[12px] leading-5 text-paper-500">{note}</p>}
    </>
  );
  return href ? (
    <Link to={href} data-cursor="open" className="block border-t border-ink-700 pt-4 transition-colors hover:border-lamp-400/70">
      {body}
    </Link>
  ) : (
    <div className="border-t border-ink-700 pt-4">{body}</div>
  );
}
