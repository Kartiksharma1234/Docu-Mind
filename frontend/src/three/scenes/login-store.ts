import type { FocusEvent, FormEvent, KeyboardEvent, SyntheticEvent } from "react";
import { create } from "zustand";

/** What's being typed on the sign-in form, mirrored onto the 3D reader's card. */
export const useLoginSheet = create<{
  email: string;
  caret: number;
  focused: boolean;
  set: (patch: Partial<{ email: string; caret: number; focused: boolean }>) => void;
}>((set) => ({
  email: "",
  caret: 0,
  focused: false,
  set: (patch) => set(patch),
}));

/** Props for an `<input>` that keep the card in sync (value, caret position, focus). */
export function caretTracking() {
  const sync = (el: HTMLInputElement) =>
    useLoginSheet.getState().set({ email: el.value, caret: el.selectionStart ?? el.value.length });
  return {
    onInput: (e: FormEvent<HTMLInputElement>) => sync(e.currentTarget),
    onKeyUp: (e: KeyboardEvent<HTMLInputElement>) => sync(e.currentTarget),
    onSelect: (e: SyntheticEvent<HTMLInputElement>) => sync(e.currentTarget),
    onFocus: (e: FocusEvent<HTMLInputElement>) => {
      sync(e.currentTarget);
      useLoginSheet.getState().set({ focused: true });
    },
    onBlur: () => useLoginSheet.getState().set({ focused: false }),
  };
}
