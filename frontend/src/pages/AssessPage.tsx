import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Printer, Sparkle } from "@phosphor-icons/react";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useActiveWorkspace } from "@/features/library/queries";
import { BLOOM_LABEL, sourceHref, useAssessment, useBuildPaper, useGenerateQuestions, type BankQuestion, type BuildResult } from "@/features/phase7/api";
import { StatTile, TrendChart } from "@/components/charts/TrendChart";
import { Button } from "@/components/ui/Button";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";
import { Stamp } from "@/components/ui/Stamp";
import { toast } from "@/components/ui/Toast";

type Tab = "bank" | "build";
type Pick = "include" | "exclude" | null;

function BankTable({ questions, picks, onPick }: { questions: BankQuestion[]; picks: Record<string, Pick>; onPick: (id: string, p: Pick) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[46rem] text-sm">
        <thead>
          <tr className="catalogue border-b border-ink-700 text-left text-[10px] text-paper-500">
            <th className="py-2 pr-3 font-normal">Q</th>
            <th className="py-2 pr-3 font-normal">Question</th>
            <th className="py-2 pr-3 text-right font-normal">Marks</th>
            <th className="py-2 pr-3 font-normal">Level</th>
            <th className="py-2 pr-3 font-normal">Topic</th>
            <th className="py-2 pr-3 font-normal">Answer lives</th>
            <th className="py-2 font-normal">Paper builder</th>
          </tr>
        </thead>
        <tbody>
          {questions.map((q) => (
            <tr key={q.id} className="border-b border-ink-800 align-top">
              <td className="figures py-2.5 pr-3 text-paper-500">
                {q.generated ? "new" : `${q.filename.match(/_([ivx]+)\.pdf$/i)?.[1]?.toUpperCase() ?? ""}·${q.number}`}
              </td>
              <td className="py-2.5 pr-3 text-paper-100">{q.text}</td>
              <td className="figures py-2.5 pr-3 text-right text-paper-100">
                {q.marks}
                {q.minutes && <span className="block text-[11px] text-paper-500">{q.minutes} min</span>}
              </td>
              <td className="py-2.5 pr-3">
                <Stamp tone={q.higher_order ? "lamp" : "muted"}>{BLOOM_LABEL[q.bloom] ?? q.bloom}</Stamp>
              </td>
              <td className="py-2.5 pr-3 text-paper-300">{q.topic}</td>
              <td className="py-2.5 pr-3">
                {q.evidence ? (
                  <Link to={sourceHref(q.evidence)} className="figures text-[12px] text-lamp-300 hover:underline" title={q.evidence.quote}>
                    {q.evidence.filename.replace(/\.pdf$/, "").slice(0, 22)} p. {q.evidence.page}
                  </Link>
                ) : (
                  <span className="text-[12px] text-paper-500">not in archive</span>
                )}
              </td>
              <td className="py-2.5">
                <select
                  aria-label={`Builder choice for question ${q.number}`}
                  value={picks[q.id] ?? ""}
                  onChange={(e) => onPick(q.id, (e.target.value || null) as Pick)}
                  className="border-0 border-b border-ink-700 bg-transparent py-1 text-[12px] text-paper-300 focus:border-lamp-400 focus:outline-none"
                >
                  <option value="" className="bg-ink-900">Solver decides</option>
                  <option value="include" className="bg-ink-900">Must include</option>
                  <option value="exclude" className="bg-ink-900">Leave out</option>
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaperSheet({ result, minutes }: { result: BuildResult; minutes: number | null }) {
  const t = result.totals!;
  return (
    <article className="brief-sheet mt-6 bg-paper-100 px-6 py-8 text-ink-900 shadow-[0_40px_80px_-30px_rgb(0_0_0/0.9)] sm:px-12 sm:py-12" style={{ backgroundImage: "var(--grain)", backgroundBlendMode: "multiply" }}>
      <p className="catalogue text-[10px] text-ink-700">DocuMind · assessment</p>
      <h2 className="mt-3 font-display text-3xl">{result.title}</h2>
      <p className="mt-2 text-[13px] text-ink-700">
        Time allowed: {minutes ?? t.minutes} minutes · Maximum marks: {t.marks} · Answer all questions.
      </p>
      <ol className="mt-6 space-y-4">
        {result.questions.map((q) => (
          <li key={q.id} className="flex gap-3 text-[15px] leading-relaxed">
            <span className="figures w-6 shrink-0 text-ink-700">{q.position}.</span>
            <span className="flex-1">{q.text}</span>
            <span className="figures shrink-0 text-ink-700">[{q.marks}]</span>
          </li>
        ))}
      </ol>
      <div className="mt-10 break-before-page border-t border-ink-900/30 pt-4">
        <p className="catalogue text-[10px] text-ink-700">Marking guide · where each answer lives</p>
        <ul className="mt-2 space-y-1.5 text-[12.5px] text-ink-700">
          {result.questions.map((q) => (
            <li key={q.id}>
              <span className="figures">Q{q.position}</span> · {BLOOM_LABEL[q.bloom]} · {q.topic} ·{" "}
              {q.evidence ? (
                <Link to={sourceHref(q.evidence)} className="underline underline-offset-2">
                  {q.evidence.filename} p. {q.evidence.page}
                </Link>
              ) : (
                "no source in the archive"
              )}
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[11px] text-ink-700">
          Questions chosen by a constraint solver (OR-Tools CP-SAT) to meet the marks, time and coverage set by the examiner.
        </p>
      </div>
    </article>
  );
}

export function AssessPage() {
  const { workspace } = useActiveWorkspace();
  const ws = workspace?.id;
  const { data, isLoading, error } = useAssessment(ws);
  const build = useBuildPaper(ws);
  const generate = useGenerateQuestions(ws);
  const [tab, setTab] = useState<Tab>("bank");
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [generated, setGenerated] = useState<BankQuestion[]>([]);
  const [form, setForm] = useState({ title: "Mid-term test", marks: 25, tolerance: 0, minutes: 90, higher: 40, groundedOnly: false });
  const [topics, setTopics] = useState<string[] | null>(null);
  const allTopics = useMemo(() => Object.keys(data?.summary.topics ?? {}).sort(), [data]);
  const chosenTopics = topics ?? allTopics;
  const bankRows = useMemo(() => [...(data?.questions ?? []), ...generated], [data, generated]);

  const run = () =>
    build.mutate({
      title: form.title,
      target_marks: form.marks,
      tolerance: form.tolerance,
      max_minutes: form.minutes || null,
      required_topics: chosenTopics,
      min_higher_order_pct: form.higher,
      grounded_only: form.groundedOnly,
      include: Object.entries(picks).filter(([, p]) => p === "include").map(([id]) => id),
      exclude: Object.entries(picks).filter(([, p]) => p === "exclude").map(([id]) => id),
      max_questions: null,
      extra: generated,
    });

  const field = "mt-1.5 block w-full border-0 border-b border-ink-700 bg-transparent py-1.5 text-paper-100 focus:border-lamp-400 focus:outline-none";

  return (
    <section className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-7">
        <div>
          <CatalogueLabel fig={12}>Assess · question bank and paper builder</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">A paper worth sitting</h1>
          <p className="mt-4 max-w-xl text-paper-300">
            Every question from your papers, with its marks, time, cognitive level and the page in your archive where its answer
            lives. Set the constraints and a solver assembles a paper that meets all of them, or tells you which one to relax.
          </p>
        </div>
        <div className="flex gap-1" role="tablist" aria-label="Section">
          {(["bank", "build"] as const).map((v) => (
            <button key={v} role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={cn("catalogue border px-3 py-2", tab === v ? "border-lamp-400/70 text-paper-100" : "border-ink-700 text-paper-500 hover:text-paper-100")}>
              {v === "bank" ? "Question bank" : "Build a paper"}
            </button>
          ))}
        </div>
      </header>
      <Rule strong />

      {isLoading ? (
        <Skeleton className="mt-8 h-72" />
      ) : error || !data ? (
        <p role="alert" className="mt-8 border-l-2 border-signal-500 py-3 pl-4 text-signal-400">The question bank couldn't load.</p>
      ) : data.questions.length === 0 ? (
        <p className="mt-10 font-display text-2xl italic text-paper-300">
          No question papers yet. <Link to="/library" className="underline underline-offset-4">Upload a question paper</Link> to build a bank.
        </p>
      ) : tab === "bank" ? (
        <>
          <div className="mt-8 grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-4">
            <StatTile label="Questions" value={String(data.summary.questions)} note={`${data.papers.length} papers`} />
            <StatTile label="Marks" value={String(data.summary.marks)} />
            <StatTile label="Higher-order marks" value={`${Math.round((100 * data.summary.higher_order_marks) / Math.max(1, data.summary.marks))}%`} note="apply, analyse, evaluate, create" />
            <StatTile label="Answerable from archive" value={`${data.summary.grounded}/${data.summary.questions}`} note="closest source page linked" />
          </div>
          <div className="mt-10 grid gap-10 md:grid-cols-2">
            <TrendChart title="Questions by cognitive level" unitLabel="count" points={data.bloom_levels.map((lv) => ({ label: BLOOM_LABEL[lv] ?? lv, value: data.summary.bloom[lv] ?? 0, display: String(data.summary.bloom[lv] ?? 0) }))} />
            <div>
              <p className="text-sm text-paper-100">Questions by topic</p>
              <ul className="mt-3 space-y-2">
                {Object.entries(data.summary.topics).map(([t, n]) => (
                  <li key={t} className="flex items-center gap-3 text-sm">
                    <span className="w-48 shrink-0 truncate text-paper-300">{t}</span>
                    <span className="h-2 bg-lamp-400/70" style={{ width: `${(n / Math.max(...Object.values(data.summary.topics))) * 60}%` }} aria-hidden />
                    <span className="figures text-paper-100">{n}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="mt-12">
            <BankTable questions={bankRows} picks={picks} onPick={(id, p) => setPicks((s) => ({ ...s, [id]: p }))} />
          </div>
        </>
      ) : (
        <div className="mt-8 grid gap-10 lg:grid-cols-12">
          <form
            className="space-y-6 lg:col-span-4"
            onSubmit={(e) => {
              e.preventDefault();
              run();
            }}
          >
            <label className="block">
              <span className="catalogue text-[10px] text-paper-500">Title</span>
              <input className={field} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <div className="grid grid-cols-3 gap-4">
              <label className="block">
                <span className="catalogue text-[10px] text-paper-500">Marks</span>
                <input type="number" min={1} max={300} className={cn(field, "figures")} value={form.marks} onChange={(e) => setForm({ ...form, marks: Number(e.target.value) })} />
              </label>
              <label className="block">
                <span className="catalogue text-[10px] text-paper-500">± marks</span>
                <input type="number" min={0} max={20} className={cn(field, "figures")} value={form.tolerance} onChange={(e) => setForm({ ...form, tolerance: Number(e.target.value) })} />
              </label>
              <label className="block">
                <span className="catalogue text-[10px] text-paper-500">Minutes</span>
                <input type="number" min={5} max={600} className={cn(field, "figures")} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: Number(e.target.value) })} />
              </label>
            </div>
            <label className="block">
              <span className="flex items-baseline justify-between">
                <span className="catalogue text-[10px] text-paper-500">Higher-order share of marks, at least</span>
                <span className="figures text-lamp-300">{form.higher}%</span>
              </span>
              <input type="range" min={0} max={100} step={5} value={form.higher} onChange={(e) => setForm({ ...form, higher: Number(e.target.value) })} className="lamp-range mt-2 w-full" data-cursor="drag" />
            </label>
            <fieldset>
              <legend className="catalogue text-[10px] text-paper-500">Topics that must appear</legend>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {allTopics.map((t) => {
                  const on = chosenTopics.includes(t);
                  return (
                    <button
                      type="button"
                      key={t}
                      aria-pressed={on}
                      onClick={() => setTopics(on ? chosenTopics.filter((x) => x !== t) : [...chosenTopics, t])}
                      className={cn("border px-2 py-1 text-[12px]", on ? "border-lamp-400/70 text-paper-100" : "border-ink-700 text-paper-500 line-through")}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 text-sm text-paper-300">
              <input type="checkbox" checked={form.groundedOnly} onChange={(e) => setForm({ ...form, groundedOnly: e.target.checked })} className="accent-lamp-400" />
              Only questions answerable from the archive
            </label>
            <p className="text-[12px] text-paper-500">
              {Object.values(picks).filter(Boolean).length} questions pinned or left out in the bank.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={build.isPending}>Build paper</Button>
              <Button
                type="button"
                variant="quiet"
                icon={<Sparkle size={16} />}
                loading={generate.isPending}
                onClick={() =>
                  generate.mutate(
                    { topic: null, count: 3, marks: 4 },
                    {
                      onSuccess: (qs) => {
                        setGenerated((g) => [...g, ...qs]);
                        toast.success(`${qs.length} new questions drafted`, "Each cites the page it was written from.");
                      },
                      onError: (e) => toast.error("Couldn't draft questions", e instanceof ApiError ? e.message : undefined),
                    },
                  )
                }
              >
                Draft new questions
              </Button>
            </div>
          </form>

          <div className="min-w-0 lg:col-span-8" aria-live="polite">
            {!build.data ? (
              <p className="font-display text-2xl italic text-paper-300">Set the constraints, then build.</p>
            ) : build.data.status === "infeasible" ? (
              <p role="alert" className="border-l-2 border-signal-500 bg-ink-900/60 py-3 pl-4 pr-3 text-paper-100">
                {build.data.message}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                  <Stamp tone="moss">{build.data.status === "optimal" ? "Optimal" : "Feasible"}</Stamp>
                  <span className="figures text-paper-100">{build.data.totals!.marks} marks</span>
                  <span className="figures text-paper-100">≈ {build.data.totals!.minutes} min</span>
                  <span className="figures text-paper-100">{build.data.totals!.questions} questions</span>
                  <span className="figures text-paper-100">{build.data.totals!.higher_order_pct}% higher-order</span>
                  <span className="figures text-paper-100">{build.data.totals!.topics.length} topics</span>
                  <Button variant="quiet" size="sm" icon={<Printer size={16} />} className="ml-auto" onClick={() => window.print()}>
                    Print / PDF
                  </Button>
                </div>
                <PaperSheet result={build.data} minutes={form.minutes || null} />
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
