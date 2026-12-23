import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type S = components["schemas"];
export type ShieldReport = S["ShieldReport"];
export type ShieldItem = S["ShieldItem"];
export type GraphData = S["GraphOut"];
export type GraphNode = S["GraphNode"];
export type GraphEdge = S["GraphEdge"];
export type AgentResult = S["AgentOut"];
export type AgentTools = S["AgentTools"];

const key = (ws: string | undefined, ...rest: string[]) => ["workspaces", ws ?? "none", ...rest];

export function useShield(ws: string | undefined) {
  return useQuery({
    queryKey: key(ws, "shield"),
    enabled: Boolean(ws),
    queryFn: async () => unwrap(await api.GET("/api/v1/workspaces/{workspace_id}/shield", { params: { path: { workspace_id: ws! } } })),
  });
}

export function useRescan(ws: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(await api.POST("/api/v1/workspaces/{workspace_id}/shield/scan", { params: { path: { workspace_id: ws! } } })),
    onSuccess: (data) => qc.setQueryData(key(ws, "shield"), data),
  });
}

export function useGraph(ws: string | undefined) {
  return useQuery({
    queryKey: key(ws, "graph"),
    enabled: Boolean(ws),
    queryFn: async () => unwrap(await api.GET("/api/v1/workspaces/{workspace_id}/graph", { params: { path: { workspace_id: ws! } } })),
  });
}

export function useAgentTools() {
  return useQuery({ queryKey: ["agent", "tools"], queryFn: async () => unwrap(await api.GET("/api/v1/agent/tools")) });
}

export function useAgent(ws: string | undefined) {
  return useMutation({
    mutationFn: async (task: string) =>
      unwrap(await api.POST("/api/v1/workspaces/{workspace_id}/agent", { params: { path: { workspace_id: ws! } }, body: { task } })),
  });
}

export function evidenceHref(e: { document_id: string; page: number; element_id?: string | null; element_ids?: string[] | null }) {
  const ids = e.element_ids?.length ? e.element_ids : e.element_id ? [e.element_id] : [];
  return `/library/${e.document_id}?page=${e.page}${ids.length ? `&focus=${ids.join(",")}` : ""}`;
}
