const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/** "16 Nov 2026" — archive-style accession date. */
export function formatDate(iso: string): string {
  return dateFmt.format(new Date(iso));
}

/** Zero-padded catalogue number: 7 → "007". */
export function catalogueNo(n: number, width = 3): string {
  return String(n).padStart(width, "0");
}

/** First name for greetings; falls back to the full string. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
