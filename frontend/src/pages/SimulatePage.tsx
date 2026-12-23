import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "@/lib/api/client";
import { useActiveWorkspace, useDocuments } from "@/features/library/queries";
import { factHref } from "@/features/insights/api";
import { useWhatIf, type WhatIf } from "@/features/phase5/api";
import { StatTile, TrendChart } from "@/components/charts/TrendChart";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";

function Slider({
  id,
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label htmlFor={id} className="block">
      <span className="flex items-baseline justify-between">
        <span className="catalogue text-[10.5px] text-paper-500">{label}</span>
        <span className="figures text-lg text-lamp-300">{format(value)}</span>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="lamp-range mt-3 w-full disabled:opacity-40"
        aria-valuetext={format(value)}
        data-cursor="drag"
      />
    </label>
  );
}

const pct = (v: number) => `${v > 0 ? "+" : ""}${v}%`;

export function SimulatePage() {
  const { workspace } = useActiveWorkspace();
  const docs = useDocuments(workspace?.id).data ?? [];
  const counts = docs.reduce<Record<string, number>>((acc, d) => {
    const k = d.doc_type_guess ?? "other document";
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
  const kinds = Object.entries(counts)
    .map(([k, n]) => `${n} ${k}${n > 1 ? "s" : ""}`)
    .join(", ");
  const papers = Boolean(counts["question paper"]);
  const whatIf = useWhatIf(workspace?.id);
  const [growth, setGrowth] = useState(12);
  const [years, setYears] = useState(3);
  const [ownMargin, setOwnMargin] = useState(false);
  const [margin, setMargin] = useState(11);
  const [result, setResult] = useState<WhatIf | null>(null);

  // Recompute shortly after the sliders settle (the server does the arithmetic).
  useEffect(() => {
    if (!workspace?.id) return;
    const t = window.setTimeout(() => {
      whatIf.mutate(
        { growth: (growth / 100).toFixed(4), years, margin: ownMargin ? (margin / 100).toFixed(4) : null },
        { onSuccess: setResult },
      );
    }, 220);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace?.id, growth, years, ownMargin, margin]);

  const noData = whatIf.error instanceof ApiError && whatIf.error.code === "no_revenue_series";
  const last = result?.projection.at(-1);

  return (
    <section className="mx-auto max-w-6xl">
      <header className="pb-7">
        <CatalogueLabel fig={7}>Simulate · change one assumption</CatalogueLabel>
        <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">What if…</h1>
        <p className="mt-4 max-w-xl text-paper-300">
          Start from the last audited revenue and move the assumptions. Every projected figure shows the formula that made
          it, and projections are drawn hatched so they're never mistaken for reported numbers.
        </p>
      </header>
      <Rule strong />

      {noData ? (
        <p className="mt-10 font-display text-2xl italic text-paper-300">
          {kinds ? <>Simulate projects revenue from a financial report; your archive has {kinds}. </> : <>There's no revenue reported across periods yet. </>}
          {papers ? (
            <>For question papers, <Link to="/assess" className="underline underline-offset-4">Assess</Link> builds new papers to your marks and time.</>
          ) : (
            <><Link to="/library" className="underline underline-offset-4">Bring a report</Link> with a revenue table.</>
          )}
        </p>
      ) : (
        <div className="mt-8 grid gap-10 lg:grid-cols-12">
          <div className="space-y-7 lg:col-span-4">
            <Slider id="growth" label="Revenue growth per year" value={growth} min={-10} max={30} step={1} format={pct} onChange={setGrowth} />
            <Slider id="years" label="Years ahead" value={years} min={1} max={5} step={1} format={(v) => `${v}`} onChange={setYears} />
            <div>
              <label className="flex items-center gap-2 text-sm text-paper-300">
                <input type="checkbox" checked={ownMargin} onChange={(e) => setOwnMargin(e.target.checked)} className="accent-lamp-400" />
                Set my own net margin
              </label>
              <div className="mt-4">
                <Slider id="margin" label="Net margin" value={margin} min={0} max={30} step={0.5} format={(v) => `${v}%`} onChange={setMargin} disabled={!ownMargin} />
              </div>
              {!ownMargin && result?.assumptions.margin && (
                <p className="mt-2 text-[12px] text-paper-500">Using the {result.assumptions.margin_source}: {result.assumptions.margin}.</p>
              )}
            </div>
            {result && (
              <div className="border-t border-ink-700 pt-4 text-[12px] leading-5 text-paper-500">
                Base: <span className="text-paper-100">{result.base.display}</span> revenue, {result.base.period}, from{" "}
                {result.base.sources.slice(0, 2).map((s, i) => (
                  <Link key={i} to={factHref(s)} className="text-lamp-300 underline-offset-4 hover:underline">
                    {i ? ", " : ""}
                    {s.filename} p. {s.page}
                  </Link>
                ))}
                .
              </div>
            )}
          </div>

          <div className="min-w-0 lg:col-span-8" aria-live="polite">
            {!result ? (
              <Skeleton className="h-72" />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-x-8 gap-y-6">
                  <StatTile label={`Revenue · ${last?.period ?? ""}`} value={last?.revenue_display ?? "—"} note={last?.revenue_formula} />
                  <StatTile label={`Profit · ${last?.period ?? ""}`} value={last?.profit_display ?? "—"} note={last?.profit_formula ?? "no margin available"} />
                </div>
                <div className="mt-8">
                  <TrendChart
                    title="Revenue: reported, then projected"
                    unitLabel="₹ crore"
                    points={[
                      ...result.history.map((h) => ({ label: h.period, value: Number(h.value), display: h.display })),
                      ...result.projection.map((p) => ({
                        label: p.period,
                        value: Number(p.revenue),
                        display: p.revenue_display,
                        projected: true,
                        note: p.revenue_formula,
                      })),
                    ]}
                  />
                </div>
                <div className="mt-6 overflow-x-auto">
                  <table className="figures w-full min-w-[28rem] text-sm">
                    <thead>
                      <tr className="catalogue border-b border-ink-700 text-left text-[10px] text-paper-500">
                        <th className="py-2 font-normal">Year</th>
                        <th className="py-2 text-right font-normal">Revenue</th>
                        <th className="py-2 text-right font-normal">Profit</th>
                        <th className="py-2 pl-4 text-left font-normal">How</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.projection.map((p) => (
                        <tr key={p.period} className="border-b border-ink-800">
                          <td className="py-2 text-paper-300">{p.period}</td>
                          <td className="py-2 text-right text-paper-100">{p.revenue_display}</td>
                          <td className="py-2 text-right text-paper-100">{p.profit_display ?? "—"}</td>
                          <td className="py-2 pl-4 text-[11px] text-paper-500">{p.revenue_formula}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
