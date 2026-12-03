import { describe, expect, it, vi } from "vitest";
import {
  syncPersistedInterfaceState,
  type PersistedInterfaceStateSource,
} from "../src/lib/engine-persistence";
import type { InterfaceCommand } from "../src/lib/interface";
import type { GameSettings, PlayerCustomization } from "../src/types/game";

function settings(patch: Partial<GameSettings> = {}): GameSettings {
  return {
    qualityPreference: "auto",
    season: "autumn",
    timeOfDay: "day",
    sound: true,
    reducedMotion: false,
    firstPerson: false,
    ...patch,
  };
}

function customization(patch: Partial<PlayerCustomization> = {}): PlayerCustomization {
  return {
    displayName: "Wahoo",
    skinTone: "#C68642",
    shirtColor: "#E57200",
    pantsColor: "#232D4B",
    hat: "cap",
    ...patch,
  };
}

interface SourceFixture {
  source: PersistedInterfaceStateSource;
  finishHydration(): void;
  setState(next: { settings: GameSettings; customization: PlayerCustomization }): void;
}

function sourceFixture(hydrated: boolean): SourceFixture {
  let state = {
    settings: settings(),
    customization: customization(),
  };
  let isHydrated = hydrated;
  const listeners = new Set<() => void>();
  return {
    source: {
      getState: () => state,
      persist: {
        hasHydrated: () => isHydrated,
        onFinishHydration: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    finishHydration() {
      isHydrated = true;
      for (const listener of [...listeners]) listener();
    },
    setState(next) {
      state = next;
    },
  };
}

describe("persisted interface state synchronization", () => {
  it("sends the complete persisted state immediately when hydration already finished", () => {
    const fixture = sourceFixture(true);
    const persistedSettings = settings({ qualityPreference: "low", timeOfDay: "night", sound: false, reducedMotion: true, firstPerson: true });
    const persistedCustomization = customization({ displayName: "Audit" });
    fixture.setState({ settings: persistedSettings, customization: persistedCustomization });
    const send = vi.fn<(command: InterfaceCommand) => void>();

    const stop = syncPersistedInterfaceState(fixture.source, send);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, { type: "apply-settings", settings: persistedSettings });
    expect(send).toHaveBeenNthCalledWith(2, { type: "apply-customization", customization: persistedCustomization });
    stop();
  });

  it("waits for hydration before sending persisted settings and customization", () => {
    const fixture = sourceFixture(false);
    const send = vi.fn<(command: InterfaceCommand) => void>();
    syncPersistedInterfaceState(fixture.source, send);

    expect(send).not.toHaveBeenCalled();

    const persistedSettings = settings({ qualityPreference: "low", timeOfDay: "night", sound: false, reducedMotion: true, firstPerson: true });
    const persistedCustomization = customization({ displayName: "Audit" });
    fixture.setState({ settings: persistedSettings, customization: persistedCustomization });
    fixture.finishHydration();

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, { type: "apply-settings", settings: persistedSettings });
    expect(send).toHaveBeenNthCalledWith(2, { type: "apply-customization", customization: persistedCustomization });
  });

  it("does not send into a disposed engine when cleanup happens before hydration finishes", () => {
    const fixture = sourceFixture(false);
    const send = vi.fn<(command: InterfaceCommand) => void>();
    const stop = syncPersistedInterfaceState(fixture.source, send);

    stop();
    fixture.finishHydration();

    expect(send).not.toHaveBeenCalled();
  });
});
