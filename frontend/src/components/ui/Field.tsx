import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Eye, EyeSlash } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";

export interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string | null;
}

/**
 * A ledger-style input: mono catalogue label, single hairline underline that warms to amber on focus.
 * Password fields get a show/hide toggle.
 */
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, hint, error, className, id, type, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const messageId = `${inputId}-msg`;
  const message = error ?? hint;
  const isPassword = type === "password";
  const [revealed, setRevealed] = useState(false);

  return (
    <div className={cn("group", className)}>
      <label htmlFor={inputId} className="catalogue block text-paper-500 group-focus-within:text-lamp-400">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          type={isPassword && revealed ? "text" : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? messageId : undefined}
          className={cn(
            "mt-2 block w-full rounded-none border-0 border-b bg-transparent px-0 pb-2 pt-1 text-lg text-paper-100",
            "placeholder:text-paper-500/60 focus:outline-none focus-visible:outline-none",
            "transition-colors duration-200 ease-archive",
            isPassword && "pr-10",
            error ? "border-signal-500" : "border-ink-700 hover:border-paper-500 focus:border-lamp-400",
          )}
          {...rest}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? "Hide password" : "Show password"}
            aria-pressed={revealed}
            aria-controls={inputId}
            title={revealed ? "Hide password" : "Show password"}
            className="absolute bottom-1.5 right-0 rounded p-1.5 text-paper-500 transition-colors duration-200 hover:text-paper-100"
          >
            {revealed ? <EyeSlash size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
      {message && (
        <p
          id={messageId}
          role={error ? "alert" : undefined}
          className={cn("mt-2 text-xs", error ? "text-signal-400" : "text-paper-500")}
        >
          {message}
        </p>
      )}
    </div>
  );
});
