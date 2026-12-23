import { useRef, useState, type DragEvent } from "react";
import { FilePlus } from "@phosphor-icons/react";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { toast } from "@/components/ui/Toast";
import { useUpload } from "./queries";

const ACCEPT =
  "application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,.pdf,.docx,.png,.jpg,.jpeg";

/**
 * The accession slot: drop files or press to choose. Uploads go one at a time so each gets its own
 * honest result (accepted, duplicate, wrong type, too large).
 */
export function Dropzone({ workspaceId, compact = false }: { workspaceId: string | undefined; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useUpload(workspaceId);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);

  const send = async (files: File[]) => {
    if (!files.length || !workspaceId) return;
    setBusy({ done: 0, total: files.length });
    let accepted = 0;
    for (const [i, file] of files.entries()) {
      try {
        await upload.mutateAsync(file);
        accepted++;
      } catch (e) {
        toast.error(`“${file.name}” wasn't added`, e instanceof ApiError ? e.message : "The upload didn't finish.");
      }
      setBusy({ done: i + 1, total: files.length });
    }
    setBusy(null);
    if (accepted) toast.success(accepted === 1 ? "Added to the archive" : `${accepted} documents added`, "Reading has begun.");
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void send(Array.from(e.dataTransfer.files));
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        "group relative border border-dashed transition-colors duration-300 ease-archive",
        over ? "border-lamp-400 bg-lamp-400/[0.06]" : "border-ink-700 hover:border-paper-500",
      )}
    >
      <button
        type="button"
        data-cursor="open"
        disabled={!workspaceId || Boolean(busy)}
        onClick={() => input.current?.click()}
        className={cn(
          "flex w-full items-center gap-4 text-left disabled:cursor-progress",
          compact ? "px-4 py-3" : "px-5 py-5 sm:px-6",
        )}
      >
        <FilePlus size={compact ? 20 : 26} className={cn("shrink-0", over ? "text-lamp-400" : "text-paper-500 group-hover:text-lamp-400")} />
        <span className="min-w-0">
          <span className="block text-paper-100">
            {busy ? `Accessioning ${busy.done + 1 > busy.total ? busy.total : busy.done + 1} of ${busy.total}…` : "Drop documents here, or choose files"}
          </span>
          {!compact && <span className="catalogue mt-1 block text-paper-500">PDF · Word · PNG · JPEG · up to 50 MB each</span>}
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose documents to upload"
        onChange={(e) => {
          void send(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </div>
  );
}
