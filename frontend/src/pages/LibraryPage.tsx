import { useEffect } from "react";
import { Link } from "react-router-dom";
import { WarningCircle } from "@phosphor-icons/react";
import type { DocumentRecord, DocumentStatus } from "@/lib/api/types";
import { useArchiveScene } from "@/three/scenes/archive-store";
import { catalogueNo, formatDate } from "@/lib/format";
import { useActiveWorkspace, useDocuments } from "@/features/library/queries";
import { Dropzone } from "@/features/library/Dropzone";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { CountUp } from "@/components/ui/CountUp";
import { ScribbleUnderline } from "@/components/ui/Scribble";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stamp, type StampTone } from "@/components/ui/Stamp";

/**
 * Ledger columns. Narrow screens: No · Title · Pages. sm adds Status; xl adds Type and Received.
 * Pages is right-aligned against a wide gutter so it never crowds the Type column after it.
 */
const COLUMNS =
  "grid grid-cols-[2.75rem_minmax(0,1fr)_3.5rem] gap-x-5 " +
  "sm:grid-cols-[3rem_minmax(0,1fr)_4rem_9.5rem] sm:gap-x-6 " +
  "xl:grid-cols-[3.5rem_minmax(0,1fr)_4.5rem_10rem_9.5rem_7.5rem] xl:gap-x-8";

const statusStamp: Record<DocumentStatus, { tone: StampTone; label: (d: DocumentRecord) => string }> = {
  queued: { tone: "muted", label: () => "Queued" },
  processing: { tone: "lamp", label: (d) => `Reading ${d.progress}%` },
  ready: { tone: "moss", label: () => "Catalogued" },
  failed: { tone: "signal", label: () => "Failed" },
};

function LedgerHeader() {
  return (
    <div role="row" className={`${COLUMNS} catalogue border-b border-ink-700 pb-3 text-paper-500`}>
      <span role="columnheader">No.</span>
      <span role="columnheader">Title</span>
      <span role="columnheader" className="text-right">Pages</span>
      <span role="columnheader" className="hidden xl:block">Type</span>
      <span role="columnheader" className="hidden sm:block">Status</span>
      <span role="columnheader" className="hidden text-right xl:block">Received</span>
    </div>
  );
}

function LedgerRow({ doc, no }: { doc: DocumentRecord; no: number }) {
  const stamp = statusStamp[doc.status];
  const warned = Boolean(doc.warnings?.length);
  return (
    <Link
      to={`/library/${doc.id}`}
      role="row"
      data-cursor="open"
      className={`${COLUMNS} items-baseline border-b border-ink-800 py-3.5 transition-colors duration-200 hover:bg-ink-900/60 focus-visible:bg-ink-900/60`}
    >
      <span className="figures text-sm text-paper-500">{catalogueNo(no)}</span>
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="truncate text-paper-100" title={doc.filename}>
          {doc.filename}
        </span>
        {warned && (
          <WarningCircle size={14} className="shrink-0 self-center text-lamp-400" aria-label="Read with warnings" />
        )}
        <span className="shrink-0 sm:hidden">
          <Stamp tone={stamp.tone}>{stamp.label(doc)}</Stamp>
        </span>
      </span>
      <span className="figures text-right text-sm text-paper-300">{doc.pages ?? "—"}</span>
      <span className="hidden truncate text-sm text-paper-300 xl:block">{doc.doc_type_guess ?? "—"}</span>
      <span className="hidden sm:block">
        <Stamp tone={stamp.tone}>{stamp.label(doc)}</Stamp>
      </span>
      <span className="figures hidden text-right text-sm text-paper-500 xl:block">{formatDate(doc.created_at)}</span>
    </Link>
  );
}


function EmptyArchive() {
  const setWaiting = useArchiveScene((s) => s.setWaiting);
  useEffect(() => {
    setWaiting(true);
    return () => setWaiting(false);
  }, [setWaiting]);
  return (
    <div className="ledger-lines relative grid min-h-[22rem] gap-10 pb-10 pt-14 lg:grid-cols-12">
      {/* The 3D backdrop floats a single sheet in this slot, waiting to be read. */}
      <div data-waiting-sheet aria-hidden className="hidden h-44 md:block lg:col-span-10 lg:col-start-2" />
      <div className="lg:col-span-7 lg:col-start-2">
        <p className="font-display text-3xl italic text-paper-100 sm:text-4xl" style={{ fontWeight: 330 }}>
          The archive is empty.
        </p>
        <p className="mt-3 font-display text-2xl text-paper-300 sm:text-3xl" style={{ fontWeight: 330 }}>
          Bring me{" "}
          <span className="relative inline-block whitespace-nowrap">
            something to read.
            <ScribbleUnderline className="absolute -bottom-3 left-0 h-4 w-full" delay={0.5} />
          </span>
        </p>
      </div>
      <aside className="border-l border-ink-700 pl-5 lg:col-span-3 lg:mt-2">
        <p className="font-display text-base italic leading-relaxed text-paper-300" style={{ fontVariationSettings: '"SOFT" 100' }}>
          Annual reports, contracts, vendor quotes, question papers. Scanned pages are fine — I'll squint.
        </p>
      </aside>
    </div>
  );
}

function LoadingRows() {
  return (
    <div aria-busy className="space-y-px pt-2">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-11" />
      ))}
      <span className="sr-only">Opening the catalogue</span>
    </div>
  );
}

export function LibraryPage() {
  const { workspace, isLoading: wsLoading, error: wsError } = useActiveWorkspace();
  const docsQuery = useDocuments(workspace?.id);
  const docs = docsQuery.data ?? [];
  const pageCount = docs.reduce((sum, d) => sum + (d.pages ?? 0), 0);
  const loading = wsLoading || docsQuery.isLoading;
  const error = wsError ?? docsQuery.error;

  return (
    <section className="mx-auto max-w-6xl">
      <header className="grid gap-8 pb-8 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-8">
          <CatalogueLabel fig={1}>{`The archive${workspace ? ` · ${workspace.name}` : ""}`}</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">Archive</h1>
          <p className="mt-4 max-w-xl text-paper-300">
            Every document you bring is catalogued here, page by page — its tables, its figures, and where each one
            came from.
          </p>
        </div>
        <dl className="flex gap-10 lg:col-span-4 lg:justify-end">
          <div>
            <dt className="catalogue text-paper-500">Documents</dt>
            <dd className="mt-1 text-2xl text-paper-100">
              <CountUp value={docs.length} />
            </dd>
          </div>
          <div>
            <dt className="catalogue text-paper-500">Pages</dt>
            <dd className="mt-1 text-2xl text-paper-100">
              <CountUp value={pageCount} />
            </dd>
          </div>
        </dl>
      </header>
      <Rule strong />

      <div className="mt-8">
        <Dropzone workspaceId={workspace?.id} compact={docs.length > 0} />
      </div>

      <div role="table" aria-label="Document catalogue" className="mt-8">
        <LedgerHeader />
        {loading ? (
          <LoadingRows />
        ) : error ? (
          <p role="alert" className="border-l-2 border-signal-500 py-6 pl-4 text-signal-400">
            The catalogue wouldn't open. {error instanceof Error ? error.message : ""}
          </p>
        ) : docs.length === 0 ? (
          <EmptyArchive />
        ) : (
          <div role="rowgroup">
            {docs.map((doc, i) => (
              <LedgerRow key={doc.id} doc={doc} no={docs.length - i} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
