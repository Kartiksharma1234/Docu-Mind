import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useToasts } from "@/components/ui/Toast";
import { json, mockApi, renderRoute, signedIn } from "@/test/utils";

const workspace = { id: "0b8e6f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b", name: "My Archive", created_at: "2026-11-16T10:00:00Z", document_count: 0 };
const base = {
  workspace_id: workspace.id,
  error: null,
  created_at: "2026-11-17T10:00:00Z",
  mime_type: "application/pdf",
  size_bytes: 371588,
  warnings: null,
  finished_at: null,
};
const report = { ...base, id: "d1", filename: "aranya_annual_report.pdf", pages: 6, status: "ready", progress: 100, doc_type_guess: "annual report" };

describe("Archive accession", () => {
  beforeEach(() => {
    signedIn();
    useToasts.setState({ items: [] });
  });

  it("uploads a chosen file and shows the server's refusal for a duplicate", async () => {
    const { calls } = mockApi({
      "GET /api/v1/workspaces": () => json({ items: [workspace] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () => json({ items: [] }),
      // (jsdom can't build a real multipart body; multipart is checked against the live API in the browser QA.)
      [`POST /api/v1/workspaces/${workspace.id}/documents`]: () =>
        json({ error: { code: "duplicate_document", message: "This file is already in the archive as “a.pdf”.", details: null } }, 409),
    });
    renderRoute("/library");
    await screen.findByText("The archive is empty.");
    const file = new File(["%PDF-1.7"], "a.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText("Choose documents to upload"), file);
    expect(await screen.findByText("This file is already in the archive as “a.pdf”.")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("offers no demo documents and shows an upload being read", async () => {
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [workspace] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () =>
        json({ items: [{ ...report, status: "processing", progress: 40, pages: null, doc_type_guess: null }] }),
    });
    renderRoute("/library");
    expect((await screen.findAllByText("Reading 40%")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /demo/i })).not.toBeInTheDocument();
  });

  it("links each catalogued document to its viewer and flags warnings", async () => {
    mockApi({
      "GET /api/v1/workspaces": () => json({ items: [workspace] }),
      [`GET /api/v1/workspaces/${workspace.id}/documents`]: () =>
        json({ items: [{ ...report, warnings: ["Scanned page(s) 1 have no text layer and OCR (Tesseract) is not installed."] }] }),
    });
    renderRoute("/library");
    const link = await screen.findByRole("row", { name: /aranya_annual_report\.pdf/ });
    expect(link).toHaveAttribute("href", "/library/d1");
    expect(screen.getByLabelText("Read with warnings")).toBeInTheDocument();
  });
});

describe("Document viewer", () => {
  beforeEach(() => signedIn());

  it("draws located elements over the page and opens a table's cells", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:page", revokeObjectURL: () => {} }));
    mockApi({
      "GET /api/v1/documents/d1": () =>
        json({
          ...report,
          page_list: [{ page_no: 1, width: 595, height: 842, has_text_layer: true, ocr_applied: false }],
          counts: { heading: 1, table: 1, chunks: 2 },
        }),
      "GET /api/v1/documents/d1/pages/1/elements": () =>
        json({
          page_no: 1,
          width: 595,
          height: 842,
          items: [
            { id: "e1", page_no: 1, seq: 0, kind: "heading", text: "Statement of Profit and Loss", bbox: [57, 80, 300, 104], data: null, source: "text_layer" },
            {
              id: "e2", page_no: 1, seq: 1, kind: "table", text: "Particulars | FY25\nRevenue from operations | 500.00",
              bbox: [57, 130, 537, 400], data: { rows: [["Particulars", "FY25"], ["Revenue from operations", "500.00"]] }, source: "text_layer",
            },
          ],
        }),
      "GET /api/v1/documents/d1/pages/1/image": () => new Response(new Blob(["png"], { type: "image/png" })),
    });
    renderRoute("/library/d1");
    expect(await screen.findByRole("heading", { name: "aranya_annual_report.pdf" })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll("svg[aria-label^='Located elements'] rect")).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: /^Table · Particulars/ }));
    expect(await screen.findByRole("cell", { name: "500.00" })).toBeInTheDocument();
    expect(screen.getByText(/bbox 57\.0, 130\.0, 537\.0, 400\.0/)).toBeInTheDocument();

    // Hiding a kind removes its boxes from the page.
    fireEvent.click(screen.getByRole("button", { name: /Tables/ }));
    expect(document.querySelectorAll("svg[aria-label^='Located elements'] rect")).toHaveLength(1);
  });

  it("says plainly when a document isn't in the archive", async () => {
    mockApi({
      "GET /api/v1/documents/nope": () => json({ error: { code: "not_found", message: "Document not found.", details: null } }, 404),
    });
    renderRoute("/library/nope");
    expect(await screen.findByText("That document isn't in your archive.")).toBeInTheDocument();
  });
});
