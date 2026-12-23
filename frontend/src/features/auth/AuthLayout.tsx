import { lazy, Suspense, useState, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { hasWebGL } from "@/three/quality";
import { CatalogueLabel } from "@/components/ui/Catalogue";
import { ScribbleCircle } from "@/components/ui/Scribble";
import { Wordmark } from "@/components/ui/Wordmark";

const ledgerRows: Array<[string, string, string]> = [
  ["Revenue from operations", "21", "500.00"],
  ["Other income", "22", "12.40"],
  ["Total income", "", "512.40"],
  ["Cost of materials consumed", "23", "301.85"],
  ["Employee benefits expense", "24", "48.10"],
  ["Finance costs", "25", "9.72"],
];

/**
 * The sheet itself. Every size inside is in `em`, and the root font size is a fraction of the
 * sheet's width (container query units), so the content scales as one piece and always fits.
 */
function StatementSheet() {
  return (
    <div
      className="h-full w-full overflow-hidden bg-paper-100 px-[7%] py-[8%] text-ink-900 shadow-[0_40px_80px_-30px_rgb(0_0_0/0.9)]"
      style={{ backgroundImage: "var(--grain)", backgroundBlendMode: "multiply", containerType: "inline-size" }}
    >
      <div style={{ fontSize: "3.6cqi" }}>
        <p className="catalogue text-[0.62em] text-ink-700" style={{ lineHeight: 1.5 }}>
          Aranya Foods Ltd · Annual Report FY2024–25 · p. 84
        </p>
        <p
          className="mt-[0.7em] font-display text-[1.6em] leading-[1.1]"
          style={{ fontVariationSettings: '"opsz" 60' }}
        >
          Statement of Profit and Loss
        </p>
        <p className="mt-[0.4em] text-[0.72em] text-ink-700">for the year ended 31 March 2025 · ₹ in crore</p>
        <div className="mt-[1.2em] border-t border-ink-900/70">
          {ledgerRows.map(([label, note, value], i) => (
            <div
              key={label}
              className="grid grid-cols-[minmax(0,1fr)_2.2em_4.6em] items-baseline gap-x-[1.4em] border-b border-ink-900/15 py-[0.45em] text-[0.8em]"
            >
              <span className={i === 2 ? "font-semibold" : undefined}>{label}</span>
              <span className="figures text-center text-ink-700">{note}</span>
              <span className="figures relative text-right">
                {value}
                {i === 0 && (
                  <ScribbleCircle
                    className="absolute -inset-x-[0.8em] -inset-y-[0.5em] h-[calc(100%+1em)] w-[calc(100%+1.6em)]"
                    delay={0.8}
                  />
                )}
              </span>
            </div>
          ))}
        </div>
        <p
          className="mt-[1.1em] max-w-[78%] font-display text-[0.92em] italic leading-snug text-lamp-500"
          style={{ fontVariationSettings: '"SOFT" 100, "WONK" 1' }}
        >
          MD's letter on p. 3 says 550. Which one is true?
        </p>
      </div>
    </div>
  );
}

/**
 * The lit sheet: a statement page under a desk lamp, with an analyst's pen mark already on it.
 * The desk (paper) and the caption are separate flex rows, so they can never overlap.
 */
function LitPaper() {
  return (
    <aside
      aria-hidden
      className="relative hidden h-screen flex-col overflow-hidden border-r border-ink-700 bg-ink-950 lg:sticky lg:top-0 lg:col-span-7 lg:flex"
    >
      <div className="relative min-h-0 flex-1" style={{ containerType: "size" }}>
        {/* Keeps a 1:1.3 sheet that fits the desk in both directions. */}
        <div
          className="absolute left-[12%] top-[7%] aspect-[1/1.3]"
          style={{ width: "min(62cqw, calc(86cqh / 1.3))" }}
        >
          <div className="absolute inset-0 translate-x-[14%] translate-y-[-3%] rotate-[5deg] bg-paper-300 opacity-40" />
          <div className="absolute inset-0 -rotate-[3.5deg]">
            <StatementSheet />
          </div>
        </div>

        {/* Lamp falloff: the light pools upper-left and the rest of the desk sinks into the dark. */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(62% 58% at 34% 42%, transparent 0%, rgb(18 16 14 / 0.4) 55%, rgb(18 16 14 / 0.95) 100%)",
          }}
        />
        <div
          className="absolute inset-0 mix-blend-soft-light"
          style={{ background: "radial-gradient(38% 36% at 32% 32%, rgb(242 165 65 / 0.55), transparent 72%)" }}
        />
        {/* Fade the bottom of the desk into the caption row. */}
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-b from-transparent to-ink-950" />
      </div>

      <div className="relative z-10 shrink-0 px-10 pb-10 pt-4">
        <CatalogueLabel fig={0}>The reading room</CatalogueLabel>
        <p
          className="mt-4 max-w-2xl font-display text-3xl text-paper-100 xl:text-4xl"
          style={{ fontVariationSettings: '"opsz" 144, "SOFT" 50', fontWeight: 340 }}
        >
          Read less. Know more. <em className="display-wonk text-lamp-400">Trust every number.</em>
        </p>
      </div>
    </aside>
  );
}

const LoginScene = lazy(() => import("@/three/scenes/LoginScene"));

/** The live 3D sheet where WebGL is available; the illustrated sheet otherwise (and while it loads). */
function DeskSide() {
  const reduce = useReducedMotion() ?? false;
  const [webgl] = useState(hasWebGL);
  if (!webgl) return <LitPaper />;
  return (
    <aside aria-hidden className="relative hidden h-screen overflow-hidden border-r border-ink-700 bg-ink-950 lg:sticky lg:top-0 lg:col-span-7 lg:block">
      <Suspense fallback={<div className="absolute inset-0 bg-ink-950" />}>
        <LoginScene reducedMotion={reduce} />
      </Suspense>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-ink-950 via-ink-950/80 to-transparent px-10 pb-10 pt-24">
        <CatalogueLabel fig={0}>The reading room</CatalogueLabel>
        <p
          className="mt-4 max-w-2xl font-display text-3xl text-paper-100 xl:text-4xl"
          style={{ fontVariationSettings: '"opsz" 144, "SOFT" 50', fontWeight: 340 }}
        >
          Read less. Know more. <em className="display-wonk text-lamp-400">Trust every number.</em>
        </p>
      </div>
    </aside>
  );
}

export function AuthLayout({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-12">
      <DeskSide />
      <main className="relative z-10 flex flex-col px-6 py-8 sm:px-12 lg:col-span-5 lg:px-14 xl:px-20">
        <Wordmark />
        <div className="flex flex-1 flex-col justify-center py-12">
          <div className="w-full max-w-sm">{children}</div>
        </div>
        <div className="text-sm text-paper-500">{footer}</div>
      </main>
    </div>
  );
}
