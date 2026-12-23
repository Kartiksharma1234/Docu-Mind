import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { json, mockApi, renderRoute, signedIn } from "@/test/utils";

const ws = { id: "0b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b", name: "My Archive", created_at: "2026-11-16T10:00:00Z", document_count: 2 };
const v3 = { document_id: "a3", filename: "kestrel_msa_v3.pdf" };
const v4 = { document_id: "b4", filename: "kestrel_msa_v4.pdf" };
const unit = (text: string, number: string | null, ids: string[], page = 1) => ({ text, number, page, bbox: [57, 200, 500, 230], element_ids: ids });

describe("Compare", () => {
  beforeEach(() => signedIn());

  it("preselects the detected versions and shows word-level changes linked to both pages", async () => {
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`GET /api/v1/workspaces/${ws.id}/compare/pairs`]: () => json({ suggested: [[v3, v4]], documents: [v3, v4], default: [v3, v4] }),
      [`GET /api/v1/workspaces/${ws.id}/compare`]: (req) => {
        const q = new URL(req.url).searchParams;
        expect([q.get("a"), q.get("b")]).toEqual(["a3", "b4"]);
        return json({
          a: v3, b: v4,
          counts: { modified: 1, removed: 1, added: 0, renumbered: 0, moved: 0, unchanged: 18 },
          changes: [
            {
              kind: "modified", similarity: 0.9, occurrences: 1,
              a: unit("7.1 The Client shall pay within thirty (30) days.", "7.1", ["x1"]),
              b: unit("7.1 The Client shall pay within forty-five (45) days.", "7.1", ["y1"]),
              diff: [
                { op: "equal", text: "The Client shall pay within" },
                { op: "delete", text: "thirty (30)" },
                { op: "insert", text: "forty-five (45)" },
                { op: "equal", text: "days." },
              ],
              numbers: [{ from: "30", to: "45" }],
            },
            { kind: "removed", similarity: 0, occurrences: 1, a: unit("7.3 The Provider may suspend…", "7.3", ["x3"]), b: null, diff: [], numbers: [] },
          ],
        });
      },
    });
    renderRoute("/compare");
    const cards = await screen.findAllByRole("article");
    expect(within(cards[0]!).getByLabelText("removed: thirty (30)")).toBeInTheDocument();
    expect(within(cards[0]!).getByLabelText("added: forty-five (45)")).toBeInTheDocument();
    expect(within(cards[0]!).getByRole("link", { name: "before p. 1" })).toHaveAttribute("href", "/library/a3?page=1&focus=x1");
    expect(within(cards[0]!).getByRole("link", { name: "after p. 1" })).toHaveAttribute("href", "/library/b4?page=1&focus=y1");
    expect(within(cards[1]!).getByText("Removed")).toBeInTheDocument();
    expect(screen.getByLabelText("Before")).toHaveValue("a3");
  });
});

describe("Simulate", () => {
  beforeEach(() => signedIn());

  it("sends the slider values and draws projections hatched with their formulas", async () => {
    const bodies: unknown[] = [];
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`POST /api/v1/workspaces/${ws.id}/whatif`]: async (req) => {
        const body = (await req.json()) as { growth: string; years: number };
        bodies.push(body);
        const g = Number(body.growth);
        return json({
          base: { period: "FY2024-25", value: "500.00", display: "₹500 crore", sources: [] },
          assumptions: { growth: `${(g * 100).toFixed(1)}%`, margin: "10.9%", margin_source: "latest computed net margin" },
          history: [{ period: "FY2024-25", value: "500.00", display: "₹500 crore" }],
          projection: [
            {
              period: "FY2025-26", revenue: (500 * (1 + g)).toFixed(2), revenue_display: `₹${(500 * (1 + g)).toFixed(0)} crore`,
              revenue_formula: `500.00 × (1 + ${body.growth})^1`, profit: null, profit_display: null, profit_formula: null,
            },
          ],
        });
      },
    });
    const view = renderRoute("/simulate");
    expect(await screen.findByText("₹560 crore", { selector: "p" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Revenue growth per year/), { target: { value: "20" } });
    await waitFor(() => expect(screen.getByText("₹600 crore", { selector: "p" })).toBeInTheDocument());
    expect(bodies.at(-1)).toMatchObject({ growth: "0.2000", years: 3, margin: null });
    expect(view.container.querySelectorAll("path[fill^='url(#']")).toHaveLength(1);
    expect(screen.getAllByText("500.00 × (1 + 0.2000)^1").length).toBeGreaterThan(0);
  });
});

describe("Brief", () => {
  beforeEach(() => signedIn());

  const brief = (narrative: Record<string, unknown>) => ({
    workspace: "My Archive",
    generated_at: "2026-11-17T10:00:00Z",
    corpus: { documents: 2, pages: 8, by_type: { contract: 2 }, pending: 0, failed: 0 },
    items: [
      {
        n: 1, section: "changes", text: "Clause 7.1: “thirty (30)” → “forty-five (45)”.",
        refs: [
          { document_id: "a3", filename: "v3.pdf", page: 1, bbox: [1, 2, 3, 4], element_id: "x1", value: "", raw: "", context: "", source: "text", side: "before" },
          { document_id: "b4", filename: "v4.pdf", page: 1, bbox: [1, 2, 3, 4], element_id: "y1", value: "", raw: "", context: "", source: "text", side: "after" },
        ],
      },
    ],
    sections: { figures: [], attention: [] },
    verification: { contradictions: 0, corroborations: 0, totals_checked: 0, totals_failed: 0 },
    changes: [{ a: v3, b: v4, counts: { modified: 1, removed: 0, added: 0 }, items: [1] }],
    caveats: [],
    narrative,
  });

  it("lists sourced lines and only asks for a written summary on request", async () => {
    const seen: string[] = [];
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`GET /api/v1/workspaces/${ws.id}/brief`]: (req) => {
        const n = new URL(req.url).searchParams.get("narrative")!;
        seen.push(n);
        return json(
          brief(
            n === "true"
              ? { status: "complete", text: "This brief covers 4 documents (11 pages): 1 annual report. Headline figures: revenue [1].", message: null }
              : { status: "not_requested", text: null, message: null },
          ),
        );
      },
    });
    renderRoute("/brief");
    expect(await screen.findByText(/Clause 7\.1: “thirty \(30\)” → “forty-five \(45\)”/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "before p.1" })).toHaveAttribute("href", "/library/a3?page=1&focus=x1");
    expect(screen.getByText(/nothing in it is generated/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Write summary" }));
    expect(await screen.findByText(/This brief covers 4 documents/)).toBeInTheDocument();
    expect(seen).toEqual(["false", "true"]);
  });
});
