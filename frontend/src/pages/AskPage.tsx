import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUp, MagnifyingGlass, Plus, Stop, Trash, WarningCircle } from "@phosphor-icons/react";
import { motion as fm, useReducedMotion } from "framer-motion";
import { ApiError, authedFetch, raiseForStatus } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { ease } from "@/motion.config";
import { useActiveWorkspace } from "@/features/library/queries";
import {
  askKeys,
  askStream,
  citationHref,
  useConversation,
  useConversations,
  useSearch,
  type Citation,
} from "@/features/ask/api";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stamp } from "@/components/ui/Stamp";
import { toast } from "@/components/ui/Toast";

type Mode = "ask" | "search";

interface Turn {
  key: string;
  role: "user" | "assistant";
  content: string;
  status?: "complete" | "insufficient" | "error" | "streaming";
  citations?: Citation[];
  sources?: number;
}

/** Turn "… per share [1]." into text with superscript citation links. */
function withMarkers(text: string, citations: Citation[] | undefined): ReactNode {
  const parts = text.split(/(\[\d{1,2}\])/g);
  return parts.map((part, i) => {
    const m = /^\[(\d{1,2})\]$/.exec(part);
    const c = m ? citations?.find((x) => x.n === Number(m[1])) : undefined;
    if (!m) return <Fragment key={i}>{part}</Fragment>;
    if (!c) return null;
    return (
      <Link
        key={i}
        to={citationHref(c)}
        data-cursor="open"
        className="figures mx-0.5 inline-flex -translate-y-1 items-center border border-lamp-400/60 px-1 text-[10px] leading-4 text-lamp-300 hover:bg-lamp-400 hover:text-ink-950"
        aria-label={`Source ${c.n}: ${c.filename}, page ${c.page}`}
      >
        {c.n}
      </Link>
    );
  });
}

function CitationList({ citations }: { citations: Citation[] }) {
  return (
    <ol className="mt-4 grid gap-2 sm:grid-cols-2">
      {citations.map((c) => (
        <li key={c.n}>
          <Link
            to={citationHref(c)}
            data-cursor="open"
            className="group block h-full border border-ink-700 p-3 transition-colors hover:border-lamp-400/60 hover:bg-ink-900/60"
          >
            <span className="catalogue flex items-center gap-2 text-paper-500">
              <span className="figures text-lamp-400">[{c.n}]</span>
              <span className="truncate">{c.filename}</span>
              <span className="ml-auto shrink-0">p. {c.page}</span>
            </span>
            <span className="mt-2 line-clamp-3 block text-[13px] leading-5 text-paper-300 group-hover:text-paper-100">{c.quote}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function Answer({ turn }: { turn: Turn }) {
  const reduce = useReducedMotion();
  if (turn.role === "user") {
    return (
      <p className="ml-auto max-w-[36rem] border-l-2 border-ink-700 pl-4 font-display text-xl leading-snug text-paper-100" style={{ fontWeight: 350 }}>
        {turn.content}
      </p>
    );
  }
  return (
    <fm.div initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: ease.archive }}>
      <p className="catalogue flex items-center gap-2 text-paper-500">
        DocuMind
        {turn.status === "streaming" && <span className="text-lamp-400">· reading {turn.sources ?? 0} sources</span>}
        {turn.status === "insufficient" && <Stamp tone="muted">Not in the documents</Stamp>}
      </p>
      {turn.status === "error" ? (
        <p role="alert" className="mt-2 flex gap-2 border-l-2 border-signal-500 py-1 pl-3 text-signal-400">
          <WarningCircle size={18} className="mt-0.5 shrink-0" /> {turn.content}
        </p>
      ) : turn.status === "insufficient" ? (
        <p className="mt-2 font-display text-lg italic text-paper-300">{turn.content}</p>
      ) : (
        <p className="mt-2 whitespace-pre-wrap text-[1.02rem] leading-7 text-paper-100">
          {withMarkers(turn.content, turn.citations)}
          {turn.status === "streaming" && <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-lamp-400" />}
        </p>
      )}
      {turn.citations && turn.citations.length > 0 && <CitationList citations={turn.citations} />}
    </fm.div>
  );
}

function SearchResults({ ws, q }: { ws: string; q: string }) {
  const { data, isLoading, error } = useSearch(ws, q);
  const terms = useMemo(() => q.toLowerCase().split(/\W+/).filter((t) => t.length > 2), [q]);
  if (isLoading) return <Skeleton className="h-40" />;
  if (error) return <p role="alert" className="text-signal-400">Search failed. {error instanceof ApiError ? error.message : ""}</p>;
  if (!data?.length) return <p className="font-display text-lg italic text-paper-300">Nothing in your documents matches that.</p>;
  const mark = (text: string) =>
    text.split(/(\s+)/).map((w, i) =>
      terms.some((t) => w.toLowerCase().includes(t)) ? (
        <mark key={i} className="bg-lamp-400/20 text-paper-100">
          {w}
        </mark>
      ) : (
        <Fragment key={i}>{w}</Fragment>
      ),
    );
  return (
    <ol className="space-y-3">
      {data.map((h, i) => (
        <li key={h.chunk_id}>
          <Link
            to={citationHref({ document_id: h.document_id, page: h.page, element_ids: h.spans.filter((s) => s.page === h.page).map((s) => s.element_id) })}
            data-cursor="open"
            className="block border border-ink-700 p-4 transition-colors hover:border-lamp-400/60 hover:bg-ink-900/60"
          >
            <span className="catalogue flex flex-wrap items-center gap-x-3 gap-y-1 text-paper-500">
              <span className="figures text-lamp-400">{String(i + 1).padStart(2, "0")}</span>
              <span className="truncate text-paper-300">{h.filename}</span>
              <span>p. {h.page}</span>
              <span className="ml-auto figures">
                {h.keyword_score > 0 ? "keywords" : ""}
                {h.keyword_score > 0 && h.cosine !== null ? " + " : ""}
                {h.cosine !== null ? `meaning ${h.cosine.toFixed(2)}` : ""}
              </span>
            </span>
            <span className="mt-2 line-clamp-4 block whitespace-pre-line text-sm leading-6 text-paper-300">{mark(h.text)}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function AskPage() {
  const { workspace } = useActiveWorkspace();
  const ws = workspace?.id;
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>("ask");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversations = useConversations(ws);
  const history = useConversation(ws, conversationId);
  const [live, setLive] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  // Live turns belong to the conversation they were asked in; switching clears them (except when
  // the switch is this page adopting the conversation a new question just created).
  const adopting = useRef(false);
  useEffect(() => {
    if (adopting.current) {
      adopting.current = false;
      return;
    }
    setLive([]);
  }, [conversationId]);

  const saved: Turn[] = useMemo(
    () =>
      (history.data?.items ?? []).map((m) => ({
        key: m.id,
        role: m.role,
        content: m.content,
        status: m.status,
        citations: m.citations ?? undefined,
      })),
    [history.data],
  );
  const turns = useMemo(() => {
    const savedKeys = new Set(saved.map((t) => t.key));
    return [...saved, ...live.filter((t) => !savedKeys.has(t.key))];
  }, [saved, live]);

  useEffect(() => {
    if (turns.length) bottom.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [turns.length]);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const question = draft.trim();
    if (!question || !ws || busy) return;
    if (mode === "search") {
      setQuery(question);
      return;
    }
    setDraft("");
    setBusy(true);
    const answerKey = `live-${Date.now()}`;
    setLive((t) => [...t, { key: `${answerKey}-q`, role: "user", content: question }, { key: answerKey, role: "assistant", content: "", status: "streaming" }]);
    const update = (patch: Partial<Turn>) => setLive((t) => t.map((x) => (x.key === answerKey ? { ...x, ...patch } : x)));
    abort.current = new AbortController();
    let convId = conversationId;
    let finished: { id: string; content: string; status: Turn["status"]; citations: Citation[] } | null = null;
    try {
      for await (const ev of askStream(ws, question, conversationId, abort.current.signal)) {
        if (ev.event === "meta") convId = ev.conversation_id;
        else if (ev.event === "sources") update({ sources: ev.sources.length });
        else if (ev.event === "token") setLive((t) => t.map((x) => (x.key === answerKey ? { ...x, content: x.content + ev.text } : x)));
        else if (ev.event === "done") {
          finished = { id: ev.message_id, content: ev.content, status: ev.status, citations: ev.citations };
          update({ content: ev.content, status: ev.status, citations: ev.citations });
        }
        else if (ev.event === "error") update({ content: ev.message, status: "error" });
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") update({ status: "error", content: "Stopped." });
      else update({ status: "error", content: err instanceof ApiError ? err.message : "The answer didn't arrive. Try again." });
    } finally {
      setBusy(false);
      abort.current = null;
      const done = finished as typeof finished;
      if (convId && done) {
        // Hand the finished turns to the cache (so they render once, as saved history), then resync.
        const now = new Date().toISOString();
        qc.setQueryData(askKeys.conversation(ws, convId), (old: { conversation: unknown; items: unknown[] } | undefined) => ({
          conversation: old?.conversation ?? { id: convId, title: question, created_at: now, updated_at: now },
          items: [
            ...(old?.items ?? []),
            { id: `${done.id}-q`, role: "user", content: question, status: "complete", citations: null, created_at: now },
            { id: done.id, role: "assistant", content: done.content, status: done.status, citations: done.citations, created_at: now },
          ],
        }));
        setLive((t) => t.filter((x) => x.key !== answerKey && x.key !== `${answerKey}-q`));
      }
      if (convId && convId !== conversationId) {
        adopting.current = true;
        setConversationId(convId);
      }
      void qc.invalidateQueries({ queryKey: askKeys.conversations(ws) });
      if (convId) void qc.invalidateQueries({ queryKey: askKeys.conversation(ws, convId) });
    }
  };

  const removeConversation = async (id: string) => {
    if (!ws) return;
    try {
      await raiseForStatus(await authedFetch(`/api/v1/workspaces/${ws}/conversations/${id}`, { method: "DELETE" }));
      if (id === conversationId) setConversationId(null);
      void qc.invalidateQueries({ queryKey: askKeys.conversations(ws) });
    } catch {
      toast.error("Couldn't delete that conversation");
    }
  };

  const askDisabled = false;

  return (
    <section className="mx-auto max-w-6xl">
      <header className="grid gap-6 pb-7 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-8">
          <CatalogueLabel fig={3}>Ask · every answer shows its page</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">Ask the archive</h1>
          <p className="mt-4 max-w-xl text-paper-300">
            Answers are quoted from your documents, each line marked with the page it came from. Ask about a figure,
            a clause, &ldquo;question 5&rdquo;, or &ldquo;what is this paper about&rdquo;. When the documents don't say,
            neither does DocuMind.
          </p>
        </div>
        <div className="flex gap-1 lg:col-span-4 lg:justify-end" role="tablist" aria-label="Mode">
          {(["ask", "search"] as Mode[]).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "catalogue border px-3 py-2 transition-colors",
                mode === m ? "border-lamp-400/70 text-paper-100" : "border-ink-700 text-paper-500 hover:text-paper-100",
              )}
            >
              {m === "ask" ? "Ask" : "Evidence search"}
            </button>
          ))}
        </div>
      </header>
      <Rule strong />

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        {mode === "ask" && (
          <aside className="lg:col-span-3" aria-label="Conversations">
            <button
              onClick={() => setConversationId(null)}
              className="catalogue flex w-full items-center gap-2 border border-ink-700 px-3 py-2 text-paper-100 hover:border-paper-500"
            >
              <Plus size={14} /> New question
            </button>
            <ol className="mt-3 max-h-[50vh] overflow-y-auto lg:max-h-[60vh]">
              {(conversations.data ?? []).map((c) => (
                <li key={c.id} className="group flex items-center border-b border-ink-800">
                  <button
                    onClick={() => setConversationId(c.id)}
                    className={cn("min-w-0 flex-1 truncate py-2.5 text-left text-sm", c.id === conversationId ? "text-paper-100" : "text-paper-500 hover:text-paper-100")}
                  >
                    {c.title}
                  </button>
                  <button
                    onClick={() => void removeConversation(c.id)}
                    className="p-1.5 text-paper-500 opacity-60 hover:text-signal-400 group-hover:opacity-100"
                    aria-label={`Delete “${c.title}”`}
                  >
                    <Trash size={14} />
                  </button>
                </li>
              ))}
            </ol>
          </aside>
        )}

        <div className={cn("min-w-0", mode === "ask" ? "lg:col-span-9" : "lg:col-span-12")}>
          <form onSubmit={submit} className="border border-ink-700 bg-ink-900/40 focus-within:border-lamp-400/60">
            <label htmlFor="ask-input" className="sr-only">
              {mode === "ask" ? "Your question" : "Search your documents"}
            </label>
            <div className="flex items-end gap-2 p-2">
              {mode === "search" && <MagnifyingGlass size={18} className="mb-2.5 ml-2 shrink-0 text-paper-500" />}
              <textarea
                id="ask-input"
                rows={mode === "ask" ? 2 : 1}
                value={draft}
                disabled={askDisabled}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                placeholder={mode === "ask" ? "What did the MD say revenue was, and does the P&L agree?" : "dividend, clause 7.1, ₹550 crore…"}
                className="min-h-[2.75rem] flex-1 resize-none bg-transparent px-2 py-2 text-paper-100 placeholder:text-paper-500/70 focus:outline-none disabled:cursor-not-allowed"
              />
              {busy ? (
                <button type="button" onClick={() => abort.current?.abort()} className="grid h-10 w-10 place-items-center rounded-full border border-paper-100/30 text-paper-100" aria-label="Stop">
                  <Stop size={16} weight="fill" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim() || askDisabled || !ws}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-lamp-400 text-ink-950 transition-colors hover:bg-lamp-300 disabled:bg-ink-700 disabled:text-paper-500"
                  aria-label={mode === "ask" ? "Ask" : "Search"}
                >
                  {mode === "ask" ? <ArrowUp size={18} weight="bold" /> : <MagnifyingGlass size={18} weight="bold" />}
                </button>
              )}
            </div>
          </form>

          <div className="mt-8 space-y-8" aria-live="polite">
            {mode === "search" ? (
              ws && query ? (
                <SearchResults ws={ws} q={query} />
              ) : (
                <p className="text-sm text-paper-500">Search runs on your own machine: keywords plus meaning, no model required.</p>
              )
            ) : turns.length === 0 ? (
              history.isLoading && conversationId ? (
                <Skeleton className="h-32" />
              ) : (
                <p className="font-display text-2xl italic text-paper-300" style={{ fontWeight: 330 }}>
                  Ask about anything you've brought in.
                </p>
              )
            ) : (
              turns.map((t) => <Answer key={t.key} turn={t} />)
            )}
            <div ref={bottom} />
          </div>
        </div>
      </div>
    </section>
  );
}
