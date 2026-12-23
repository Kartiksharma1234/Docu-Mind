import { ApiError } from "@/lib/api/client";

export type FieldErrors = Partial<Record<string, string>>;

const friendly: Record<string, string> = {
  value_error: "That doesn't look right.",
  string_too_short: "That's a little short.",
  string_too_long: "That's too long.",
  missing: "Required.",
};

/** Split an API failure into per-field messages (from 422 details) and a form-level message. */
export function describeError(error: unknown): { fields: FieldErrors; form: string | null } {
  if (!(error instanceof ApiError)) {
    return { fields: {}, form: "The archive didn't answer. Check your connection and try again." };
  }
  if (error.code === "validation_error" && Array.isArray(error.details)) {
    const fields: FieldErrors = {};
    for (const d of error.details as Array<{ loc: unknown[]; msg: string; type: string }>) {
      const key = String(d.loc[d.loc.length - 1]);
      fields[key] ??= d.type.startsWith("value_error") && d.msg ? d.msg.replace(/^Value error, /, "") : (friendly[d.type] ?? d.msg);
    }
    return { fields, form: null };
  }
  return { fields: {}, form: error.message };
}
