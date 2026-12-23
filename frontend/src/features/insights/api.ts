import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type S = components["schemas"];
export type FactRef = S["FactRef"];
export type Finding = S["FindingOut"];
export type VerifyReport = S["VerifyOut"];
export type Analytics = S["AnalyticsOut"];
export type Series = S["SeriesOut"];

export function useVerify(ws: string | undefined) {
  return useQuery({
    queryKey: ["workspaces", ws ?? "none", "verify"],
    enabled: Boolean(ws),
    queryFn: async () => unwrap(await api.GET("/api/v1/workspaces/{workspace_id}/verify", { params: { path: { workspace_id: ws! } } })),
  });
}

export function useAnalytics(ws: string | undefined) {
  return useQuery({
    queryKey: ["workspaces", ws ?? "none", "analytics"],
    enabled: Boolean(ws),
    queryFn: async () => unwrap(await api.GET("/api/v1/workspaces/{workspace_id}/analytics", { params: { path: { workspace_id: ws! } } })),
  });
}

/** Open the viewer on a fact's page with the printed figure itself boxed. */
export function factHref(f: Pick<FactRef, "document_id" | "page" | "bbox" | "element_id">) {
  const focus = f.element_id ? `&focus=${f.element_id}` : "";
  const box = f.bbox.length === 4 && f.bbox[2]! > 0 ? `&box=${f.bbox.map((v) => v.toFixed(1)).join(",")}` : "";
  return `/library/${f.document_id}?page=${f.page}${focus}${box}`;
}
