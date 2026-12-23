import { useState } from "react";
import { Link } from "react-router-dom";
import { Printer, Sparkle } from "@phosphor-icons/react";
import { useActiveWorkspace } from "@/features/library/queries";
import { useBrief, type BriefItem } from "@/features/phase5/api";
import { Button } from "@/components/ui/Button";
import { CatalogueLabel } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";

function refHref(r: BriefItem["refs"][number]) {
  const focus = r.element_id ? `&focus=${r.element_id}` : "";
  const box = r.bbox && r.bbox.length === 4 && r.bbox[2]! > 0 && r.value ? `&box=${r.bbox.map((v) => v.toFixed(1)).join(",")}` : "";
  return `/library/${r.document_id}?page=${r.page}${focus}${box}`;
}

/** One brief line with its sources as small page links (deduplicated). */
function Line({ item }: { item: BriefItem }) {
  const seen = new Set<string>();
  const refs = item.refs.filter((r) => {
    const k = `${r.document_id}:${r.page}:${r.side ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <li className="py-2">
      <span className="figures mr-2 text-[11px] text-ink-700">[{item.n}]</span>
      {item.text}{" "}
      <span className="inline-flex flex-wrap gap-y-1 align-baseline">
        {refs.slice(0, 4).map((r, i) => (
          <Link
            key={i}
            to={refHref(r)}
            className="figures ml-1 inline-block border border-ink-700/40 px-1 text-[10px] leading-4 text-ink-700 hover:border-lamp-500 hover:text-lamp-500 print:border-0"
            title={`${r.filename}, page ${r.page}`}
          >
            {r.side ? `${r.side} ` : ""}p.{r.page}
          </Link>
        ))}
      </span>
    </li>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8 break-inside-avoid">
      <h2 className="catalogue border-b border-ink-900/40 pb-1.5 text-[10.5px] text-ink-700">{title}</h2>
      {children}
    </section>
  );
}

export function BriefPage() {
  const { workspace } = useActiveWorkspace();
  const [withNarrative, setWithNarrative] = useState(false);
  const { data, isLoading, isFetching, error } = useBrief(workspace?.id, withNarrative);
  const byN = new Map((data?.items ?? []).map((it) => [it.n, it]));
  const pick = (ns: number[]) => ns.map((n) => byN.get(n)).filter((x): x is BriefItem => Boolean(x));
  const changeItems = (data?.changes ?? []).flatMap((c) => pick(c.items));
  const narrative = data?.narrative;

  return (
    <section className="mx-auto max-w-4xl">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-7 print:hidden">
        <div>
          <CatalogueLabel fig={8}>Executive brief · one page, every line sourced</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">The brief</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="quiet" size="sm" icon={<Sparkle size={16} />} loading={withNarrative && isFetching} onClick={() => setWithNarrative(true)}>
            Write summary
          </Button>
          <Button variant="quiet" size="sm" icon={<Printer size={16} />} onClick={() => window.print()}>
            Print / PDF
          </Button>
        </div>
      </header>

      {isLoading ? (
        <Skeleton className="h-[70vh]" />
      ) : error || !data ? (
        <p role="alert" className="border-l-2 border-signal-500 py-3 pl-4 text-signal-400">The brief couldn't be assembled.</p>
      ) : (
        <article
          className="brief-sheet bg-paper-100 px-6 py-8 text-[15px] leading-relaxed text-ink-900 shadow-[0_40px_80px_-30px_rgb(0_0_0/0.9)] sm:px-12 sm:py-12"
          style={{ backgroundImage: "var(--grain)", backgroundBlendMode: "multiply" }}
        >
          <p className="catalogue text-[10px] text-ink-700">
            DocuMind · {data.workspace} · {new Date(data.generated_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
          </p>
          <h2 className="mt-3 font-display text-3xl leading-tight sm:text-4xl" style={{ fontVariationSettings: '"opsz" 72' }}>
            Executive brief
          </h2>
          <p className="mt-2 text-[13px] text-ink-700">
            {Number(data.corpus.documents)} documents · {Number(data.corpus.pages)} pages read ·{" "}
            {Object.entries(data.corpus.by_type as Record<string, number>)
              .map(([k, v]) => `${v} ${k}`)
              .join(", ")}
          </p>

          {narrative && narrative.status !== "not_requested" && (
            <div className="mt-6 border-l-2 border-lamp-500 pl-4">
              {narrative.status === "complete" && narrative.text ? (
                <p className="font-display text-lg leading-relaxed" style={{ fontWeight: 380 }}>
                  {narrative.text}
                </p>
              ) : (
                <p className="text-[13px] italic text-ink-700">{narrative.message}</p>
              )}
            </div>
          )}

          {data.sections.papers && data.sections.papers.length > 0 && (
            <Section title="Question papers">
              <ul>{pick(data.sections.papers).map((it) => <Line key={it.n} item={it} />)}</ul>
            </Section>
          )}

          {data.sections.figures && data.sections.figures.length > 0 && (
            <Section title="Key figures">
              <ul>{pick(data.sections.figures).map((it) => <Line key={it.n} item={it} />)}</ul>
            </Section>
          )}

          <Section title="Needs attention">
            {data.sections.attention && data.sections.attention.length > 0 ? (
              <ul className="[&_li]:border-l-2 [&_li]:border-signal-500 [&_li]:pl-3">{pick(data.sections.attention).map((it) => <Line key={it.n} item={it} />)}</ul>
            ) : (
              <p className="py-2 text-ink-700">No contradictions or arithmetic errors found.</p>
            )}
            <p className="figures mt-2 text-[11px] text-ink-700">
              Verification: {data.verification.contradictions} contradictions · {data.verification.corroborations} corroborations ·{" "}
              {(data.verification.totals_checked ?? 0) - (data.verification.totals_failed ?? 0)}/{data.verification.totals_checked ?? 0} totals add up
            </p>
          </Section>

          {changeItems.length > 0 && (
            <Section title="Contract changes">
              {data.changes.map((c) => (
                <p key={c.a.document_id + c.b.document_id} className="figures mt-2 text-[11px] text-ink-700">
                  {c.a.filename} → {c.b.filename}: {c.counts.modified ?? 0} changed, {c.counts.removed ?? 0} removed, {c.counts.added ?? 0} added
                </p>
              ))}
              <ul>{changeItems.map((it) => <Line key={it.n} item={it} />)}</ul>
            </Section>
          )}

          {data.caveats.length > 0 && (
            <Section title="Could not be read">
              <ul>
                {data.caveats.map((c, i) => (
                  <li key={i} className="py-1.5 text-[13px] text-ink-700">
                    <Link to={`/library/${c.document_id}`} className="underline underline-offset-2">
                      {c.filename}
                    </Link>
                    : {c.text}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <p className="mt-10 border-t border-ink-900/30 pt-3 text-[11px] text-ink-700">
            Figures, gaps and growth rates were extracted and computed by code from the source pages linked beside each line;
            {narrative?.status === "complete" ? " the opening paragraph is assembled from these items, citing each one." : " nothing in it is generated."}
          </p>
        </article>
      )}
    </section>
  );
}
