import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, authedFetch, raiseForStatus, unwrap } from "@/lib/api/client";
import type { DocumentRecord, PageElements, Workspace } from "@/lib/api/types";
import { useUiStore } from "@/lib/ui-store";

export const libraryKeys = {
  workspaces: ["workspaces"] as const,
  documents: (workspaceId: string) => ["workspaces", workspaceId, "documents"] as const,
  document: (id: string) => ["documents", id] as const,
  elements: (id: string, page: number) => ["documents", id, "pages", page, "elements"] as const,
  image: (id: string, page: number, dpi: number) => ["documents", id, "pages", page, "image", dpi] as const,
};

/** While anything is still being read, poll so progress moves on screen. */
const POLL_MS = 1500;
const inFlight = (d: Pick<DocumentRecord, "status">) => d.status === "queued" || d.status === "processing";

export function useWorkspaces(enabled = true) {
  return useQuery({
    queryKey: libraryKeys.workspaces,
    enabled,
    queryFn: async () => unwrap(await api.GET("/api/v1/workspaces")).items,
  });
}

/** The selected workspace, falling back to the first one the user owns. */
export function useActiveWorkspace(enabled = true): { workspace: Workspace | null; isLoading: boolean; error: unknown } {
  const { data, isLoading, error } = useWorkspaces(enabled);
  const activeId = useUiStore((s) => s.activeWorkspaceId);
  const workspace = data?.find((w) => w.id === activeId) ?? data?.[0] ?? null;
  return { workspace, isLoading, error };
}

export function useDocuments(workspaceId: string | undefined) {
  return useQuery({
    queryKey: libraryKeys.documents(workspaceId ?? "none"),
    enabled: Boolean(workspaceId),
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/workspaces/{workspace_id}/documents", {
          params: { path: { workspace_id: workspaceId! } },
        }),
      ).items,
    refetchInterval: (q) => (q.state.data?.some(inFlight) ? POLL_MS : false),
  });
}

export function useDocument(id: string | undefined) {
  return useQuery({
    queryKey: libraryKeys.document(id ?? "none"),
    enabled: Boolean(id),
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/documents/{document_id}", { params: { path: { document_id: id! } } })),
    refetchInterval: (q) => (q.state.data && inFlight(q.state.data) ? POLL_MS : false),
  });
}

export function usePageElements(id: string | undefined, page: number, enabled = true) {
  return useQuery({
    queryKey: libraryKeys.elements(id ?? "none", page),
    enabled: Boolean(id) && enabled,
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/documents/{document_id}/pages/{page_no}/elements", {
          params: { path: { document_id: id!, page_no: page } },
        }),
      ) as PageElements, // bbox is a fixed 4-tuple; the generated type widens it to number[]
  });
}

/** A rendered page as an object URL (the endpoint needs the bearer token, so <img src> can't fetch it). */
export function usePageImage(id: string | undefined, page: number, dpi = 110, enabled = true) {
  const query = useQuery({
    queryKey: libraryKeys.image(id ?? "none", page, dpi),
    enabled: Boolean(id) && enabled,
    staleTime: Infinity,
    gcTime: 60_000,
    queryFn: async () => {
      const res = await raiseForStatus(await authedFetch(`/api/v1/documents/${id}/pages/${page}/image?dpi=${dpi}`));
      return res.blob();
    },
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!query.data) return;
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return { url, isLoading: query.isLoading, error: query.error };
}

function useInvalidateLibrary(workspaceId: string | undefined) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: libraryKeys.workspaces });
    if (workspaceId) void qc.invalidateQueries({ queryKey: libraryKeys.documents(workspaceId) });
  };
}

export function useUpload(workspaceId: string | undefined) {
  const invalidate = useInvalidateLibrary(workspaceId);
  return useMutation({
    mutationFn: async (file: File) => {
      const body = new FormData();
      body.append("file", file, file.name);
      const res = await raiseForStatus(
        await authedFetch(`/api/v1/workspaces/${workspaceId}/documents`, { method: "POST", body }),
      );
      return (await res.json()) as DocumentRecord;
    },
    onSettled: invalidate,
  });
}


export function useDeleteDocument(workspaceId: string | undefined) {
  const invalidate = useInvalidateLibrary(workspaceId);
  return useMutation({
    mutationFn: async (id: string) => {
      await raiseForStatus(await authedFetch(`/api/v1/documents/${id}`, { method: "DELETE" }));
    },
    onSettled: invalidate,
  });
}

export function useRetry(workspaceId: string | undefined) {
  const invalidate = useInvalidateLibrary(workspaceId);
  return useMutation({
    mutationFn: async (id: string) =>
      unwrap(await api.POST("/api/v1/documents/{document_id}/retry", { params: { path: { document_id: id } } })),
    onSettled: invalidate,
  });
}
