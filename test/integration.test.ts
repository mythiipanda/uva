import { describe, expect, it } from "vitest";
import { createGameplayRuntime } from "../src/game/core/gameplay";
import type { GameplayWorld } from "../src/game/events/types";
import { createMemoryStorage } from "../src/game/persistence/system";
import type { Season } from "../src/types/game";

function world(): GameplayWorld {
  return {
    bounds: { minX: -1300, minZ: -1800, maxX: 1400, maxZ: 1600 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [0, 52], radius: 34, category: "core", description: "" },
      { id: "the-lawn", name: "The Lawn", position: [0, -95], radius: 110, category: "core", description: "" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -220], radius: 34, category: "academic", description: "" },
      { id: "memorial-to-enslaved-laborers", name: "Memorial to Enslaved Laborers", position: [210, 0], radius: 35, category: "memorial", description: "" },
      { id: "beta-bridge", name: "Beta Bridge", position: [350, 420], radius: 30, category: "student-life", description: "" },
      { id: "scott-stadium", name: "Scott Stadium", position: [-900, 300], radius: 130, category: "athletics", description: "" },
    ],
    points: [
      { id: "jefferson-statue", position: [0, 34], kind: "artwork" },
      { id: "homer-statue", position: [0, -190], kind: "artwork" },
    ],
    areas: [{ id: "lawn", outline: [[-22, 10], [22, 10], [22, -200], [-22, -200]], kind: "grass" }],
  };
}

function ctx(x: number, z: number, hour = 12, season: Season = "autumn") {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season } };
}

describe("gameplay composition integration", () => {
  it("composes legitimate progression, ambient NPCs, discs, and persistence", () => {
    const storage = createMemoryStorage();
    const gameplay = createGameplayRuntime(world(), { storage });
    gameplay.load();
    const events = gameplay.update(0.1, ctx(0, 52));
    gameplay.updateNpcs(0.1, ctx(0, 52));
    expect(events.some((event) => event.type === "landmark-discovered")).toBe(true);
    expect(gameplay.npcStates().length).toBeGreaterThan(0);
    expect(Array.isArray(gameplay.discStates())).toBe(true);
    gameplay.flush();
    expect(storage.getItem("uva-simulator:save")).toContain("rotunda");
    gameplay.dispose();
  });

  it("restores legitimate saved progress without resurrecting legacy systems", () => {
    const storage = createMemoryStorage();
    storage.setItem(
      "uva-simulator:save",
      JSON.stringify({
        version: 4,
        savedAt: "2026-11-30T00:00:00Z",
        progress: {
          discoveredLandmarks: ["rotunda"],
          betaBridgePaintIndex: 2,
          foundSevenMarks: ["mark-1"],
          unlockedGlide: true,
          unlockedFoamSaber: true,
          bestTimesMs: { "homer-dash": 30000 },
        },
        gameplay: {
          bucketCompleted: ["first-steps", "all-marks", "glider", "echo-hunter"],
          paintsApplied: 1,
          emotesUsed: ["wave"],
          eventsAttended: [],
          traditionsHonored: [],
          sevenAwakened: true,
          saberTags: 3,
          echoesFound: ["echo-rotunda-sing"],
          hecklersRepelled: 2,
          runsCompleted: ["homer-dash"],
        },
      }),
    );
    const gameplay = createGameplayRuntime(world(), { storage });
    const loaded = gameplay.load();
    expect(loaded.source).toBe("migrated");
    expect(gameplay.questView().discoveredLandmarks).toEqual(["rotunda"]);
    expect(gameplay.questView().bucketCompleted).toEqual(["first-steps"]);
    expect(gameplay.questView()).not.toHaveProperty("secretStage");
    expect(gameplay.questView()).not.toHaveProperty("unlockedFoamSaber");
    expect(gameplay.questView()).not.toHaveProperty("bestTimesMs");
    expect(gameplay.questView()).not.toHaveProperty("echoesFound");
    gameplay.dispose();
  });

  it("keeps wahoowa chat outside the gameplay runtime entirely", () => {
    const gameplay = createGameplayRuntime(world(), { storage: createMemoryStorage() });
    gameplay.load();
    expect("submitChat" in gameplay).toBe(false);
    gameplay.dispose();
  });

  it("offers no timed runs, statue secrets, heckling, or skyline traversal", () => {
    const gameplay = createGameplayRuntime(world(), { storage: createMemoryStorage() });
    const ids = [
      ...gameplay.offers(0, 34, { hourOfDay: 21, season: "autumn" }).map((offer) => offer.id),
      ...gameplay.offers(0, -190, { hourOfDay: 12, season: "autumn" }).map((offer) => offer.id),
    ];
    expect(ids).not.toContain("jefferson-statue");
    expect(ids).not.toContain("heckle-back");
    expect(ids.some((id) => id.startsWith("run-start:"))).toBe(false);
    expect(ids.some((id) => id.startsWith("skyline:"))).toBe(false);
    gameplay.dispose();
  });

  it("contains no mascots or hecklers at the runtime boundary", () => {
    const gameplay = createGameplayRuntime(world(), { storage: createMemoryStorage() });
    gameplay.updateNpcs(0.1, ctx(0, -95, 20));
    expect(gameplay.npcStates().length).toBeGreaterThan(0);
    expect(gameplay.npcStates().some((npc) => (npc.kind as string) === "mascot")).toBe(false);
    expect(gameplay.npcStates().some((npc) => (npc.kind as string) === "heckler")).toBe(false);
    gameplay.dispose();
  });

  it("exposes no retired runtime controls", () => {
    const gameplay = createGameplayRuntime(world(), { storage: createMemoryStorage() }) as unknown as Record<string, unknown>;
    for (const key of ["swing", "cancelRun", "tagNearestMascot", "foamSaberUnlocked", "submitRemoteChat"]) {
      expect(gameplay[key]).toBeUndefined();
    }
    (gameplay as unknown as { dispose(): void }).dispose();
  });
});
