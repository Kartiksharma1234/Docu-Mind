import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUp, Wrench } from "@phosphor-icons/react";
import { ApiError } from "@/lib/api/client";
import { useActiveWorkspace } from "@/features/library/queries";
import { evidenceHref, useAgent, useAgentTools, type AgentResult } from "@/features/phase6/api";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Stamp } from "@/components/ui/Stamp";

const EXAMPLES = [
  "Did revenue really cross ₹550 crore? Show me the gap and where each figure comes from.",
  "What changed in the Kestrel contract between version 3 and version 4, and what does it cost us?",
  "If revenue grows 15% a year, what will profit be in FY2027-28 at today's margin?",
];

function withMarkers(text: string, cites: AgentResult["citations"]): ReactNode {
  return text.split(/(\[\d{1,2}\])/g).map((part, i) => {
    const m = /^\[(\d{1,2})\]$/.exec(part);
    const c = m ? cites.find((x) => x.n === Number(m[1])) : undefined;
    if (!m) return <Fragment key={i}>{part}</Fragment>;
    if (!c) return null;
    return (
      <Link
        key={i}
        to={evidenceHref(c)}
        className="figures mx-0.5 inline-flex -translate-y-1 border border-lamp-400/60 px-1 text-[10px] leading-4 text-lamp-300 hover:bg-lamp-400 hover:text-ink-950"
        aria-label={`Source ${c.n}: ${c.filename ?? "document"}, page ${c.page}`}
      >
        {c.n}
      </Link>
    );
  });
}

export function AgentPage() {
  const { workspace } = useActiveWorkspace();
  const tools = useAgentTools();
  const agent = useAgent(workspace?.id);
  const [task, setTask] = useState("");
  const ready = true;
  const r = agent.data;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (task.trim().length >= 3 && ready) agent.mutate(task.trim());
  };

  return (
    <section className="mx-auto max-w-6xl">
      <header className="pb-7">
        <CatalogueLabel fig={11}>Agent · a planner picks the tools, the tools do the work</CatalogueLabel>
        <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">Give it a task</h1>
        <p className="mt-4 max-w-xl text-paper-300">
          For questions that take several steps: find the figures, check them against each other, compare drafts, run the
          numbers. A planner reads your task and picks the tools; every figure comes from a tool, every sum from the
          calculator, and every line of the answer cites its page.
        </p>
      </header>
      <Rule strong />


      <div className="mt-8 grid gap-10 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <form onSubmit={submit} className="border border-ink-700 bg-ink-900/40 focus-within:border-lamp-400/60">
            <label htmlFor="agent-task" className="sr-only">
              Task
            </label>
            <div className="flex items-end gap-2 p-2">
              <textarea
                id="agent-task"
                rows={3}
                value={task}
                disabled={!ready}
                onChange={(e) => setTask(e.target.value)}
                placeholder="Did revenue really cross ₹550 crore?"
                className="min-h-[4.5rem] flex-1 resize-none bg-transparent px-2 py-2 text-paper-100 placeholder:text-paper-500/70 focus:outline-none disabled:cursor-not-allowed"
              />
              <button
                type="submit"
                disabled={!ready || agent.isPending || task.trim().length < 3}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-lamp-400 text-ink-950 hover:bg-lamp-300 disabled:bg-ink-700 disabled:text-paper-500"
                aria-label="Run task"
              >
                <ArrowUp size={18} weight="bold" />
              </button>
            </div>
          </form>
          <div className="mt-3 flex flex-wrap gap-2">
            {EXAMPLES.map((ex) => (
              <button key={ex} disabled={!ready} onClick={() => setTask(ex)} className="border border-ink-700 px-2.5 py-1.5 text-left text-[12px] text-paper-500 hover:border-paper-500 hover:text-paper-100 disabled:opacity-50">
                {ex}
              </button>
            ))}
          </div>

          <div className="mt-8" aria-live="polite">
            {agent.isPending && <p className="catalogue text-lamp-300">Working… the agent may take several steps.</p>}
            {agent.error && (
              <p role="alert" className="border-l-2 border-signal-500 py-2 pl-3 text-signal-400">
                {agent.error instanceof ApiError ? agent.error.message : "The task didn't finish."}
              </p>
            )}
            {r && (
              <>
                <ol className="space-y-2">
                  {r.steps.map((s, i) => (
                    <li key={i} className="flex gap-3 text-sm">
                      <span className="figures w-6 shrink-0 text-paper-500">{String(i + 1).padStart(2, "0")}</span>
                      <span className="min-w-0">
                        <span className="figures text-lamp-300">{s.tool}</span>
                        <span className="figures ml-2 break-all text-[11px] text-paper-500">{JSON.stringify(s.arguments)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="mt-6 border-t border-ink-700 pt-5">
                  {r.status !== "complete" && <Stamp tone="muted">Not established</Stamp>}
                  <p className="mt-2 whitespace-pre-wrap text-[1.02rem] leading-7 text-paper-100">{withMarkers(r.answer, r.citations)}</p>
                  {r.message && <p className="mt-2 text-sm text-paper-500">{r.message}</p>}
                </div>
              </>
            )}
          </div>
        </div>

        <aside className="lg:col-span-4" aria-label="Tools">
          <p className="catalogue flex items-center gap-2 text-paper-500">
            <Wrench size={14} /> Tools
          </p>
          <ul className="mt-3 space-y-3">
            {(tools.data?.tools ?? []).map((t) => (
              <li key={t.name} className="border-t border-ink-800 pt-2.5">
                <p className="figures text-sm text-paper-100">{t.name}</p>
                <p className="mt-0.5 text-[12.5px] leading-5 text-paper-500">{t.description}</p>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  );
}
