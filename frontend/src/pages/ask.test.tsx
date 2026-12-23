import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockApi, renderRoute, signedIn } from "@/test/utils";

const ws = { id: "0b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b", name: "My Archive", created_at: "2026-11-16T10:00:00Z", document_count: 1 };
const status = (_configured?: boolean) => ({ embedding_model: "BAAI/bge-small-en-v1.5", embeddings_enabled: true });
const base = {
  "GET /api/v1/workspaces": () => json({ items: [ws] }),
  [`GET /api/v1/workspaces/${ws.id}/conversations`]: () => json({ items: [] }),
};

function sse(events: [string, unknown][]): Response {
  const body = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

describe("Ask", () => {
  beforeEach(() => signedIn());

  it("is ready to ask without any key and says how answers are made", async () => {
    mockApi({ ...base, "GET /api/v1/ai/status": () => json(status()) });
    renderRoute("/ask");
    expect(await screen.findByText(/Answers are quoted from your documents/)).toBeInTheDocument();
    expect(screen.getByLabelText("Your question")).not.toBeDisabled();
  });

  it("evidence search links each passage to its page with the elements to light", async () => {
    mockApi({
      ...base,
      "GET /api/v1/ai/status": () => json(status(false)),
      [`GET /api/v1/workspaces/${ws.id}/search`]: (req) => {
        expect(new URL(req.url).searchParams.get("q")).toBe("dividend");
        return json({
          query: "dividend",
          items: [
            {
              chunk_id: "c1", document_id: "d1", filename: "aranya.pdf", page: 4, page_start: 4, page_end: 4,
              text: "The Board recommends a final dividend of ₹3.50 per share.", score: 0.03, keyword_score: 2.1, cosine: 0.71,
              spans: [{ element_id: "e9", page: 4, bbox: [57, 300, 520, 330], kind: "text" }],
            },
          ],
        });
      },
    });
    renderRoute("/ask");
    await userEvent.click(await screen.findByRole("tab", { name: "Evidence search" }));
    await userEvent.type(screen.getByLabelText("Search your documents"), "dividend{Enter}");
    const link = await screen.findByRole("link", { name: /aranya\.pdf/ });
    expect(link).toHaveAttribute("href", "/library/d1?page=4&focus=e9");
    expect(screen.getByText(/meaning 0\.71/)).toBeInTheDocument();
  });

  it("streams an answer and turns its markers into links to the cited page", async () => {
    const citation = {
      n: 1, document_id: "d1", filename: "kestrel_msa_v4.pdf", page: 1, bbox: [57, 200, 500, 230],
      element_ids: ["e1", "e2"], quote: "7.1 The Client shall pay all undisputed invoices within forty-five (45) days",
    };
    mockApi({
      ...base,
      "GET /api/v1/ai/status": () => json(status(true)),
      [`POST /api/v1/workspaces/${ws.id}/ask`]: () =>
        sse([
          ["meta", { conversation_id: "conv1" }],
          ["sources", { sources: [{ n: 1, filename: "kestrel_msa_v4.pdf", page: 1, document_id: "d1" }] }],
          ["token", { text: "Forty-five days " }],
          ["token", { text: "[S1]." }],
          ["done", { message_id: "m2", content: "Forty-five days [1].", status: "complete", citations: [citation] }],
        ]),
      [`GET /api/v1/workspaces/${ws.id}/conversations/conv1`]: () =>
        json({
          conversation: { id: "conv1", title: "Payment terms?", created_at: "2026-11-17T10:00:00Z", updated_at: "2026-11-17T10:00:00Z" },
          items: [
            { id: "m1", role: "user", content: "Payment terms?", status: "complete", citations: null, created_at: "2026-11-17T10:00:00Z" },
            { id: "m2", role: "assistant", content: "Forty-five days [1].", status: "complete", citations: [citation], created_at: "2026-11-17T10:00:01Z" },
          ],
        }),
    });
    renderRoute("/ask");
    const input = await screen.findByLabelText("Your question");
    await waitFor(() => expect(input).not.toBeDisabled());
    await userEvent.type(input, "Payment terms?{Enter}");
    const marker = await screen.findByRole("link", { name: "Source 1: kestrel_msa_v4.pdf, page 1" });
    expect(marker).toHaveAttribute("href", "/library/d1?page=1&focus=e1,e2");
    // Each turn shows once, even after the saved history replaces the live stream.
    await waitFor(() => expect(screen.getAllByText("Payment terms?", { selector: "p" })).toHaveLength(1));
  });

  it("shows the honest refusal when the documents don't hold the answer", async () => {
    mockApi({
      ...base,
      "GET /api/v1/ai/status": () => json(status(true)),
      [`POST /api/v1/workspaces/${ws.id}/ask`]: () =>
        sse([
          ["meta", { conversation_id: "conv2" }],
          ["sources", { sources: [] }],
          ["done", { message_id: "m9", content: "I couldn't find enough evidence in your documents to answer that.", status: "insufficient", citations: [] }],
        ]),
      [`GET /api/v1/workspaces/${ws.id}/conversations/conv2`]: () =>
        json({
          conversation: { id: "conv2", title: "Who won the world cup?", created_at: "2026-11-17T10:00:00Z", updated_at: "2026-11-17T10:00:00Z" },
          items: [
            { id: "m8", role: "user", content: "Who won the world cup?", status: "complete", citations: null, created_at: "2026-11-17T10:00:00Z" },
            {
              id: "m9", role: "assistant", content: "I couldn't find enough evidence in your documents to answer that.",
              status: "insufficient", citations: [], created_at: "2026-11-17T10:00:01Z",
            },
          ],
        }),
    });
    renderRoute("/ask");
    const input = await screen.findByLabelText("Your question");
    await waitFor(() => expect(input).not.toBeDisabled());
    await userEvent.type(input, "Who won the world cup?{Enter}");
    expect(await screen.findByText("Not in the documents")).toBeInTheDocument();
  });
});

describe("Citation landing in the viewer", () => {
  beforeEach(() => signedIn());

  it("opens on the cited page with the cited elements lit", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:page", revokeObjectURL: () => {} }));
    mockApi({
      "GET /api/v1/documents/d1": () =>
        json({
          id: "d1", workspace_id: ws.id, filename: "kestrel_msa_v4.pdf", pages: 2, status: "ready", progress: 100,
          doc_type_guess: "contract", error: null, created_at: "2026-11-17T10:00:00Z", mime_type: "application/pdf",
          size_bytes: 1000, warnings: null, finished_at: null,
          page_list: [1, 2].map((n) => ({ page_no: n, width: 595, height: 842, has_text_layer: true, ocr_applied: false })),
          counts: { text: 3, chunks: 2 },
        }),
      "GET /api/v1/documents/d1/pages/2/elements": () =>
        json({
          page_no: 2, width: 595, height: 842,
          items: [
            { id: "e7", page_no: 2, seq: 0, kind: "text", text: "8.1 liability twelve (12) months", bbox: [57, 100, 500, 130], data: null, source: "text_layer" },
            { id: "e8", page_no: 2, seq: 1, kind: "text", text: "8.2 indirect loss", bbox: [57, 140, 500, 170], data: null, source: "text_layer" },
          ],
        }),
      "GET /api/v1/documents/d1/pages/2/image": () => new Response(new Blob(["png"], { type: "image/png" })),
    });
    renderRoute("/library/d1?page=2&focus=e7");
    expect(await screen.findByRole("button", { name: "Previous page" })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll("rect[data-cited]")).toHaveLength(1));
    expect(screen.getByText(/the passage you followed here/)).toBeInTheDocument();
    expect(screen.getByText("8.1 liability twelve (12) months")).toBeInTheDocument();
  });
});
