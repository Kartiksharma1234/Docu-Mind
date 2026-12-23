import { Link } from "react-router-dom";
import { useActiveWorkspace } from "@/features/library/queries";
import { factHref, useAnalytics, type Series } from "@/features/insights/api";
import { StatTile, TrendChart } from "@/components/charts/TrendChart";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";

type PaperStats = {
  document_id: string;
  filename: string;
  title: string;
  minutes: number | null;
  max_marks: number | null;
  questions: number;
  marks: number;
  attempt_marks: number;
  by_section: Record<string, number>;
  by_bloom: Record<string, number>;
  by_topic: Record<string, number>;
};

function Bars({ title, data, total }: { title: string; data: Record<string, number>; total: number }) {
  const rows = Object.entries(data);
  if (!rows.length) return null;
  return (
    <div>
      <p className="catalogue mb-2 text-[10px] text-paper-500">{title}</p>
      <ul className="space-y-1.5">
        {rows.map(([label, v]) => (
          <li key={label} className="grid grid-cols-[7.5rem_1fr_2.5rem] items-center gap-3 text-sm">
            <span className="truncate capitalize text-paper-300">{label}</span>
            <span className="h-2 bg-ink-800">
              <span className="block h-2 bg-lamp-400/80" style={{ width: `${total ? Math.round((v / total) * 100) : 0}%` }} />
            </span>
            <span className="figures text-right text-paper-100">{v}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A question paper broken down by section, Bloom level and topic (marks), read from the paper itself. */
function PaperCard({ p }: { p: PaperStats }) {
  const choice = p.attempt_marks !== p.marks;
  return (
    <article className="border border-ink-700 bg-ink-900/50 p-5">
      <p className="catalogue text-[10px] text-paper-500">{p.filename}</p>
      <h2 className="mt-2 font-display text-2xl text-paper-100">{p.title}</h2>
      <div className="mt-5 grid grid-cols-3 gap-4">
        <StatTile label="Questions" value={String(p.questions)} />
        <StatTile
          label="Marks"
          value={String(p.attempt_marks)}
          note={choice ? `${p.marks} printed; internal choice counts once` : p.max_marks ? `maximum ${p.max_marks}` : undefined}
        />
        <StatTile label="Time" value={p.minutes ? (p.minutes % 60 ? `${p.minutes} min` : `${p.minutes / 60} h`) : "—"} />
      </div>
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <Bars title="Marks by section" data={p.by_section} total={p.marks} />
        <Bars title="Marks by Bloom level" data={p.by_bloom} total={p.marks} />
        {Object.keys(p.by_topic).length > 1 && <Bars title="Marks by topic" data={p.by_topic} total={p.marks} />}
      </div>
    </article>
  );
}

function unitLabel(s: Series) {
  if (s.kind === "percent") return "%";
  if (s.kind === "ratio") return "ratio";
  return [s.currency === "INR" ? "₹" : "", s.unit].filter(Boolean).join(" ");
}

function sourceNote(p: Series["points"][number]) {
  const first = p.sources[0];
  if (!first) return undefined;
  const more = p.sources.length > 1 ? ` + ${p.sources.length - 1} more` : "";
  return `${first.filename} p. ${first.page}${more}`;
}

export function AnalysePage() {
  const { workspace } = useActiveWorkspace();
  const { data, isLoading, error } = useAnalytics(workspace?.id);

  const multi = (data?.series ?? []).filter((s) => s.points.length >= 3);
  const pairs = (data?.series ?? []).filter((s) => s.points.length === 2);
  const revenue = data?.series.find((s) => s.metric_key === "revenue");
  const latestRevenue = revenue?.points.at(-1);
  const latestMargin = data?.net_margin.at(-1);

  return (
    <section className="mx-auto max-w-6xl">
      <header className="grid gap-6 pb-7 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-8">
          <CatalogueLabel fig={5}>Analyse · computed, never guessed</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">Numbers off the page</h1>
          <p className="mt-4 max-w-xl text-paper-300">
            Every figure below was read from a table or sentence in your documents, and every growth rate and margin is
            calculated from them in code. Hover a bar for its source; open the table view for links to each page.
          </p>
        </div>
        <p className="figures text-sm text-paper-500 lg:col-span-4 lg:text-right">{data ? `${data.fact_count} figures extracted` : ""}</p>
      </header>
      <Rule strong />

      {isLoading ? (
        <div className="mt-8 grid gap-6 sm:grid-cols-2">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      ) : error ? (
        <p role="alert" className="mt-8 border-l-2 border-signal-500 py-4 pl-4 text-signal-400">
          The analysis couldn't be computed.
        </p>
      ) : !data?.series.length ? (
        ((data?.papers ?? []) as PaperStats[]).length ? (
          <div className="mt-8 space-y-6" aria-label="Question papers">
            {((data?.papers ?? []) as PaperStats[]).map((p) => (
              <PaperCard key={p.document_id} p={p} />
            ))}
          </div>
        ) : (
          <p className="mt-10 font-display text-2xl italic text-paper-300">
            No figures reported across two or more periods yet. <Link className="underline underline-offset-4" to="/library">Bring a report</Link> with a financial table, or a question paper.
          </p>
        )
      ) : (
        <>
          <div className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
            {latestRevenue && revenue && (
              <StatTile
                label={`Revenue · ${latestRevenue.period}`}
                value={latestRevenue.display}
                note={sourceNote(latestRevenue)}
                href={latestRevenue.sources[0] ? factHref(latestRevenue.sources[0]) : undefined}
              />
            )}
            {revenue?.cagr && (
              <StatTile
                label={`Revenue CAGR · ${revenue.cagr.from_}→${revenue.cagr.to}`}
                value={revenue.cagr.value}
                note={revenue.cagr.formula}
              />
            )}
            {latestMargin && (
              <StatTile
                label={`Net margin · ${latestMargin.period}`}
                value={latestMargin.value}
                note={`profit ÷ revenue = ${latestMargin.formula}`}
                href={latestMargin.inputs[1] ? factHref(latestMargin.inputs[1]) : undefined}
              />
            )}
            <StatTile label="Series" value={String(data.series.length)} note="metrics reported in two or more periods" />
          </div>

          {multi.length > 0 && (
            <div className="mt-12 grid gap-x-10 gap-y-12 md:grid-cols-2">
              {multi.map((s) => (
                <div key={`${s.metric_key}-${s.unit}`}>
                  <TrendChart
                    title={s.label}
                    unitLabel={unitLabel(s)}
                    variant={s.kind === "amount" || s.kind === "count" ? "bar" : "line"}
                    points={s.points.map((p) => ({
                      label: p.period,
                      value: Number(p.value),
                      display: p.display,
                      disputed: p.disputed,
                      href: p.sources[0] ? factHref(p.sources[0]) : undefined,
                      note: sourceNote(p),
                    }))}
                  />
                  {s.cagr && (
                    <p className="figures mt-2 text-[12px] text-paper-500">
                      CAGR {s.cagr.from_}→{s.cagr.to}: <span className="text-paper-100">{s.cagr.value}</span>
                      {s.yoy.length > 0 && (
                        <>
                          {" · "}latest YoY <span className="text-paper-100">{s.yoy.at(-1)!.value}</span>
                        </>
                      )}
                    </p>
                  )}
                </div>
              ))}
              {data.net_margin.length >= 3 && (
                <div>
                  <TrendChart
                    title="Net margin (computed)"
                    unitLabel="%"
                    variant="line"
                    points={data.net_margin.map((m) => ({
                      label: m.period,
                      value: Number(m.value.replace("%", "")),
                      display: m.value,
                      note: `${m.formula}`,
                      href: m.inputs[1] ? factHref(m.inputs[1]) : undefined,
                    }))}
                  />
                  <p className="mt-2 text-[12px] text-paper-500">Profit for the year ÷ revenue from operations, per period.</p>
                </div>
              )}
            </div>
          )}

          {pairs.length > 0 && (
            <div className="mt-14">
              <p className="catalogue text-paper-500">Year on year · {pairs.length} line items</p>
              <div className="mt-3 overflow-x-auto">
                <table className="figures w-full min-w-[34rem] text-sm">
                  <thead>
                    <tr className="catalogue border-b border-ink-700 text-left text-[10px] text-paper-500">
                      <th className="py-2 font-normal">Metric</th>
                      <th className="py-2 text-right font-normal">{pairs[0]!.points[0]!.period}</th>
                      <th className="py-2 text-right font-normal">{pairs[0]!.points[1]!.period}</th>
                      <th className="py-2 text-right font-normal">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pairs.map((s) => {
                      const [a, b] = s.points as [Series["points"][number], Series["points"][number]];
                      return (
                        <tr key={`${s.metric_key}-${s.unit}`} className="border-b border-ink-800">
                          <td className="py-2 font-sans text-paper-100">{s.label}</td>
                          <td className="py-2 text-right text-paper-300">
                            <Link to={a.sources[0] ? factHref(a.sources[0]) : "#"} className="hover:text-paper-100">{a.display}</Link>
                          </td>
                          <td className="py-2 text-right text-paper-100">
                            <Link to={b.sources[0] ? factHref(b.sources[0]) : "#"} className="hover:text-lamp-300">{b.display}</Link>
                          </td>
                          <td className="py-2 text-right text-paper-300">{s.yoy[0]?.value ?? "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
