import { cn } from "@/lib/cn";

/** Paper-shimmer placeholder: a warm sweep of light, not a grey box. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("paper-shimmer animate-shimmer", className)} />;
}
