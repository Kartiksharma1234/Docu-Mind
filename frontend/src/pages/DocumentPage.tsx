import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CaretLeft, CaretRight, Trash, WarningCircle } from "@phosphor-icons/react";
import { motion as fm, useReducedMotion } from "framer-motion";
import type { ElementKind, PageElement } from "@/lib/api/types";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { ease } from "@/motion.config";
import { useDeleteDocument, useDocument, usePageElements, usePageImage, useRetry } from "@/features/library/queries";
import { Button } from "@/components/ui/Button";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stamp } from "@/components/ui/Stamp";
import { toast } from "@/components/ui/Toast";

const KINDS: ElementKind[] = ["heading", "text", "table", "figure"];
const kindLabel: Record<ElementKind, string> = { heading: "Headings", text: "Text", table: "Tables", figure: "Figures" };
/** One colour per element kind, drawn from the Lamplight palette. */
const kindTone: Record<ElementKind, string> = {
  heading: "text-lamp-400",
  text: "text-paper-300",
  table: "text-moss-400",
  figure: "text-ledger-400",
};

function bytes(n: number | null | undefined) {
  if (!n) return "—";
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
}

function PageViewer({
  docId,
  page,
  width,
  height,
  elements,
  visible,
  active,
  focus,
  exact,
  onPick,
}: {
  docId: string;
  page: number;
  width: number;
  height: number;
  elements: PageElement[];
  visible: Set<ElementKind>;
  active: string | null;
  focus: Set<string>;
  /** A precise box (PDF points) for a single figure, drawn above everything else. */
  exact: [number, number, number, number] | null;
  onPick: (id: string | null) => void;
}) {
  const { url, isLoading, error } = usePageImage(docId, page, 110);
  const reduce = useReducedMotion();
  return (
    <div className="relative mx-auto w-full max-w-[44rem] bg-paper-100 shadow-[0_30px_60px_-30px_rgb(0_0_0/0.9)]" style={{ aspectRatio: `${width} / ${height}` }}>
      {url && (
        <fm.img
          key={url}
          src={url}
          alt={`Page ${page}`}
          className="absolute inset-0 h-full w-full select-none"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.35, ease: ease.archive }}
          draggable={false}
        />
      )}
      {isLoading && <Skeleton className="absolute inset-0 !bg-paper-300/40" />}
      {error ? <p className="absolute inset-0 grid place-items-center text-sm text-ink-700">This page couldn't be drawn.</p> : null}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="absolute inset-0 h-full w-full"
        role="group"
        aria-label={`Located elements on page ${page}`}
      >
        {elements
          .filter((e) => visible.has(e.kind) || focus.has(e.id))
          .map((e) => {
            const [x0, y0, x1, y1] = e.bbox;
            const cited = focus.has(e.id);
            const on = e.id === active || cited;
            return (
              <rect
                key={e.id}
                x={x0 - 1.5}
                y={y0 - 1.5}
                width={x1 - x0 + 3}
                height={y1 - y0 + 3}
                className={cn(cited ? "text-lamp-400" : kindTone[e.kind], "cursor-pointer transition-[fill-opacity,stroke-opacity] duration-200")}
                data-cited={cited || undefined}
                fill="currentColor"
                fillOpacity={on ? 0.22 : 0.05}
                stroke="currentColor"
                strokeOpacity={on ? 1 : 0.55}
                strokeWidth={on ? 1.6 : 0.8}
                vectorEffect="non-scaling-stroke"
                onClick={() => onPick(on ? null : e.id)}
                data-cursor="open"
              >
                <title>{`${e.kind} · ${e.text.slice(0, 80) || "figure"}`}</title>
              </rect>
            );
          })}
        {exact && (
          <rect
            x={exact[0] - 2.5}
            y={exact[1] - 2}
            width={exact[2] - exact[0] + 5}
            height={exact[3] - exact[1] + 4}
            className="text-lamp-400"
            fill="currentColor"
            fillOpacity={0.18}
            stroke="currentColor"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            data-exact
          >
            <title>The figure you followed here</title>
          </rect>
        )}
      </svg>
    </div>
  );
}

/** A figure's caption: the one printed beside it on the page, if there is one. Nothing is invented. */
function FigureCaption({ data }: { data: PageElement["data"] }) {
  const d = (data ?? {}) as { caption_status?: string; caption?: string };
  if (d.caption_status === "printed" && d.caption) {
    return (
      <div>
        <p className="text-[0.95rem] leading-relaxed text-paper-100">{d.caption}</p>
        <p className="catalogue mt-2 text-[10px] text-paper-500">Caption printed on the page</p>
      </div>
    );
  }
  return (
    <p className="text-sm text-paper-300">
      {d.caption_status === "pending"
        ? "A figure on the page. Looking for its printed caption…"
        : "A figure on the page. No caption is printed beside it."}
    </p>
  );
}

function ElementDetail({ el }: { el: PageElement }) {
  const rows = (el.data as { rows?: string[][] } | null)?.rows;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Stamp tone={el.kind === "heading" ? "lamp" : el.kind === "table" ? "moss" : el.kind === "figure" ? "ledger" : "muted"}>
          {el.kind}
        </Stamp>
        <span className="figures text-[11px] text-paper-500">
          p. {el.page_no} · bbox {el.bbox.map((v) => v.toFixed(1)).join(", ")}
        </span>
        {el.source === "ocr" && <Stamp tone="ledger">OCR</Stamp>}
      </div>
      {rows ? (
        <div className="max-h-80 overflow-auto border border-ink-700">
          <table className="figures w-full text-[12px]">
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={cn("border-b border-ink-800", i === 0 && "text-paper-500")}>
                  {r.map((c, j) => (
                    <td key={j} className={cn("px-2 py-1 align-top text-paper-100", j > 0 && "text-right")}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : el.kind === "figure" ? (
        <FigureCaption data={el.data} />
      ) : (
        <p className="text-[0.95rem] leading-relaxed text-paper-100">{el.text}</p>
      )}
    </div>
  );
}

export function DocumentPage() {
  const { documentId } = useParams();
  const navigate = useNavigate();
  const docQuery = useDocument(documentId);
  const doc = docQuery.data;
  // Citations deep-link here: ?page=N&focus=elementId,elementId lights up exactly what was cited.
  const [params] = useSearchParams();
  const [page, setPage] = useState(() => Math.max(1, Number(params.get("page")) || 1));
  const [focus, setFocus] = useState<Set<string>>(() => new Set((params.get("focus") ?? "").split(",").filter(Boolean)));
  const [active, setActive] = useState<string | null>(() => (params.get("focus") ?? "").split(",").filter(Boolean)[0] ?? null);
  const [exact, setExact] = useState<[number, number, number, number] | null>(() => {
    const b = (params.get("box") ?? "").split(",").map(Number);
    return b.length === 4 && b.every(Number.isFinite) ? (b as [number, number, number, number]) : null;
  });
  const [visible, setVisible] = useState<Set<ElementKind>>(new Set(KINDS));
  const ready = doc?.status === "ready";
  const pageInfo = doc?.page_list.find((p) => p.page_no === page);
  const elementsQuery = usePageElements(documentId, page, ready && Boolean(pageInfo));
  const elements = useMemo(() => elementsQuery.data?.items ?? [], [elementsQuery.data]);
  const selected = elements.find((e) => e.id === active) ?? null;
  const remove = useDeleteDocument(doc?.workspace_id);
  const retry = useRetry(doc?.workspace_id);
  const total = doc?.page_list.length ?? 0;

  const firstPage = useRef(page);
  useEffect(() => {
    if (page === firstPage.current) return;
    setActive(null);
    setFocus(new Set());
    setExact(null);
  }, [page]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea")) return;
      if (e.key === "ArrowRight" && page < total) setPage(page + 1);
      if (e.key === "ArrowLeft" && page > 1) setPage(page - 1);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [page, total]);

  if (docQuery.isLoading) {
    return (
      <section className="mx-auto max-w-6xl space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-[60vh]" />
      </section>
    );
  }
  if (!doc) {
    return (
      <section className="mx-auto max-w-6xl">
        <p role="alert" className="border-l-2 border-signal-500 py-6 pl-4 text-signal-400">
          {docQuery.error instanceof ApiError && docQuery.error.status === 404
            ? "That document isn't in your archive."
            : "The document wouldn't open."}
        </p>
        <Link to="/library" className="mt-4 inline-flex items-center gap-2 text-paper-300 hover:text-paper-100">
          <ArrowLeft size={16} /> Back to the archive
        </Link>
      </section>
    );
  }

  const counts = doc.counts;
  return (
    <section className="mx-auto max-w-6xl">
      <Link to="/library" className="catalogue inline-flex items-center gap-2 text-paper-500 hover:text-paper-100" data-cursor="open">
        <ArrowLeft size={14} /> Archive
      </Link>
      <header className="mt-5 grid gap-6 pb-7 lg:grid-cols-12 lg:items-end">
        <div className="min-w-0 lg:col-span-8">
          <CatalogueLabel fig={2}>{`Document${doc.doc_type_guess ? ` · ${doc.doc_type_guess}` : ""}`}</CatalogueLabel>
          <h1 className="mt-3 break-words text-3xl text-paper-100 sm:text-4xl">{doc.filename}</h1>
          <p className="figures mt-3 text-sm text-paper-500">
            {doc.pages ?? "—"} pages · {bytes(doc.size_bytes)} · received {formatDate(doc.created_at)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 lg:col-span-4 lg:justify-end">
          {doc.status === "failed" && (
            <Button variant="quiet" size="sm" loading={retry.isPending} onClick={() => retry.mutate(doc.id)}>
              Try again
            </Button>
          )}
          <Button
            variant="bare"
            icon={<Trash size={16} />}
            loading={remove.isPending}
            onClick={() => {
              if (!window.confirm(`Remove “${doc.filename}” from the archive? This can't be undone.`)) return;
              remove.mutate(doc.id, {
                onSuccess: () => {
                  toast.info("Removed from the archive");
                  navigate("/library");
                },
                onError: () => toast.error("Couldn't remove it"),
              });
            }}
          >
            Remove
          </Button>
        </div>
      </header>
      <Rule strong />

      {doc.warnings?.map((w) => (
        <p key={w} className="mt-6 flex gap-3 border-l-2 border-lamp-400 bg-ink-900/60 py-3 pl-4 pr-3 text-sm text-paper-300">
          <WarningCircle size={18} className="mt-px shrink-0 text-lamp-400" />
          {w}
        </p>
      ))}

      {!ready ? (
        <div className="mt-10 max-w-xl">
          {doc.status === "failed" ? (
            <p role="alert" className="border-l-2 border-signal-500 py-2 pl-4 text-signal-400">
              {doc.error}
            </p>
          ) : (
            <>
              <p className="font-display text-2xl italic text-paper-100">{doc.status === "queued" ? "Waiting its turn." : "Reading…"}</p>
              <div className="mt-5 h-px w-full bg-ink-700" role="progressbar" aria-valuenow={doc.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Reading progress">
                <div className="h-px bg-lamp-400 transition-[width] duration-500 ease-archive" style={{ width: `${doc.progress}%` }} />
              </div>
              <p className="figures mt-2 text-sm text-paper-500">{doc.progress}%</p>
            </>
          )}
        </div>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-8">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <button
                  className="grid h-9 w-9 place-items-center rounded text-paper-300 hover:bg-ink-900 hover:text-paper-100 disabled:opacity-30"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  aria-label="Previous page"
                >
                  <CaretLeft size={18} />
                </button>
                <span className="figures min-w-[6.5rem] text-center text-sm text-paper-100">
                  Page {page} <span className="text-paper-500">of {total}</span>
                </span>
                <button
                  className="grid h-9 w-9 place-items-center rounded text-paper-300 hover:bg-ink-900 hover:text-paper-100 disabled:opacity-30"
                  disabled={page >= total}
                  onClick={() => setPage(page + 1)}
                  aria-label="Next page"
                >
                  <CaretRight size={18} />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show element kinds">
                {KINDS.map((k) => {
                  const on = visible.has(k);
                  return (
                    <button
                      key={k}
                      aria-pressed={on}
                      onClick={() => {
                        const next = new Set(visible);
                        if (on) next.delete(k);
                        else next.add(k);
                        setVisible(next);
                      }}
                      className={cn(
                        "catalogue inline-flex items-center gap-1.5 border px-2 py-1 text-[10px] transition-colors",
                        on ? "border-ink-700 text-paper-100" : "border-ink-800 text-paper-500 line-through",
                      )}
                    >
                      <span className={cn("h-2 w-2 bg-current", kindTone[k], !on && "opacity-30")} />
                      {kindLabel[k]} <span className="text-paper-500">{counts[k] ?? 0}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {pageInfo && (
              <PageViewer
                docId={doc.id}
                page={page}
                width={pageInfo.width}
                height={pageInfo.height}
                elements={elements}
                visible={visible}
                active={active}
                focus={focus}
                exact={exact}
                onPick={setActive}
              />
            )}
            {pageInfo && !pageInfo.has_text_layer && (
              <p className="catalogue mt-3 text-center text-paper-500">
                {pageInfo.ocr_applied ? "Scanned page · read with OCR" : "Scanned page · no text layer"}
              </p>
            )}
          </div>

          <aside className="min-w-0 lg:col-span-4" aria-label="Elements on this page">
            {focus.size > 0 && (
              <p className="mb-3 border-l-2 border-lamp-400 pl-3 text-sm text-paper-300">
                Highlighted: the {focus.size === 1 ? "passage" : `${focus.size} passages`} you followed here.
              </p>
            )}
            <p className="catalogue text-paper-500">
              Evidence on page {page} · {elements.length} element{elements.length === 1 ? "" : "s"}
            </p>
            <div className="mt-3 border-t border-ink-700">
              {selected ? (
                <div className="border-b border-ink-800 py-4">
                  <ElementDetail el={selected} />
                  <button className="catalogue mt-4 text-paper-500 hover:text-paper-100" onClick={() => setActive(null)}>
                    ← All elements
                  </button>
                </div>
              ) : (
                <ol className="max-h-[70vh] overflow-y-auto">
                  {elements.map((e) => (
                    <li key={e.id}>
                      <button
                        onClick={() => setActive(e.id)}
                        className="flex w-full items-baseline gap-3 border-b border-ink-800 py-2.5 text-left hover:bg-ink-900/60"
                      >
                        <span className={cn("mt-1 h-2 w-2 shrink-0 bg-current", kindTone[e.kind])} aria-hidden />
                        <span className={cn("line-clamp-2 text-sm", e.kind === "heading" ? "text-paper-100" : "text-paper-300")}>
                          {e.kind === "figure" ? "Figure" : e.kind === "table" ? `Table · ${e.text.split("\n")[0]}` : e.text}
                        </span>
                      </button>
                    </li>
                  ))}
                  {!elements.length && !elementsQuery.isLoading && (
                    <li className="py-4 text-sm text-paper-500">Nothing readable was found on this page.</li>
                  )}
                </ol>
              )}
            </div>
            <dl className="figures mt-6 grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-paper-500">Chunks for search</dt>
              <dd className="text-right text-paper-100">{counts.chunks ?? 0}</dd>
              <dt className="text-paper-500">Tables</dt>
              <dd className="text-right text-paper-100">{counts.table ?? 0}</dd>
              <dt className="text-paper-500">Figures</dt>
              <dd className="text-right text-paper-100">{counts.figure ?? 0}</dd>
            </dl>
          </aside>
        </div>
      )}
    </section>
  );
}
