import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { useActiveWorkspace } from "@/features/library/queries";
import { unitHref, useCompare, useComparePairs, type Change } from "@/features/phase5/api";
import { StatTile } from "@/components/charts/TrendChart";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stamp, type StampTone } from "@/components/ui/Stamp";

const KIND: Record<Change["kind"], { label: string; tone: StampTone }> = {
  modified: { label: "Changed", tone: "lamp" },
  removed: { label: "Removed", tone: "signal" },
  added: { label: "Added", tone: "moss" },
  renumbered: { label: "Renumbered", tone: "ledger" },
  moved: { label: "Moved", tone: "ledger" },
};

function label(c: Change) {
  const u = c.b ?? c.a;
  if (!u) return "";
  if (c.kind === "renumbered" && c.a && c.b) return `Clause ${c.a.number} → ${c.b.number}`;
  if (u.number) return `Clause ${u.number}`;
  if (u.text.includes(" | ")) return u.text.split(" | ")[0]!;
  return "Paragraph";
}

function Diff({ c }: { c: Change }) {
  if (c.kind === "removed") return <p className="text-paper-500 line-through decoration-signal-500/70">{c.a?.text}</p>;
  if (c.kind === "added") return <p className="text-paper-100 underline decoration-lamp-400 decoration-2 underline-offset-4">{c.b?.text}</p>;
  if (c.kind !== "modified") return <p className="text-paper-300">{c.b?.text}</p>;
  return (
    <p className="leading-7 text-paper-300">
      {c.diff.map((part, i) =>
        part.op === "equal" ? (
          <span key={i}>{part.text} </span>
        ) : part.op === "delete" ? (
          <del key={i} className="mr-1 text-paper-500 decoration-signal-500/80" aria-label={`removed: ${part.text}`}>
            {part.text}
          </del>
        ) : (
          <ins key={i} className="mr-1 bg-lamp-400/15 text-paper-100 no-underline" aria-label={`added: ${part.text}`}>
            {part.text}
          </ins>
        ),
      )}
    </p>
  );
}

function ChangeCard({ c, a, b }: { c: Change; a: string; b: string }) {
  const kind = KIND[c.kind];
  return (
    <article className="border-b border-ink-800 py-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Stamp tone={kind.tone}>{kind.label}</Stamp>
        <span className="catalogue text-paper-500">{label(c)}</span>
        {c.occurrences > 1 && <span className="catalogue text-paper-500">· on {c.occurrences} pages</span>}
        <span className="ml-auto flex gap-3 text-[12px]">
          {c.a && (
            <Link to={unitHref(a, c.a)} className="figures text-paper-500 hover:text-lamp-300" data-cursor="open">
              before p. {c.a.page}
            </Link>
          )}
          {c.b && (
            <Link to={unitHref(b, c.b)} className="figures text-paper-500 hover:text-lamp-300" data-cursor="open">
              after p. {c.b.page}
            </Link>
          )}
        </span>
      </div>
      <div className="mt-3 max-w-3xl">
        <Diff c={c} />
      </div>
      {c.numbers.length > 0 && (
        <p className="figures mt-2 flex flex-wrap gap-x-4 text-sm">
          {c.numbers.map((n, i) => (
            <span key={i} className="inline-flex items-center gap-1.5">
              <span className="text-paper-500">{n.from}</span>
              <ArrowRight size={12} className="text-lamp-400" aria-label="changed to" />
              <span className="text-paper-100">{n.to}</span>
            </span>
          ))}
        </p>
      )}
    </article>
  );
}

function Picker({ id, label: text, value, onChange, docs }: { id: string; label: string; value: string | null; onChange: (v: string) => void; docs: { document_id: string; filename: string }[] }) {
  return (
    <label htmlFor={id} className="block min-w-0 flex-1">
      <span className="catalogue text-[10px] text-paper-500">{text}</span>
      <select
        id={id}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 block w-full truncate rounded-none border-0 border-b border-ink-700 bg-transparent py-2 text-paper-100 focus:border-lamp-400 focus:outline-none"
      >
        <option value="" className="bg-ink-900">Choose a document…</option>
        {docs.map((d) => (
          <option key={d.document_id} value={d.document_id} className="bg-ink-900">
            {d.filename}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ComparePage() {
  const { workspace } = useActiveWorkspace();
  const ws = workspace?.id;
  const pairs = useComparePairs(ws);
  // The generated type widens the (before, after) tuple to an array; the API always sends pairs.
  type Doc = { document_id: string; filename: string };
  const suggested = (pairs.data?.suggested ?? []) as unknown as [Doc, Doc][];
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  // Start from the API's default: a version pair if the names suggest one, else the two latest uploads.
  const preset = (pairs.data?.default ?? null) as unknown as [Doc, Doc] | null;
  useEffect(() => {
    if (preset && a === null && b === null) {
      setA(preset[0].document_id);
      setB(preset[1].document_id);
    }
  }, [preset, a, b]);
  const result = useCompare(ws, a, b);
  const r = result.data;
  const visible = r?.changes ?? [];

  return (
    <section className="mx-auto max-w-6xl">
      <header className="pb-7">
        <CatalogueLabel fig={6}>Compare · line against line</CatalogueLabel>
        <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">What changed between drafts</h1>
        <p className="mt-4 max-w-xl text-paper-300">
          Clauses are matched by what they say, not by their numbers, so a renumbered clause isn't mistaken for a deleted
          one. Every change links to its place in both versions.
        </p>
      </header>
      <Rule strong />

      <div className="mt-8 flex flex-col gap-5 sm:flex-row sm:items-end">
        <Picker id="cmp-a" label="Before" value={a} onChange={setA} docs={pairs.data?.documents ?? []} />
        <ArrowRight size={18} className="mb-3 hidden shrink-0 text-paper-500 sm:block" aria-hidden />
        <Picker id="cmp-b" label="After" value={b} onChange={setB} docs={pairs.data?.documents ?? []} />
      </div>
      {suggested.length > 0 && (
        <p className="catalogue mt-3 text-[10px] text-paper-500">
          Versions found:{" "}
          {suggested.map(([x, y]) => (
            <button
              key={x.document_id + y.document_id}
              className={cn("mr-3 underline-offset-4 hover:text-paper-100 hover:underline", x.document_id === a && y.document_id === b && "text-lamp-300")}
              onClick={() => {
                setA(x.document_id);
                setB(y.document_id);
              }}
            >
              {x.filename} → {y.filename}
            </button>
          ))}
        </p>
      )}

      {a && b && a === b ? (
        <p className="mt-10 text-paper-300">Choose two different documents.</p>
      ) : result.isLoading ? (
        <Skeleton className="mt-10 h-64" />
      ) : result.error ? (
        <p role="alert" className="mt-10 border-l-2 border-signal-500 py-3 pl-4 text-signal-400">
          {result.error instanceof Error ? result.error.message : "The comparison couldn't run."}
        </p>
      ) : !r ? (
        <p className="mt-10 font-display text-2xl italic text-paper-300">
          {!pairs.data || pairs.data.documents.length >= 2
            ? "Pick a before and an after."
            : pairs.data.documents.length === 1
              ? "One document is in the archive. Upload a second to compare them; Verify, Analyse and the Brief already work on this one."
              : "Upload two documents to compare them."}
        </p>
      ) : (
        <>
          <div className="mt-10 grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-5">
            <StatTile label="Changed" value={String(r.counts.modified ?? 0)} />
            <StatTile label="Removed" value={String(r.counts.removed ?? 0)} tone={r.counts.removed ? "signal" : undefined} />
            <StatTile label="Added" value={String(r.counts.added ?? 0)} />
            <StatTile label="Renumbered" value={String((r.counts.renumbered ?? 0) + (r.counts.moved ?? 0))} />
            <StatTile label="Unchanged" value={String(r.counts.unchanged ?? 0)} />
          </div>
          <div className="mt-10">
            {visible.length === 0 ? (
              <p className="font-display text-2xl italic text-paper-300">The two documents say the same thing.</p>
            ) : (
              visible.map((c, i) => <ChangeCard key={i} c={c} a={r.a.document_id} b={r.b.document_id} />)
            )}
          </div>
        </>
      )}
    </section>
  );
}
