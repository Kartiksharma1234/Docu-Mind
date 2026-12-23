import clsx, { type ClassValue } from "clsx";

/** Compose class names conditionally. */
export function cn(...values: ClassValue[]): string {
  return clsx(values);
}
