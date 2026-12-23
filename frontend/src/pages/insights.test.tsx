import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { json, mockApi, renderRoute, signedIn } from "@/test/utils";

const ws = { id: "0b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b", name: "My Archive", created_at: "2026-11-16T10:00:00Z", document_count: 1 };
const ref = (page: number, value: string, side: string, comparator = "eq") => ({
  fact_id: `f${page}`, document_id: "d1", filename: "aranya.pdf", page, bbox: [339, 186, 389, 200], element_id: `e${page}`,
  value, comparator, raw: value, context: "…", source: page === 2 ? "text" : "table", side,
});

describe("Verify", () => {
  beforeEach(() => signedIn());

  it("shows each contradiction with the claim's bound and links straight to the printed figure", async () => {
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`GET /api/v1/workspaces/${ws.id}/verify`]: () =>
        json({
          findings: [
            {
              kind: "contradiction", metric_key: "revenue", metric_label: "Revenue from operations", period: "FY2024-25",
              severity: 0.091, summary: "aranya.pdf p. 2 says revenue from operations was above ₹550 crore; …",
              facts: [ref(2, "₹550 crore", "claim", "gt"), ref(5, "₹500 crore", "reported")],
              computed: { claimed: "above ₹550 crore", reported: "₹500 crore", gap: "₹50 crore", gap_percent: "9.1%" },
            },
          ],
          agreements: 12,
          arithmetic_checked: 6,
          metrics: [
            { metric_key: "revenue", metric_label: "Revenue from operations", cells: { d1: "conflict" } },
            { metric_key: "finance_costs", metric_label: "Finance costs", cells: { d1: "agree" } },
          ],
          documents: [{ document_id: "d1", filename: "aranya.pdf" }],
        }),
    });
    renderRoute("/verify");
    const card = await screen.findByRole("article");
    expect(within(card).getByText("Δ ₹50 crore · 9.1%")).toBeInTheDocument();
    const claim = within(card).getAllByRole("link")[0]!;
    expect(claim).toHaveTextContent("above ₹550 crore");
    expect(claim).toHaveAttribute("href", "/library/d1?page=2&focus=e2&box=339.0,186.0,389.0,200.0");
    expect(screen.getByText("6 / 6")).toBeInTheDocument();
    // Heatmap states are words and icons, not colour alone.
    const table = screen.getByRole("table");
    expect(within(table).getByTitle("Revenue from operations: Conflict")).toBeInTheDocument();
    expect(within(table).getByTitle("Finance costs: Agrees")).toBeInTheDocument();
  });
});

describe("Analyse", () => {
  beforeEach(() => signedIn());

  it("draws series from cited facts, shows computed CAGR, and has a table view with source links", async () => {
    const points = [
      ["FY2022-23", "446.00"], ["FY2023-24", "471.20"], ["FY2024-25", "500.00"],
    ].map(([period, value]) => ({
      period, value, display: `₹${value} crore`, disputed: false,
      sources: [{ ...ref(3, `₹${value} crore`, "reported"), side: null }],
    }));
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`GET /api/v1/workspaces/${ws.id}/analytics`]: () =>
        json({
          series: [
            {
              metric_key: "revenue", label: "Revenue from operations", kind: "amount", unit: "crore", currency: "INR", points,
              yoy: [{ period: "FY2024-25", value: "6.1%", formula: "500.00 / 471.20 − 1" }],
              cagr: { value: "5.9%", formula: "(500.00 / 446.00)^(1/2) − 1", from_: "FY2022-23", to: "FY2024-25", years: 2 },
            },
          ],
          net_margin: [],
          fact_count: 9,
        }),
    });
    renderRoute("/analyse");
    expect((await screen.findAllByText("5.9%")).length).toBe(2); // headline tile + under the chart
    expect(screen.getByText("(500.00 / 446.00)^(1/2) − 1")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Revenue from operations: FY2022-23 ₹446.00 crore/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const links = screen.getAllByRole("link", { name: /aranya\.pdf p\. 3/ });
    expect(links[0]).toHaveAttribute("href", expect.stringContaining("/library/d1?page=3"));
  });

  it("says so when there is nothing to chart", async () => {
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`GET /api/v1/workspaces/${ws.id}/analytics`]: () => json({ series: [], net_margin: [], fact_count: 0 }),
    });
    renderRoute("/analyse");
    expect(await screen.findByText(/No figures reported across two or more periods yet/)).toBeInTheDocument();
  });
});
