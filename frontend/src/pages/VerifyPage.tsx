import { Link } from "react-router-dom";
import { CheckCircle, Circle, WarningOctagon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { useActiveWorkspace } from "@/features/library/queries";
import { factHref, useVerify, type Finding, type VerifyReport } from "@/features/insights/api";
import { StatTile } from "@/components/charts/TrendChart";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stamp } from "@/components/ui/Stamp";

/** Cell states carry an icon and a word as well as a colour, so meaning never rests on colour alone. */
const STATE = {
  conflict: { label: "Conflict", Icon: WarningOctagon, cell: "bg-signal-500/80 text-paper-100", text: "text-signal-400" },
  agree: { label: "Agrees", Icon: CheckCircle, cell: "bg-moss-400/25 text-moss-400", text: "text-moss-400" },
  single: { label: "One source", Icon: Circle, cell: "border border-dashed border-ink-700 text-paper-500", text: "text-paper-500" },
} as const;
type State = keyof typeof STATE;

function shortName(name: string) {
  return name.replace(/\.(pdf|docx)$/i, "").replace(/_/g, " ");
}

function Heatmap({ report }: { report: VerifyReport }) {
  if (!report.metrics.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[30rem] border-separate border-spacing-[3px] text-sm">
        <caption className="sr-only">Each metric in each document: conflict, agrees with another source, or one source only</caption>
        <thead>
          <tr>
            <th className="catalogue w-1/3 pb-2 text-left text-[10px] font-normal text-paper-500">Metric</th>
            {report.documents.map((d) => (
              <th key={d.document_id} className="catalogue pb-2 text-left align-bottom text-[10px] font-normal text-paper-500">
                <Link to={`/library/${d.document_id}`} className="line-clamp-2 hover:text-paper-100" title={d.filename}>
                  {shortName(d.filename)}
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.metrics.map((m) => (
            <tr key={m.metric_key}>
              <th scope="row" className="py-0.5 pr-3 text-left font-normal text-paper-100">
                {m.metric_label}
              </th>
              {report.documents.map((d) => {
                const state = m.cells[d.document_id] as State | null | undefined;
                if (!state) return <td key={d.document_id} className="h-9 bg-ink-900/40" aria-label="not mentioned" />;
                const { label, Icon, cell } = STATE[state];
                return (
                  <td key={d.document_id} className={cn("h-9 px-2", cell)} title={`${m.metric_label}: ${label}`}>
                    <span className="flex items-center gap-1.5 text-[11px]">
                      <Icon size={14} weight={state === "conflict" ? "fill" : "regular"} aria-hidden />
                      <span className="hidden sm:inline">{label}</span>
                      <span className="sr-only sm:hidden">{label}</span>
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="catalogue mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[10px] text-paper-500" aria-label="Legend">
        {(Object.keys(STATE) as State[]).map((k) => {
          const { label, Icon, text } = STATE[k];
          return (
            <li key={k} className="flex items-center gap-1.5">
              <Icon size={12} className={text} aria-hidden /> {label}
            </li>
          );
        })}
        <li className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 bg-ink-900" /> Not mentioned
        </li>
      </ul>
    </div>
  );
}

const BOUND: Record<string, string> = { gt: "above", gte: "at least", lt: "below", lte: "at most", approx: "about" };

function FindingCard({ f }: { f: Finding }) {
  const claims = f.facts.filter((x) => x.side === "claim");
  const reported = f.facts.filter((x) => x.side !== "claim");
  return (
    <article className="border-l-2 border-signal-500 bg-ink-900/50 py-4 pl-5 pr-4">
      <div className="flex flex-wrap items-center gap-2">
        <Stamp tone="signal">{f.kind === "arithmetic" ? "Doesn't add up" : "Contradiction"}</Stamp>
        <span className="catalogue text-paper-500">
          {f.metric_label}
          {f.period ? ` · ${f.period}` : ""}
        </span>
        {f.computed.gap && <span className="figures ml-auto text-sm text-signal-400">Δ {f.computed.gap} · {f.computed.gap_percent}</span>}
      </div>
      <p className="mt-3 leading-relaxed text-paper-100">{f.summary}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {[
          { title: f.kind === "arithmetic" ? "On the page" : "Claimed", items: f.kind === "arithmetic" ? f.facts : claims },
          ...(f.kind === "arithmetic" ? [] : [{ title: "Reported", items: reported }]),
        ].map((col) => (
          <div key={col.title}>
            <p className="catalogue text-[10px] text-paper-500">{col.title}</p>
            <ul className="mt-1.5 space-y-1.5">
              {col.items.map((x, i) => (
                <li key={`${x.document_id}-${x.page}-${i}`}>
                  <Link to={factHref(x)} data-cursor="open" className="group flex items-baseline gap-2 text-sm">
                    <span className="figures shrink-0 text-paper-100 group-hover:text-lamp-300">
                      {x.comparator && BOUND[x.comparator] ? `${BOUND[x.comparator]} ` : ""}
                      {x.value}
                    </span>
                    <span className="figures shrink-0 text-paper-300">p. {x.page}</span>
                    <span className="truncate text-paper-500 group-hover:text-paper-300">{shortName(x.filename)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {f.kind === "arithmetic" && (
        <p className="figures mt-3 text-sm text-paper-300">
          Recomputed: {f.computed.recomputed}{" "}
          {f.computed.formula ? `(${f.computed.formula})` : `from ${f.computed.rows} rows`} · printed {f.computed.printed}
        </p>
      )}
    </article>
  );
}

export function VerifyPage() {
  const { workspace } = useActiveWorkspace();
  const { data, isLoading, error } = useVerify(workspace?.id);
  const contradictions = data?.findings.filter((f) => f.kind === "contradiction").length ?? 0;
  const arithmetic = data?.findings.filter((f) => f.kind === "arithmetic").length ?? 0;

  return (
    <section className="mx-auto max-w-6xl">
      <header className="grid gap-6 pb-7 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-8">
          <CatalogueLabel fig={4}>Verify · where the documents disagree</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">Contradictions, caught</h1>
          <p className="mt-4 max-w-xl text-paper-300">
            Every figure is compared with every other statement of the same metric and year, respecting what each one
            claims (“crossed ₹550 crore” means more than 550). Table totals are added up again. All of it is plain
            arithmetic, done in code.
          </p>
        </div>
      </header>
      <Rule strong />

      {isLoading ? (
        <Skeleton className="mt-8 h-64" />
      ) : error || !data ? (
        <p role="alert" className="mt-8 border-l-2 border-signal-500 py-4 pl-4 text-signal-400">
          Verification couldn't run.
        </p>
      ) : (
        <>
          <div className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-3">
            <StatTile label="Contradictions" value={String(contradictions)} tone={contradictions ? "signal" : undefined} note="figures that can't both be true" />
            <StatTile label="Corroborations" value={String(data.agreements)} note="independent statements that agree" />
            <StatTile
              label="Arithmetic re-checked"
              value={`${data.arithmetic_checked - arithmetic} / ${data.arithmetic_checked}`}
              tone={arithmetic ? "signal" : undefined}
              note={arithmetic ? `${arithmetic} printed figure(s) don't match their own arithmetic` : "totals, P&L lines and stated growth all check out"}
            />
          </div>

          {data.findings.length > 0 && (
            <div className="mt-12 space-y-4" aria-label="Findings">
              {data.findings.map((f, i) => (
                <FindingCard key={i} f={f} />
              ))}
            </div>
          )}
          {data.findings.length === 0 && data.metrics.length > 0 && (
            <p className="mt-10 font-display text-2xl italic text-paper-300">Nothing disagrees. Every figure checked holds up.</p>
          )}
          {data.metrics.length === 0 ? (
            data.arithmetic_checked > 0 ? (
              data.findings.length === 0 && (
                <p className="mt-10 font-display text-2xl italic text-paper-300">
                  Every question paper's marks add up: {data.arithmetic_checked} check{data.arithmetic_checked === 1 ? "" : "s"} passed
                  (maximum marks against the questions, and each section's stated marks).
                </p>
              )
            ) : (
              <p className="mt-10 font-display text-2xl italic text-paper-300">
                No figures to check yet. <Link to="/library" className="underline underline-offset-4">Bring documents</Link> that report numbers,
                or question papers that state their marks.
              </p>
            )
          ) : (
            <div className="mt-14">
              <p className="catalogue mb-3 text-paper-500">Heatmap · metric × document</p>
              <Heatmap report={data} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
