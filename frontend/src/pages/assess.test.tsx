import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { json, mockApi, renderRoute, signedIn } from "@/test/utils";

const ws = { id: "0b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b", name: "My Archive", created_at: "2026-11-16T10:00:00Z", document_count: 3 };
const q = (n: number, marks: number, bloom: string, topic: string, higher: boolean) => ({
  id: `p2:${n}`, document_id: "p2", filename: "corporate_accounting_paper_ii.pdf", number: n, text: `Question ${n} text about ${topic}.`,
  marks, page: 1, element_ids: [`e${n}`], bbox: [1, 2, 3, 4], bloom, higher_order: higher, topic, minutes: (marks * 3.3).toFixed(1),
  evidence: { document_id: "r1", filename: "aranya_annual_report.pdf", page: 3, element_ids: ["x1"], quote: "…" }, generated: false, position: null,
});
const bank = {
  papers: [{ document_id: "p2", filename: "corporate_accounting_paper_ii.pdf", title: "Paper II", minutes: 180, max_marks: 55 }],
  questions: [q(1, 2, "remember", "Growth", false), q(2, 6, "evaluate", "Contracts & terms", true)],
  summary: { questions: 2, marks: 8, grounded: 2, bloom: { remember: 1, understand: 0, apply: 0, analyse: 0, evaluate: 1, create: 0 }, topics: { Growth: 1, "Contracts & terms": 1 }, higher_order_marks: 6 },
  bloom_levels: ["remember", "understand", "apply", "analyse", "evaluate", "create"],
};

describe("Assess", () => {
  beforeEach(() => signedIn());

  it("lists the bank with levels and where each answer lives", async () => {
    mockApi({ "GET /api/v1/workspaces": () => json({ items: [ws] }), [`GET /api/v1/workspaces/${ws.id}/assessment`]: () => json(bank) });
    renderRoute("/assess");
    const row = (await screen.findByText("Question 2 text about Contracts & terms.")).closest("tr")!;
    expect(within(row).getByText("Evaluate")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: /aranya_annual_report p\. 3/ })).toHaveAttribute("href", "/library/r1?page=3&focus=x1");
    expect(screen.getByText("75%")).toBeInTheDocument(); // 6 of 8 marks are higher-order
  });

  it("sends the constraints (with pinned questions) and prints the solved paper", async () => {
    let sent: Record<string, unknown> | null = null;
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`GET /api/v1/workspaces/${ws.id}/assessment`]: () => json(bank),
      [`POST /api/v1/workspaces/${ws.id}/paper`]: async (req) => {
        sent = (await req.json()) as Record<string, unknown>;
        return json({
          title: "Mid-term test", status: "optimal", message: null, relax: [],
          questions: [{ ...q(2, 6, "evaluate", "Contracts & terms", true), position: 1 }],
          totals: { marks: 6, minutes: 20, questions: 1, topics: ["Contracts & terms"], higher_order_pct: 100, grounded: 1, bloom: {} },
        });
      },
    });
    renderRoute("/assess");
    const row = (await screen.findByText("Question 2 text about Contracts & terms.")).closest("tr")!;
    await userEvent.selectOptions(within(row).getByRole("combobox"), "include");
    await userEvent.click(screen.getByRole("tab", { name: "Build a paper" }));
    expect(screen.getByRole("button", { name: /Draft new questions/ })).not.toBeDisabled(); // no key needed
    await userEvent.click(screen.getByRole("button", { name: "Build paper" }));
    expect(await screen.findByText("Optimal")).toBeInTheDocument();
    expect(sent).toMatchObject({ target_marks: 25, max_minutes: 90, include: ["p2:2"], required_topics: ["Contracts & terms", "Growth"] });
    expect(screen.getByRole("link", { name: "aranya_annual_report.pdf p. 3" })).toBeInTheDocument(); // marking guide
  });

  it("shows which constraint to relax when no paper fits", async () => {
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [ws] }),
      [`GET /api/v1/workspaces/${ws.id}/assessment`]: () => json(bank),
      [`POST /api/v1/workspaces/${ws.id}/paper`]: () =>
        json({ title: "x", status: "infeasible", message: "No paper fits all the constraints. Relaxing the time limit would make one possible.", questions: [], relax: ["time"] }),
    });
    renderRoute("/assess");
    await userEvent.click(await screen.findByRole("tab", { name: "Build a paper" }));
    await userEvent.click(screen.getByRole("button", { name: "Build paper" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Relaxing the time limit");
  });
});
