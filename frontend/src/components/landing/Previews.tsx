import { useNavigate } from "react-router-dom";
import { useStory } from "@/three/chapters/useChapter";
import { CircleButton } from "./CircleButton";

const card = "border border-paper-100/15 bg-ink-900/70 p-3 backdrop-blur-[2px]";
const mono = "catalogue text-[10px] text-paper-100/55";

function Ask() {
  return (
    <div className={card}>
      <p className={mono}>You asked</p>
      <p className="mt-1 text-sm text-paper-100">What was revenue in FY25?</p>
      <p className={`${mono} mt-3`}>DocuMind</p>
      <p className="mt-1 text-sm text-paper-300">
        ₹500.00 crore{" "}
        <span className="figures ml-1 inline-flex items-center border border-lamp-400/50 px-1 text-[10px] text-lamp-300">p. 84 · l. 1</span>
      </p>
    </div>
  );
}

function Compare() {
  return (
    <div className={`${card} figures space-y-1 text-[11px] leading-5`}>
      <p className="text-paper-100/40 line-through decoration-paper-100/40">− thirty (30) days of receipt.</p>
      <p className="text-lamp-300">+ forty-five (45) days of receipt.</p>
      <p className="text-paper-100/40 line-through decoration-paper-100/40">− 7.3 Provider may suspend…</p>
      <p className="text-lamp-300">+ twelve (12) months.</p>
    </div>
  );
}

function Verify() {
  return (
    <div className={`${card} relative pl-4 before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-signal-500`}>
      <p className="catalogue text-[10px] text-signal-400">Contradiction</p>
      <div className="figures mt-2 grid grid-cols-2 gap-3 text-sm">
        <div>
          <p className="text-paper-100">₹550 cr</p>
          <p className="text-[10px] text-paper-100/55">MD's letter · p. 3</p>
        </div>
        <div>
          <p className="text-paper-100">₹500 cr</p>
          <p className="text-[10px] text-paper-100/55">Audited P&amp;L · p. 84</p>
        </div>
      </div>
    </div>
  );
}

const SERIES = [362, 401, 446, 471, 500];
function Analyse() {
  return (
    <div className={card}>
      <div className="flex h-14 items-end gap-1.5" aria-hidden>
        {SERIES.map((v, i) => (
          <span key={v} className={i === SERIES.length - 1 ? "bg-lamp-400" : "bg-paper-300/60"} style={{ height: `${(v / 520) * 100}%`, width: 14 }} />
        ))}
      </div>
      <p className={`${mono} mt-2`}>FY21 → FY25 · ₹ cr · from p. 12</p>
    </div>
  );
}

function Simulate() {
  const growth = useStory((s) => s.growth);
  const setGrowth = useStory((s) => s.setGrowth);
  const pct = Math.round(growth * 100);
  return (
    <div className={card}>
      <label className="block">
        <span className="flex items-baseline justify-between">
          <span className={mono}>Revenue growth, FY26</span>
          <span className="figures text-sm text-lamp-300">
            {pct > 0 ? "+" : ""}
            {pct}%
          </span>
        </span>
        <input
          type="range"
          min={-10}
          max={30}
          step={1}
          value={pct}
          onChange={(e) => setGrowth(Number(e.target.value) / 100)}
          className="lamp-range mt-3 w-full"
          aria-valuetext={`${pct}% growth, FY26 revenue ₹${(500 * (1 + growth)).toFixed(0)} crore`}
          data-cursor="drag"
        />
      </label>
      <p className={`${mono} mt-2`}>Base: ₹500 cr, FY25 audited · p. 84</p>
    </div>
  );
}

function Assess() {
  return (
    <div className={`${card} figures text-[11px] leading-6 text-paper-300`}>
      {[
        ["Q1", "Operating margin", "4"],
        ["Q2", "Reconcile ₹550 cr", "6"],
        ["Q3", "Clause 7.1 change", "5"],
      ].map(([q, t, m]) => (
        <p key={q} className="flex justify-between gap-4">
          <span>
            <span className="text-paper-100/55">{q}</span> {t}
          </span>
          <span className="text-paper-100/55">[{m}]</span>
        </p>
      ))}
    </div>
  );
}

function Begin() {
  const navigate = useNavigate();
  return (
    <CircleButton size={156} tone="lamp" onClick={() => navigate("/library")}>
      <span className="font-display text-lg italic">Enter the archive</span>
    </CircleButton>
  );
}

function Intro() {
  return (
    <p className="catalogue flex items-center gap-3 text-paper-100/55">
      <span className="relative block h-8 w-px overflow-hidden bg-paper-100/15">
        <span className="scroll-tick absolute inset-x-0 top-0 h-3 bg-lamp-400" />
      </span>
      Scroll to read
    </p>
  );
}

export const PREVIEWS = [Intro, Ask, Compare, Verify, Analyse, Simulate, Assess, Begin];
