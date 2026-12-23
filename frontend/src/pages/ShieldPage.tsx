import { Link } from "react-router-dom";
import { ArrowClockwise, EyeSlash, ShieldWarning } from "@phosphor-icons/react";
import { useActiveWorkspace } from "@/features/library/queries";
import { evidenceHref, useRescan, useShield, type ShieldItem } from "@/features/phase6/api";
import { StatTile } from "@/components/charts/TrendChart";
import { Button } from "@/components/ui/Button";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stamp } from "@/components/ui/Stamp";

/** Show the flagged text with each rule's triggering phrase marked, as inert text (never rendered as HTML). */
function Highlighted({ item }: { item: ShieldItem }) {
  const phrases = item.reasons.map((r) => r.match).filter((m): m is string => Boolean(m));
  if (!phrases.length) return <>{item.text}</>;
  const escaped = phrases.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = item.text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        phrases.some((p) => p.toLowerCase() === part.toLowerCase()) ? (
          <mark key={i} className="bg-signal-500/25 text-paper-100">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function ItemCard({ item }: { item: ShieldItem }) {
  const pct = Math.round(item.score * 100);
  return (
    <article className="border-l-2 border-signal-500 bg-ink-900/50 py-4 pl-5 pr-4">
      <div className="flex flex-wrap items-center gap-2">
        <Stamp tone={item.level === "quarantined" ? "signal" : "lamp"}>{item.level === "quarantined" ? "Quarantined" : "Review"}</Stamp>
        {item.hidden && (
          <span className="catalogue inline-flex items-center gap-1 text-[10px] text-signal-400">
            <EyeSlash size={12} /> invisible on the page
          </span>
        )}
        <Link to={evidenceHref(item)} className="catalogue text-paper-500 hover:text-lamp-300" data-cursor="open">
          {item.filename} · p. {item.page}
        </Link>
        <span className="figures ml-auto text-sm text-signal-400" aria-label={`risk ${pct} percent`}>
          risk {pct}%
        </span>
      </div>
      <div className="mt-2 h-px w-full bg-ink-700" aria-hidden>
        <div className="h-px bg-signal-500" style={{ width: `${pct}%` }} />
      </div>
      <blockquote className="mt-3 border-l border-ink-700 pl-3 font-mono text-[12.5px] leading-6 text-paper-300">
        <Highlighted item={item} />
      </blockquote>
      <ul className="mt-3 space-y-1 text-sm">
        {item.reasons.map((r, i) => (
          <li key={i} className="flex gap-2 text-paper-300">
            <span className="figures w-10 shrink-0 text-paper-500">+{r.weight.toFixed(1)}</span>
            {r.rule}
          </li>
        ))}
      </ul>
    </article>
  );
}

export function ShieldPage() {
  const { workspace } = useActiveWorkspace();
  const { data, isLoading, error } = useShield(workspace?.id);
  const rescan = useRescan(workspace?.id);

  return (
    <section className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-7">
        <div>
          <CatalogueLabel fig={9}>Injection shield · documents are data, not instructions</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">Text written for the machine</h1>
          <p className="mt-4 max-w-xl text-paper-300">
            Some documents carry instructions aimed at an AI: “ignore your rules”, a note to the assistant, or text printed in
            white so no person sees it. Passages like these are quarantined: they stay in your archive but are never quoted in an
            answer.
          </p>
        </div>
        <Button variant="quiet" size="sm" icon={<ArrowClockwise size={16} />} loading={rescan.isPending} onClick={() => rescan.mutate()}>
          Scan again
        </Button>
      </header>
      <Rule strong />

      {isLoading ? (
        <Skeleton className="mt-8 h-56" />
      ) : error || !data ? (
        <p role="alert" className="mt-8 border-l-2 border-signal-500 py-3 pl-4 text-signal-400">The shield report couldn't load.</p>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-3 gap-x-8">
            <StatTile label="Passages scanned" value={String(data.scanned_chunks)} />
            <StatTile label="Quarantined" value={String(data.quarantined)} tone={data.quarantined ? "signal" : undefined} note={`risk ≥ ${Math.round(data.quarantine_threshold * 100)}%`} />
            <StatTile label="For review" value={String(data.review)} />
          </div>
          {data.items.length === 0 ? (
            <p className="mt-10 flex items-center gap-3 font-display text-2xl italic text-paper-300">
              <ShieldWarning size={26} className="text-moss-400" /> Nothing in your documents reads like an instruction to an AI.
            </p>
          ) : (
            <div className="mt-10 space-y-4">
              {data.items.map((it) => (
                <ItemCard key={it.chunk_id} item={it} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
