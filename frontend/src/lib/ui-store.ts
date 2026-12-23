import { create } from "zustand";
import { safeStorage } from "./storage";

const LAMP_KEY = "documind.lamplight";
const WORKSPACE_KEY = "documind.workspace";

interface UiState {
  lamplight: boolean;
  activeWorkspaceId: string | null;
  setLamplight: (on: boolean) => void;
  setActiveWorkspace: (id: string) => void;
}

/** Per-device interface preferences. */
export const useUiStore = create<UiState>((set) => ({
  lamplight: safeStorage.get(LAMP_KEY) !== "off",
  activeWorkspaceId: safeStorage.get(WORKSPACE_KEY),
  setLamplight: (on) => {
    safeStorage.set(LAMP_KEY, on ? "on" : "off");
    set({ lamplight: on });
  },
  setActiveWorkspace: (id) => {
    safeStorage.set(WORKSPACE_KEY, id);
    set({ activeWorkspaceId: id });
  },
}));
