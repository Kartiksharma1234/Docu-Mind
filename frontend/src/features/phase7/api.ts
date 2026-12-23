import { useMutation, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type S = components["schemas"];
export type Assessment = S["AssessmentOut"];
export type BankQuestion = S["QuestionOut"];
export type BuildRequest = S["BuildRequest"];
export type BuildResult = S["BuildOut"];

export function useAssessment(ws: string | undefined) {
  return useQuery({
    queryKey: ["workspaces", ws ?? "none", "assessment"],
    enabled: Boolean(ws),
    queryFn: async () => unwrap(await api.GET("/api/v1/workspaces/{workspace_id}/assessment", { params: { path: { workspace_id: ws! } } })),
  });
}

export function useBuildPaper(ws: string | undefined) {
  return useMutation({
    mutationFn: async (body: BuildRequest) =>
      unwrap(await api.POST("/api/v1/workspaces/{workspace_id}/paper", { params: { path: { workspace_id: ws! } }, body })),
  });
}

export function useGenerateQuestions(ws: string | undefined) {
  return useMutation({
    mutationFn: async (body: { topic?: string | null; count: number; marks: number }) =>
      unwrap(await api.POST("/api/v1/workspaces/{workspace_id}/questions/generate", { params: { path: { workspace_id: ws! } }, body })).questions,
  });
}

export function sourceHref(e: { document_id: string; page: number; element_ids: string[] }) {
  return `/library/${e.document_id}?page=${e.page}${e.element_ids.length ? `&focus=${e.element_ids.join(",")}` : ""}`;
}

export const BLOOM_LABEL: Record<string, string> = {
  remember: "Remember",
  understand: "Understand",
  apply: "Apply",
  analyse: "Analyse",
  evaluate: "Evaluate",
  create: "Create",
};
