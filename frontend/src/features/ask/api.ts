import { useQuery } from "@tanstack/react-query";
import { api, authedFetch, raiseForStatus, unwrap } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type S = components["schemas"];
export type SearchHit = S["SearchHit"];
export type Citation = S["CitationOut"];
export type ChatMessage = S["MessageOut"];
export type ConversationInfo = S["ConversationOut"];
export type AiStatus = S["AiStatus"];

export const askKeys = {
  status: ["ai", "status"] as const,
  conversations: (ws: string) => ["workspaces", ws, "conversations"] as const,
  conversation: (ws: string, id: string) => ["workspaces", ws, "conversations", id] as const,
  search: (ws: string, q: string) => ["workspaces", ws, "search", q] as const,
};

export function useAiStatus() {
  return useQuery({ queryKey: askKeys.status, queryFn: async () => unwrap(await api.GET("/api/v1/ai/status")), staleTime: 60_000 });
}

export function useConversations(ws: string | undefined) {
  return useQuery({
    queryKey: askKeys.conversations(ws ?? "none"),
    enabled: Boolean(ws),
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/workspaces/{workspace_id}/conversations", { params: { path: { workspace_id: ws! } } })).items,
  });
}

export function useConversation(ws: string | undefined, id: string | null) {
  return useQuery({
    queryKey: askKeys.conversation(ws ?? "none", id ?? "none"),
    enabled: Boolean(ws && id),
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/workspaces/{workspace_id}/conversations/{conversation_id}", {
          params: { path: { workspace_id: ws!, conversation_id: id! } },
        }),
      ),
  });
}

export function useSearch(ws: string | undefined, q: string) {
  return useQuery({
    queryKey: askKeys.search(ws ?? "none", q),
    enabled: Boolean(ws && q.trim()),
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/workspaces/{workspace_id}/search", {
          params: { path: { workspace_id: ws! }, query: { q, k: 8 } },
        }),
      ).items,
  });
}

export type AskEvent =
  | { event: "meta"; conversation_id: string }
  | { event: "sources"; sources: { n: number; filename: string; page: number; document_id: string }[] }
  | { event: "token"; text: string }
  | { event: "done"; message_id: string; content: string; status: ChatMessage["status"]; citations: Citation[] }
  | { event: "error"; code: string; message: string };

/** POST a question and yield server-sent events as they arrive. */
export async function* askStream(
  ws: string,
  question: string,
  conversationId: string | null,
  signal?: AbortSignal,
): AsyncGenerator<AskEvent> {
  const res = await raiseForStatus(
    await authedFetch(`/api/v1/workspaces/${ws}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ question, conversation_id: conversationId }),
      signal,
    }),
  );
  if (!res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let cut: number;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let name = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) name = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (data.length) yield { event: name, ...JSON.parse(data.join("\n")) } as AskEvent;
    }
  }
}

/** Where a citation opens: the document viewer on that page, with its elements lit. */
export function citationHref(c: { document_id: string; page: number; element_ids?: string[] }) {
  const focus = c.element_ids?.length ? `&focus=${c.element_ids.join(",")}` : "";
  return `/library/${c.document_id}?page=${c.page}${focus}`;
}
