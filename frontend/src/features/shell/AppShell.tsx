import { lazy, Suspense, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { NavLink, useLocation, useOutlet } from "react-router-dom";
import {
  Archive,
  ArrowsLeftRight,
  ChartLineUp,
  ChatCircleText,
  Exam,
  FileText,
  Graph,
  Robot,
  SealCheck,
  ShieldCheck,
  SignOut,
  Sliders,
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { AUTH_DISABLED } from "@/lib/auth-mode";
import { useAuthStore } from "@/lib/auth-store";
import { useUiStore } from "@/lib/ui-store";
import { cn } from "@/lib/cn";
import { firstName } from "@/lib/format";
import { signOut } from "@/features/auth/session";
import { useWorkspaces, useActiveWorkspace } from "@/features/library/queries";
import { CatalogueLabel } from "@/components/ui/Catalogue";
import { Wordmark } from "@/components/ui/Wordmark";
import { hasWebGL } from "@/three/quality";
import { useArchiveScene } from "@/three/scenes/archive-store";

const ArchiveScene = lazy(() => import("@/three/scenes/ArchiveScene"));

/** The shelf backdrop: desktop only, loaded after the shell paints, never blocking the table. */
function Backdrop() {
  const reduce = useReducedMotion() ?? false;
  const waiting = useArchiveScene((s) => s.waiting);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    if (!hasWebGL() || !desktop.matches) return;
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    const id = idle ? idle(() => setShow(true)) : window.setTimeout(() => setShow(true), 300);
    return () => window.clearTimeout(id);
  }, []);
  if (!show) return null;
  return (
    <div className="pointer-events-none fixed inset-0 -z-10 opacity-0 animate-[fadein_1.2s_ease-out_0.2s_forwards]">
      <Suspense fallback={null}>
        <ArchiveScene waiting={waiting} reducedMotion={reduce} />
      </Suspense>
    </div>
  );
}

interface NavEntry {
  to: string;
  label: string;
  icon: Icon;
}

/** The index of drawers. Each phase adds the rooms it builds. */
const NAV: NavEntry[] = [
  { to: "/library", label: "Archive", icon: Archive },
  { to: "/ask", label: "Ask", icon: ChatCircleText },
  { to: "/verify", label: "Verify", icon: SealCheck },
  { to: "/analyse", label: "Analyse", icon: ChartLineUp },
  { to: "/compare", label: "Compare", icon: ArrowsLeftRight },
  { to: "/simulate", label: "Simulate", icon: Sliders },
  { to: "/brief", label: "Brief", icon: FileText },
  { to: "/assess", label: "Assess", icon: Exam },
  { to: "/agent", label: "Agent", icon: Robot },
  { to: "/graph", label: "Graph", icon: Graph },
  { to: "/shield", label: "Shield", icon: ShieldCheck },
];

function WorkspacePicker() {
  const { data } = useWorkspaces();
  const { workspace } = useActiveWorkspace();
  const setActive = useUiStore((s) => s.setActiveWorkspace);
  if (!data || !workspace) return <div className="mt-2 h-6" />;
  return (
    <label className="mt-2 block">
      <span className="sr-only">Workspace</span>
      <select
        value={workspace.id}
        onChange={(e) => setActive(e.target.value)}
        className="w-full cursor-pointer appearance-none rounded border border-transparent bg-transparent py-1 font-display text-lg text-paper-100 hover:border-ink-700 focus:border-lamp-400"
      >
        {data.map((w) => (
          <option key={w.id} value={w.id} className="bg-ink-900 font-sans text-sm">
            {w.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function LampSwitch() {
  const on = useUiStore((s) => s.lamplight);
  const set = useUiStore((s) => s.setLamplight);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => set(!on)}
      className="group flex items-center gap-2 rounded text-paper-500 hover:text-paper-100"
    >
      <span
        className={cn(
          "h-2 w-2 rounded-full transition-[background-color,box-shadow] duration-300",
          on ? "bg-lamp-400 shadow-[0_0_10px_2px_rgb(242_165_65/0.5)]" : "bg-ink-700",
        )}
      />
      <span className="catalogue">Lamp {on ? "on" : "off"}</span>
    </button>
  );
}

function NavItems({ compact = false }: { compact?: boolean }) {
  return (
    <ul className={cn(compact ? "flex gap-3.5" : "space-y-1")}>
      {NAV.map(({ to, label, icon: IconCmp }, i) => (
        <li key={to}>
          <NavLink
            to={to}
            className={({ isActive }) =>
              cn(
                "group relative flex items-center gap-3 rounded py-1.5 transition-colors duration-200",
                isActive ? "text-paper-100" : "text-paper-500 hover:text-paper-100",
              )
            }
          >
            {({ isActive }) => (
              <>
                {!compact && <span className="figures w-6 text-xs text-paper-500">{String(i + 1).padStart(2, "0")}</span>}
                <IconCmp size={16} weight={isActive ? "fill" : "regular"} className={isActive ? "text-lamp-400" : undefined} />
                <span className={compact ? "sr-only" : "text-sm"}>{label}</span>
                {isActive && !compact && (
                  <motion.span layoutId="nav-mark" className="absolute -left-6 top-1/2 h-px w-3 bg-lamp-400" />
                )}
              </>
            )}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

export function AppShell() {
  const user = useAuthStore((s) => s.user);
  const location = useLocation();
  const outlet = useOutlet();
  const reduce = useReducedMotion();

  return (
    <div className="relative z-10 flex min-h-screen">
      <Backdrop />
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-ink-700 px-6 py-7 md:flex">
        <Wordmark />
        <p className="catalogue mt-2 text-paper-500">Document intelligence</p>

        <div className="mt-12">
          <CatalogueLabel>Workspace</CatalogueLabel>
          <WorkspacePicker />
        </div>

        <nav aria-label="Main" className="mt-10">
          <CatalogueLabel>Index</CatalogueLabel>
          <div className="mt-3">
            <NavItems />
          </div>
        </nav>

        <div className="mt-auto space-y-5 border-t border-ink-700 pt-5">
          <LampSwitch />
          {user && (
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-display text-base italic text-paper-100">{firstName(user.name)}</p>
                <p className="truncate text-xs text-paper-500">{AUTH_DISABLED ? "Local mode · sign-in off" : user.email}</p>
              </div>
              {!AUTH_DISABLED && <button
                onClick={() => void signOut()}
                className="rounded p-1.5 text-paper-500 hover:text-signal-400"
                aria-label="Sign out"
                title="Sign out"
              >
                <SignOut size={18} />
              </button>}
            </div>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-ink-700 px-4 py-3 md:hidden">
          <Wordmark />
          <nav aria-label="Main" className="ml-4 flex min-w-0 items-center gap-3.5 overflow-x-auto [scrollbar-width:none]">
            <NavItems compact />
            {!AUTH_DISABLED && (
              <button onClick={() => void signOut()} className="rounded p-1.5 text-paper-500" aria-label="Sign out">
                <SignOut size={18} />
              </button>
            )}
          </nav>
        </header>

        <main className="flex-1 px-4 py-8 sm:px-8 lg:px-14 lg:py-12">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              initial={reduce ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.32, ease: [0.22, 0.61, 0.36, 1] }}
            >
              {outlet}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
