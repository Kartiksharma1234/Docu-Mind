/**
 * Development switch: when `VITE_AUTH_DISABLED=true` (with `AUTH_DISABLED=true` on the API),
 * the sign-in pages are skipped and the app opens straight into the local user's archive.
 */
export const AUTH_DISABLED = import.meta.env.VITE_AUTH_DISABLED === "true";
