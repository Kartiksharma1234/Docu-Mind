import { useMutation, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type S = components["schemas"];
export type CompareResult = S["CompareOut"];
export type Change = S["ChangeOut"];
export type UnitRef = S["UnitRef"];
export type WhatIf = S["WhatIfOut"];
export type Brief = S["BriefOut"];
export type BriefItem = S["BriefItem"];

export function useComparePairs(ws: string | undefined) {
  return useQuery({
    queryKey: ["workspaces", ws ?? "none", "compare", "pairs"],
    enabled: Boolean(ws),
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/workspaces/{workspace_id}/compare/pairs", { params: { path: { workspace_id: ws! } } })),
  });
}

export function useCompare(ws: string | undefined, a: string | null, b: string | null) {
  return useQuery({
    queryKey: ["workspaces", ws ?? "none", "compare", a, b],
    enabled: Boolean(ws && a && b && a !== b),
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/workspaces/{workspace_id}/compare", {
          params: { path: { workspace_id: ws! }, query: { a: a!, b: b! } },
        }),
      ),
  });
}

export function useWhatIf(ws: string | undefined) {
  return useMutation({
    mutationFn: async (body: { growth: string; years: number; margin?: string | null }) =>
      unwrap(
        await api.POST("/api/v1/workspaces/{workspace_id}/whatif", {
          params: { path: { workspace_id: ws! } },
          body: { growth: body.growth, years: body.years, margin: body.margin ?? null },
        }),
      ),
  });
}

export function useBrief(ws: string | undefined, narrative: boolean) {
  return useQuery({
    queryKey: ["workspaces", ws ?? "none", "brief", narrative],
    enabled: Boolean(ws),
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/workspaces/{workspace_id}/brief", {
          params: { path: { workspace_id: ws! }, query: { narrative } },
        }),
      ),
  });
}

/** Viewer link for one side of a compare change. */
export function unitHref(documentId: string, u: UnitRef) {
  const focus = u.element_ids.length ? `&focus=${u.element_ids.join(",")}` : "";
  return `/library/${documentId}?page=${u.page}${focus}`;
}
