import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../src/lib/interface";
import { parsePersistedSlice } from "../src/lib/persistence";
import { useInterfaceStore } from "../src/lib/store";
import { BOOT_STAGES, bootStageFor } from "../src/ui/boot";
import type { GameSnapshot } from "../src/types/game";

function snapshot(patch: Partial<GameSnapshot> = {}): GameSnapshot {
  return {
    mode: "playing",
    movementMode: "grounded",
    player: {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      movementMode: "grounded",
      animation: "idle",
    },
    settings: {
      qualityPreference: "auto",
      season: "autumn",
      timeOfDay: "day",
      sound: true,
      reducedMotion: false,
      firstPerson: false,
    },
    progress: {
      discoveredLandmarks: [],
      betaBridgePaintIndex: 0,
    },
    onlineCount: 0,
    networkStatus: "offline",
    ...patch,
  };
}

describe("bootStageFor", () => {
  it("walks the fetch/build/reveal stages in order and never blanks", () => {
    expect(bootStageFor(0)).toBe(BOOT_STAGES[0]!.label);
    expect(bootStageFor(0.5)).toBe(BOOT_STAGES[0]!.label);
    expect(bootStageFor(0.72)).toBe(BOOT_STAGES[1]!.label);
    expect(bootStageFor(0.9)).toBe(BOOT_STAGES[1]!.label);
    expect(bootStageFor(0.97)).toBe(BOOT_STAGES[2]!.label);
    expect(bootStageFor(1)).toBe(BOOT_STAGES[2]!.label);
  });
});

describe("parsePersistedSlice", () => {
  it("drops non-object input entirely", () => {
    expect(parsePersistedSlice(null)).toEqual({});
    expect(parsePersistedSlice("junk")).toEqual({});
    expect(parsePersistedSlice(42)).toEqual({});
  });

  it("uses the sunset first-run atmosphere when persisted time is absent or invalid", () => {
    expect(defaultSettings().season).toBe("autumn");
    expect(defaultSettings().timeOfDay).toBe("sunset");
    const missing = parsePersistedSlice({ settings: {} });
    const invalid = parsePersistedSlice({ settings: { timeOfDay: "blue-hour" } });
    expect(missing.settings?.timeOfDay).toBe("sunset");
    expect(invalid.settings?.timeOfDay).toBe("sunset");
  });

  it("keeps valid fields and normalises invalid ones", () => {
    const parsed = parsePersistedSlice({
      settings: { qualityPreference: "ultra", season: "winter", timeOfDay: "night", sound: false },
      customization: { displayName: "  ", hat: "sombrero", shirtColor: "#E57200" },
      discoveredLandmarks: ["rotunda", 7, "beta-bridge"],
    });
    expect(parsed.settings?.season).toBe("winter");
    expect(parsed.settings?.qualityPreference).toBe("auto");
    expect(parsed.settings?.sound).toBe(false);
    expect(parsed.customization?.displayName).toBe("Wahoo");
    expect(parsed.customization?.hat).toBe("cap");
    expect(parsed.customization?.shirtColor).toBe("#E57200");
    expect(parsed.discoveredLandmarks).toEqual(["rotunda", "beta-bridge"]);
  });
});

describe("interface store", () => {
  beforeEach(() => {
    useInterfaceStore.setState({
      phase: "boot",
      overlay: null,
      pauseOverlaySession: "inactive",
      discoveredLandmarks: [],
      progress: snapshot().progress,
      prompt: null,
      placeName: null,
      playerPos: null,
      chatLog: [],
      chatOpen: false,
      chatUnread: 0,
      network: "offline",
      onlineCount: 0,
    });
  });

  it("walks the shell phases", () => {
    const s = useInterfaceStore.getState();
    s.bootDone();
    expect(useInterfaceStore.getState().phase).toBe("menu");
    useInterfaceStore.getState().enterGrounds();
    expect(useInterfaceStore.getState().phase).toBe("game");
    useInterfaceStore.getState().quitToMenu();
    expect(useInterfaceStore.getState().phase).toBe("menu");
  });

  it("ignores late boot completion once the game has started", () => {
    useInterfaceStore.getState().bootDone();
    useInterfaceStore.getState().enterGrounds();
    useInterfaceStore.getState().bootDone();
    expect(useInterfaceStore.getState().phase).toBe("game");
  });

  it("does not enter the grounds outside the menu", () => {
    useInterfaceStore.getState().enterGrounds();
    expect(useInterfaceStore.getState().phase).toBe("boot");

    useInterfaceStore.getState().bootDone();
    useInterfaceStore.getState().enterGrounds();
    useInterfaceStore.getState().openOverlay("pause");
    useInterfaceStore.getState().enterGrounds();
    expect(useInterfaceStore.getState().phase).toBe("game");
    expect(useInterfaceStore.getState().overlay).toBe("pause");
  });

  it("keeps guarded phase no-ops notification-free", () => {
    useInterfaceStore.getState().bootDone();
    useInterfaceStore.getState().enterGrounds();
    let notifications = 0;
    const unsubscribe = useInterfaceStore.subscribe(() => {
      notifications += 1;
    });
    useInterfaceStore.getState().bootDone();
    useInterfaceStore.getState().enterGrounds();
    unsubscribe();
    expect(notifications).toBe(0);
  });

  it("dedupes landmark discoveries and reports the first one", () => {
    const event = { type: "landmark-discovered", landmarkId: "rotunda", name: "The Rotunda" } as const;
    const first = useInterfaceStore.getState().applyEvent(event);
    const second = useInterfaceStore.getState().applyEvent(event);
    expect(first.newDiscovery?.id).toBe("rotunda");
    expect(second.newDiscovery).toBeUndefined();
    expect(useInterfaceStore.getState().discoveredLandmarks).toEqual(["rotunda"]);
  });

  it("surfaces interaction prompts and clears them", () => {
    useInterfaceStore
      .getState()
      .applyEvent({ type: "interaction-available", id: "beta-bridge", label: "Repaint Beta Bridge" });
    expect(useInterfaceStore.getState().prompt?.label).toBe("Repaint Beta Bridge");
    useInterfaceStore.getState().applyEvent({ type: "interaction-cleared" });
    expect(useInterfaceStore.getState().prompt).toBeNull();
  });

  it("mirrors snapshot progress into the persisted register", () => {
    useInterfaceStore.getState().applySnapshot(
      snapshot({
        nearbyPlace: "The Lawn",
        player: {
          x: 10,
          y: 0,
          z: -40,
          yaw: Math.PI / 2,
          pitch: 0,
          movementMode: "grounded",
          animation: "walk",
        },
        progress: {
          discoveredLandmarks: ["rotunda"],
          betaBridgePaintIndex: 0,
        },
      }),
    );
    const state = useInterfaceStore.getState();
    expect(state.placeName).toBe("The Lawn");
    expect(state.playerPos).toEqual({ x: 10, z: -40, yaw: Math.PI / 2 });
    expect(state.discoveredLandmarks).toEqual(["rotunda"]);
    expect(((state as unknown) as Record<string, unknown>).foundMarks).toBeUndefined();
  });

  it("counts unread chat only while the dock is closed", () => {
    const s = () => useInterfaceStore.getState();
    s().appendChat({ id: "1", name: "Hoo", text: "wahoowa", at: 1 });
    s().appendChat({ id: "2", name: "Hoo", text: "again", at: 2 });
    expect(s().chatUnread).toBe(2);
    s().setChatOpen(true);
    expect(s().chatUnread).toBe(0);
    s().appendChat({ id: "3", name: "Hoo", text: "hello?", at: 3 });
    expect(s().chatUnread).toBe(0);
    // Own messages never count as unread.
    s().setChatOpen(false);
    s().appendChat({ id: "4", name: "Me", text: "here", at: 4, self: true });
    expect(s().chatUnread).toBe(0);
  });
});
