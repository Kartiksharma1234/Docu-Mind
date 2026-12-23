import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { useActiveWorkspace } from "@/features/library/queries";
import { evidenceHref, useGraph, type GraphData, type GraphEdge, type GraphNode } from "@/features/phase6/api";
import { CatalogueLabel, Rule } from "@/components/ui/Catalogue";
import { Skeleton } from "@/components/ui/Skeleton";

const W = 900;
const H = 560;

/** Fills validated against the dark surface (dataviz validator: CVD ΔE ≥ 16, normal ΔE ≥ 21). Documents are hollow. */
const KIND: Record<string, { label: string; fill: string; stroke: string }> = {
  document: { label: "Document", fill: "none", stroke: "#CFC5B3" },
  organization: { label: "Organisation", fill: "#F2A541", stroke: "#12100E" },
  person: { label: "Person", fill: "#6F8FA6", stroke: "#12100E" },
  finding: { label: "Contradiction", fill: "#D9452B", stroke: "#12100E" },
};

function Shape({ kind, r, active }: { kind: string; r: number; active?: boolean }) {
  const k = KIND[kind] ?? KIND.document!;
  const common = { fill: k.fill, stroke: active ? "#F6BD6B" : k.stroke, strokeWidth: kind === "document" ? 1.6 : 2 };
  if (kind === "document") return <rect x={-r} y={-r * 1.25} width={r * 2} height={r * 2.5} {...common} />;
  if (kind === "person") return <path d={`M0,${-r * 1.25} L${r * 1.25},0 L0,${r * 1.25} L${-r * 1.25},0 Z`} {...common} />;
  if (kind === "finding") return <path d={`M0,${-r * 1.3} L${r * 1.2},${r} L${-r * 1.2},${r} Z`} {...common} />;
  return <circle r={r} {...common} />;
}

/** Seeded force layout: deterministic, so the same archive always draws the same map. */
function layout(data: GraphData) {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pos = new Map(data.nodes.map((n) => [n.id, { x: W / 2 + (rand() - 0.5) * W * 0.6, y: H / 2 + (rand() - 0.5) * H * 0.6, vx: 0, vy: 0 }]));
  const links = data.edges.filter((e) => pos.has(e.source) && pos.has(e.target));
  for (let it = 0; it < 360; it++) {
    const alpha = 1 - it / 360;
    const arr = [...pos.values()];
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = arr[i]!, b = arr[j]!;
        const dx = a.x - b.x || 0.01, dy = a.y - b.y || 0.01;
        const d2 = dx * dx + dy * dy;
        const f = (5200 / d2) * alpha;
        a.vx += dx * f * 0.02; a.vy += dy * f * 0.02;
        b.vx -= dx * f * 0.02; b.vy -= dy * f * 0.02;
      }
    }
    for (const e of links) {
      const a = pos.get(e.source)!, b = pos.get(e.target)!;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - 140) / d) * 0.06 * alpha;
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const p of pos.values()) {
      p.vx += (W / 2 - p.x) * 0.004 * alpha; p.vy += (H / 2 - p.y) * 0.006 * alpha;
      p.x = Math.min(W - 70, Math.max(70, p.x + p.vx)); p.y = Math.min(H - 40, Math.max(40, p.y + p.vy));
      p.vx *= 0.6; p.vy *= 0.6;
    }
  }
  return pos;
}

function short(label: string, n = 26) {
  return label.length > n ? `${label.slice(0, n - 1)}…` : label;
}

function Connections({ node, data }: { node: GraphNode; data: GraphData }) {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const edges = data.edges.filter((e) => e.source === node.id || e.target === node.id);
  return (
    <div>
      <p className="catalogue text-[10px] text-paper-500">{KIND[node.kind]?.label ?? node.kind}</p>
      <p className="mt-1 font-display text-2xl leading-tight text-paper-100">{node.label}</p>
      {node.summary && <p className="mt-2 text-sm leading-6 text-paper-300">{node.summary}</p>}
      {node.document_id && (
        <Link to={`/library/${node.document_id}`} className="catalogue mt-2 inline-block text-lamp-300 hover:underline">
          Open document
        </Link>
      )}
      <ul className="mt-4 space-y-3">
        {edges.map((e, i) => {
          const other = byId.get(e.source === node.id ? e.target : e.source);
          const outgoing = e.source === node.id;
          return (
            <li key={i} className="border-t border-ink-800 pt-2.5 text-sm">
              <p className="text-paper-300">
                {outgoing ? (
                  <>
                    <span className="text-paper-500">{e.label}</span> {other?.label}
                  </>
                ) : (
                  <>
                    {other?.label} <span className="text-paper-500">· {e.label.toLowerCase()}</span>
                  </>
                )}
              </p>
              {e.evidence.slice(0, 3).map((ev, j) => (
                <Link key={j} to={evidenceHref(ev)} className="mt-1 block text-[12px] leading-5 text-paper-500 hover:text-lamp-300" data-cursor="open">
                  <span className="figures text-paper-300">p. {ev.page}</span> {ev.filename} — “{short(ev.text, 90)}”
                </Link>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function EdgeList({ data }: { data: GraphData }) {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Every relationship in the knowledge graph with its source page</caption>
      <thead>
        <tr className="catalogue border-b border-ink-700 text-left text-[10px] text-paper-500">
          <th className="py-2 font-normal">From</th>
          <th className="py-2 font-normal">Relation</th>
          <th className="py-2 font-normal">To</th>
          <th className="py-2 text-right font-normal">Source</th>
        </tr>
      </thead>
      <tbody>
        {data.edges.map((e: GraphEdge, i) => (
          <tr key={i} className="border-b border-ink-800 align-top">
            <td className="py-2 pr-2 text-paper-100">{byId.get(e.source)?.label}</td>
            <td className="py-2 pr-2 text-paper-500">{e.label}</td>
            <td className="py-2 pr-2 text-paper-100">{byId.get(e.target)?.label}</td>
            <td className="figures py-2 text-right">
              {e.evidence[0] ? (
                <Link to={evidenceHref(e.evidence[0])} className="text-lamp-300 hover:underline">
                  p. {e.evidence[0].page}
                </Link>
              ) : (
                <span className="text-paper-500">—</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function GraphPage() {
  const { workspace } = useActiveWorkspace();
  const { data, isLoading, error } = useGraph(workspace?.id);
  const [selected, setSelected] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<number | null>(null);
  const [view, setView] = useState<"map" | "list">("map");
  const pos = useMemo(() => (data ? layout(data) : null), [data]);
  const node = data?.nodes.find((n) => n.id === selected) ?? null;
  const linked = new Set(
    selected ? data?.edges.flatMap((e) => (e.source === selected || e.target === selected ? [e.source, e.target] : [])) : [],
  );

  return (
    <section className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-7">
        <div>
          <CatalogueLabel fig={10}>Knowledge graph · who, what and where</CatalogueLabel>
          <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">How it all connects</h1>
          <p className="mt-4 max-w-xl text-paper-300">
            Companies, people, documents and contradictions, linked by what the pages say: who is party to which contract, who
            signed what, which draft replaced which. Every link opens the page it came from.
          </p>
        </div>
        <div className="flex gap-1" role="tablist" aria-label="View">
          {(["map", "list"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn("catalogue border px-3 py-2", view === v ? "border-lamp-400/70 text-paper-100" : "border-ink-700 text-paper-500 hover:text-paper-100")}
            >
              {v === "map" ? "Map" : "List"}
            </button>
          ))}
        </div>
      </header>
      <Rule strong />

      {isLoading ? (
        <Skeleton className="mt-8 h-[28rem]" />
      ) : error || !data || !pos ? (
        <p role="alert" className="mt-8 border-l-2 border-signal-500 py-3 pl-4 text-signal-400">The graph couldn't be built.</p>
      ) : data.edges.length === 0 ? (
        <p className="mt-10 font-display text-2xl italic text-paper-300">No connections yet. Bring contracts, reports or letters that name the parties.</p>
      ) : view === "list" ? (
        <div className="mt-8 overflow-x-auto">
          <EdgeList data={data} />
        </div>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-8">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Knowledge graph with ${data.nodes.length} nodes and ${data.edges.length} links. Use the List view for a readable table.`}>
              {data.edges.map((e, i) => {
                const a = pos.get(e.source), b = pos.get(e.target);
                if (!a || !b) return null;
                const lit = selected && (e.source === selected || e.target === selected);
                return (
                  <g key={i} onPointerEnter={() => setHoverEdge(i)} onPointerLeave={() => setHoverEdge(null)}>
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={12} />
                    <line
                      x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                      stroke={e.rel === "claims" || e.rel === "reports" ? "#D9452B" : "#EFE8DA"}
                      strokeOpacity={lit ? 0.85 : selected ? 0.08 : 0.28}
                      strokeWidth={lit ? 1.6 : 1}
                      strokeDasharray={e.rel === "version_of" ? "4 4" : undefined}
                    />
                    {(hoverEdge === i || lit) && (
                      <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 5} textAnchor="middle" className="fill-paper-300 font-mono text-[10px]">
                        {e.label}
                      </text>
                    )}
                  </g>
                );
              })}
              {data.nodes.map((n) => {
                const p = pos.get(n.id)!;
                const dim = selected && n.id !== selected && !linked.has(n.id);
                const r = n.kind === "document" ? 8 : 7 + Math.min(n.degree, 6);
                return (
                  <g
                    key={n.id}
                    transform={`translate(${p.x},${p.y})`}
                    opacity={dim ? 0.25 : 1}
                    onClick={() => setSelected(n.id === selected ? null : n.id)}
                    className="cursor-pointer"
                    data-cursor="open"
                    role="button"
                    aria-label={`${KIND[n.kind]?.label ?? n.kind}: ${n.label}`}
                  >
                    <circle r={r + 14} fill="transparent" />
                    <Shape kind={n.kind} r={r} active={n.id === selected} />
                    {n.flagged && <circle cx={r + 4} cy={-r - 4} r={3.5} fill="#D9452B"><title>Contains quarantined text</title></circle>}
                    <text y={r + 16} textAnchor="middle" className="fill-paper-100 text-[11px]" style={{ paintOrder: "stroke", stroke: "#12100E", strokeWidth: 3 }}>
                      {short(n.label)}
                    </text>
                  </g>
                );
              })}
            </svg>
            <ul className="catalogue mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[10px] text-paper-500" aria-label="Legend">
              {Object.entries(KIND).map(([k, v]) => (
                <li key={k} className="flex items-center gap-1.5">
                  <svg width="14" height="14" viewBox="-8 -8 16 16" aria-hidden>
                    <Shape kind={k} r={5} />
                  </svg>
                  {v.label}
                </li>
              ))}
              <li className="flex items-center gap-1.5">
                <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" stroke="#EFE8DA" strokeDasharray="4 3" /></svg>
                Newer version
              </li>
            </ul>
          </div>
          <aside className="min-w-0 lg:col-span-4" aria-live="polite">
            {node ? (
              <Connections node={node} data={data} />
            ) : (
              <p className="text-sm leading-6 text-paper-500">
                Select a company, person, document or contradiction to see its connections and the pages that establish them.
              </p>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
