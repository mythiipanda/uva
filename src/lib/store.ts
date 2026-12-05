import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { GameplayEvent } from "@/game/quests/types";
import type { GameEvent, GameSnapshot, PlaceSnapshot, PlayerCustomization, QuestProgress, WorldLoadingState } from "@/types/game";
import type { ServerRealtimeMessage } from "@/types/realtime";
import type { WorldSnapshot } from "@/types/world";
import {
  DEFAULT_CUSTOMIZATION,
  defaultSettings,
  HAT_OPTIONS,
  PANTS_COLORS,
  SHIRT_COLORS,
  SKIN_TONES,
} from "./interface";
import {
  OVERLAY_MACHINE_IDLE,
  reduceOverlayMachine,
  type OpenOverlayKind,
  type OverlayKind,
  type PauseOverlaySession,
} from "./overlay-state";
import {
  INTERFACE_STORAGE_KEY,
  INTERFACE_STORAGE_VERSION,
  migratePersistedSlice,
  parsePersistedSlice,
  type PersistedSlice,
} from "./persistence";

export type { OverlayKind, PauseOverlaySession } from "./overlay-state";
export type ShellPhase = "boot" | "menu" | "game";
export type NetworkStatus = "offline" | "connecting" | "online" | "degraded";

export interface ChatEntry {
  id: string;
  name: string;
  text: string;
  at: number;
  self?: boolean;
  system?: boolean;
}

/** What `applyEvent` reports back so the shell can fire toasts and sounds. */
export interface EventEffects {
  newDiscovery?: { id: string; name: string };
  networkChanged?: NetworkStatus;
  promptShown?: string;
  gameplay?: GameplayEvent[];
}

const CHAT_LIMIT = 60;
const EMPTY_PROGRESS: QuestProgress = {
  discoveredLandmarks: [],
  betaBridgePaintIndex: 0,
};

function sameWorldLoading(a: WorldLoadingState, b: WorldLoadingState): boolean {
  return (
    a.phase === b.phase &&
    a.bytesReceived === b.bytesReceived &&
    a.parseMs === b.parseMs &&
    a.loadMs === b.loadMs &&
    a.buildings === b.buildings &&
    a.landmarks === b.landmarks &&
    a.errorSource === b.errorSource &&
    a.errorMessage === b.errorMessage
  );
}

export interface InterfaceState extends PersistedSlice {
  phase: ShellPhase;
  overlay: OverlayKind;
  pauseOverlaySession: PauseOverlaySession;
  engineMode: GameSnapshot["mode"] | null;
  world: WorldSnapshot | null;
  worldLoading: WorldLoadingState;
  placeName: string | null;
  place: PlaceSnapshot | null;
  playerPos: { x: number; z: number; yaw: number } | null;
  network: NetworkStatus;
  onlineCount: number;
  fps: number | null;
  prompt: { id: string; label: string } | null;
  progress: QuestProgress;
  chatLog: ChatEntry[];
  chatOpen: boolean;
  chatUnread: number;

  bootDone(): void;
  enterGrounds(): void;
  quitToMenu(): void;
  openOverlay(overlay: OpenOverlayKind): void;
  closeOverlay(): void;
  updateSettings(patch: Partial<GameSettingsLike>): void;
  updateCustomization(patch: Partial<PlayerCustomization>): void;
  surpriseMe(): void;
  setWorld(world: WorldSnapshot | null): void;
  setWorldLoading(loading: WorldLoadingState): void;
  applyEvent(event: GameEvent): EventEffects;
  applySnapshot(snapshot: GameSnapshot): void;
  setChatOpen(open: boolean): void;
  appendChat(entry: ChatEntry): void;
  ingestRealtime(message: ServerRealtimeMessage): void;
}

// GameSettings is used through Partial<> in updateSettings; alias keeps the
// signature legible in the public store surface.
type GameSettingsLike = InterfaceState["settings"];

function uniq(list: string[]): string[] {
  return [...new Set(list)];
}

function pick<T>(list: readonly T[], seed: number): T {
  return list[seed % list.length] as T;
}

export const useInterfaceStore = create<InterfaceState>()(
  persist(
    (set, get) => ({
      settings: defaultSettings(),
      customization: DEFAULT_CUSTOMIZATION,
      discoveredLandmarks: [],

      phase: "boot",
      ...OVERLAY_MACHINE_IDLE,
      engineMode: null,
      world: null,
      worldLoading: { phase: "idle" },
      placeName: null,
      place: null,
      playerPos: null,
      network: "offline",
      onlineCount: 0,
      fps: null,
      prompt: null,
      progress: EMPTY_PROGRESS,
      chatLog: [],
      chatOpen: false,
      chatUnread: 0,

      bootDone: () => set((state) => (state.phase === "boot" ? { phase: "menu" } : state)),
      enterGrounds: () =>
        set((state) => (state.phase === "menu" ? { phase: "game", ...OVERLAY_MACHINE_IDLE } : state)),
      quitToMenu: () => set({ phase: "menu", ...OVERLAY_MACHINE_IDLE, prompt: null }),
      openOverlay: (overlay) =>
        set((state) => reduceOverlayMachine(state, { type: "open", overlay })),
      closeOverlay: () =>
        set((state) => reduceOverlayMachine(state, { type: "close-current" })),

      updateSettings: (patch) => set({ settings: { ...get().settings, ...patch } }),
      updateCustomization: (patch) =>
        set({ customization: { ...get().customization, ...patch } }),
      surpriseMe: () => {
        const seed = () => Math.floor(Math.random() * 1e6);
        set({
          customization: {
            ...get().customization,
            skinTone: pick(SKIN_TONES, seed()),
            shirtColor: pick(SHIRT_COLORS, seed()),
            pantsColor: pick(PANTS_COLORS, seed()),
            hat: pick(
              HAT_OPTIONS.map((h) => h.id),
              seed(),
            ),
          },
        });
      },

      setWorld: (world) => set({ world }),
      setWorldLoading: (loading) =>
        set((state) => (sameWorldLoading(state.worldLoading, loading) ? state : { worldLoading: loading })),

      applyEvent: (event) => {
        const effects: EventEffects = {};
        switch (event.type) {
          case "mode-changed":
            set({ engineMode: event.mode });
            break;
          case "landmark-discovered": {
            const current = get().discoveredLandmarks;
            if (!current.includes(event.landmarkId)) {
              set({ discoveredLandmarks: uniq([...current, event.landmarkId]) });
              effects.newDiscovery = { id: event.landmarkId, name: event.name };
            }
            break;
          }
          case "quest-updated":
            break;
          case "interaction-available":
            set({ prompt: { id: event.id, label: event.label } });
            effects.promptShown = event.id;
            break;
          case "interaction-cleared":
            set({ prompt: null });
            break;
          case "network-status":
            if (get().network !== event.status) {
              set({ network: event.status });
              effects.networkChanged = event.status;
            }
            break;
          case "chat":
            get().appendChat({
              id: event.id,
              name: event.displayName,
              text: event.text,
              at: Date.now(),
              self: false,
            });
            break;
          case "gameplay":
            effects.gameplay = [event.event];
            break;
          case "fps-sample": {
            const rounded = Math.round(event.fps);
            if (get().fps !== rounded) set({ fps: rounded });
            break;
          }
        }
        return effects;
      },

      applySnapshot: (snapshot) => {
        const state = get();
        const patch: Partial<InterfaceState> = {};
        const place = snapshot.nearbyPlace ?? null;
        if (state.placeName !== place) patch.placeName = place;
        const detailedPlace = snapshot.place ?? null;
        const placeKey = detailedPlace ? `${detailedPlace.id}:${detailedPlace.contained}:${detailedPlace.banner}` : null;
        const currentPlaceKey = state.place ? `${state.place.id}:${state.place.contained}:${state.place.banner}` : null;
        if (placeKey !== currentPlaceKey) patch.place = detailedPlace;
        if (state.onlineCount !== snapshot.onlineCount) patch.onlineCount = snapshot.onlineCount;
        if (state.progress !== snapshot.progress) {
          patch.progress = snapshot.progress;
          // Progress is authoritative for the register; mirror it into the
          // persisted fields so storage stays in step with the engine.
          patch.discoveredLandmarks = uniq([
            ...state.discoveredLandmarks,
            ...snapshot.progress.discoveredLandmarks,
          ]);
        }
        if (state.engineMode !== snapshot.mode) patch.engineMode = snapshot.mode;
        const p = snapshot.player;
        if (
          !state.playerPos ||
          Math.abs(state.playerPos.x - p.x) > 0.05 ||
          Math.abs(state.playerPos.z - p.z) > 0.05 ||
          Math.abs(state.playerPos.yaw - p.yaw) > 0.02
        ) {
          patch.playerPos = { x: p.x, z: p.z, yaw: p.yaw };
        }
        if (Object.keys(patch).length) set(patch);
      },

      setChatOpen: (open) =>
        set({ chatOpen: open, chatUnread: open ? 0 : get().chatUnread }),

      appendChat: (entry) => {
        const log = [...get().chatLog, entry].slice(-CHAT_LIMIT);
        set({
          chatLog: log,
          chatUnread: get().chatOpen || entry.self ? get().chatUnread : get().chatUnread + 1,
        });
      },

      ingestRealtime: (message) => {
        switch (message.type) {
          case "welcome":
          case "presence":
            set({ onlineCount: message.onlineCount });
            break;
          case "player-joined":
            set({ onlineCount: message.onlineCount });
            break;
          case "player-left":
            set({ onlineCount: message.onlineCount });
            break;
          case "chat":
            get().appendChat({
              id: `net-${message.id}-${message.sentAt}`,
              name: message.displayName,
              text: message.text,
              at: message.sentAt,
            });
            break;
          case "error":
            get().appendChat({
              id: `err-${Date.now()}`,
              name: "system",
              text: message.code === "rate-limited" ? "Chat rate limited." : "Message rejected.",
              at: Date.now(),
              system: true,
            });
            break;
          default:
            break;
        }
      },
    }),
    {
      name: INTERFACE_STORAGE_KEY,
      version: INTERFACE_STORAGE_VERSION,
      storage: createJSONStorage(() =>
        typeof window === "undefined" || !window.localStorage
          ? {
              getItem: () => null,
              setItem: () => undefined,
              removeItem: () => undefined,
            }
          : window.localStorage,
      ),
      partialize: (state): PersistedSlice => ({
        settings: state.settings,
        customization: state.customization,
        discoveredLandmarks: state.discoveredLandmarks,
      }),
      migrate: migratePersistedSlice,
      merge: (persisted, current) => ({
        ...current,
        ...parsePersistedSlice(persisted),
      }),
    },
  ),
);
