import { describe, expect, it } from "vitest";
import { createGameplayRuntime } from "../src/game/core/gameplay";
import type { GameplayWorld } from "../src/game/events/types";
import { resolveAnchor } from "../src/game/events/world";
import { createSeededRng } from "../src/game/npc/schedule";
import type { NpcContext } from "../src/game/npc/types";
import { createMemoryStorage } from "../src/game/persistence/system";
import type { PersistedSave } from "../src/game/persistence/types";
import { SEVEN_MARKS } from "../src/game/quests/catalog";
import type { GameplayEvent, QuestContext } from "../src/game/quests/types";
import type { Season } from "../src/types/game";

const SAVE_KEY = "uva-simulator:save";

function testWorld(): GameplayWorld {
  return {
    bounds: { minX: -1300, minZ: -1800, maxX: 1400, maxZ: 1600 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [0, 52], radius: 34, category: "core", description: "" },
      { id: "the-lawn", name: "The Lawn", position: [0, -95], radius: 110, category: "core", description: "" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -220], radius: 34, category: "academic", description: "" },
      { id: "memorial-to-enslaved-laborers", name: "Memorial to Enslaved Laborers", position: [210, 0], radius: 35, category: "memorial", description: "" },
      { id: "beta-bridge", name: "Beta Bridge", position: [350, 420], radius: 30, category: "student-life", description: "" },
      { id: "scott-stadium", name: "Scott Stadium", position: [-900, 300], radius: 130, category: "athletics", description: "" },
      { id: "john-paul-jones-arena", name: "John Paul Jones Arena", position: [420, -920], radius: 130, category: "athletics", description: "" },
    ],
    points: [
      { id: "jefferson-statue", position: [0, 34], kind: "artwork" },
      { id: "homer-statue", position: [0, -190], kind: "artwork" },
    ],
    areas: [{ id: "lawn", outline: [[-22, 10], [22, 10], [22, -200], [-22, -200]], kind: "grass" }],
  };
}

function ctx(x: number, z: number, hour = 12, season: Season = "autumn"): QuestContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season } };
}

function npcCtx(x: number, z: number, hour = 12, season: Season = "autumn", saber = false): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season }, foamSaberUnlocked: saber };
}

function types(events: GameplayEvent[]): string[] {
  return events.map((event) => event.type);
}

function readSave(storage: ReturnType<typeof createMemoryStorage>): PersistedSave {
  const raw = storage.getItem(SAVE_KEY);
  expect(raw).not.toBeNull();
  return JSON.parse(raw as string) as PersistedSave;
}

function makeRuntime(storage: ReturnType<typeof createMemoryStorage>, seed = 7) {
  return createGameplayRuntime(testWorld(), {
    storage,
    now: () => "2026-12-01T00:00:00Z",
    rng: createSeededRng(seed),
  });
}

describe("gameplay runtime composition", () => {
  it("discovers a landmark, flushes the milestone, and reloads progress", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    const runtime = createGameplayRuntime(world, {
      storage,
      now: () => "2026-12-01T00:00:00Z",
      rng: createSeededRng(7),
    });
    runtime.load();

    const events = runtime.update(0.1, ctx(0, 52));
    expect(types(events)).toContain("landmark-discovered");

    const saved = readSave(storage);
    expect(saved.progress.discoveredLandmarks).toContain("rotunda");
    expect(saved.gameplay.bucketCompleted).toContain("first-steps");

    const restored = createGameplayRuntime(world, {
      storage,
      now: () => "2026-12-01T00:00:00Z",
      rng: createSeededRng(7),
    });
    const { source, view } = restored.load();
    expect(source).toBe("loaded");
    expect(view.discoveredLandmarks).toContain("rotunda");
    expect(restored.update(0.1, ctx(0, 52)).filter((e) => e.type === "landmark-discovered")).toHaveLength(0);
  });

  it("autosaves dirty progress after the interval without a milestone", () => {
    const storage = createMemoryStorage();
    const runtime = makeRuntime(storage);
    runtime.load();

    runtime.update(0.1, ctx(600, 600));
    runtime.playEmote("cheer");
    expect(storage.getItem(SAVE_KEY)).toBeNull();

    runtime.update(26, ctx(600, 600));
    const saved = readSave(storage);
    expect(saved.gameplay.emotesUsed).toContain("cheer");
    expect(saved.gameplay.bucketCompleted).toContain("sociable");
  });

  it("restores a seeded save including Seven Society unlocks", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 2,
        savedAt: "2026-11-30T00:00:00Z",
        progress: {
          discoveredLandmarks: ["rotunda", "the-lawn"],
          foundSevenMarks: SEVEN_MARKS.map((mark) => mark.id),
          unlockedGlide: true,
          unlockedFoamSaber: true,
          bestTimesMs: { "homer-dash": 40000 },
          betaBridgePaintIndex: 3,
        },
        gameplay: {
          sevenAwakened: true,
          bucketCompleted: ["first-steps", "all-marks"],
          paintsApplied: 2,
          saberTags: 5,
          saberComboBest: 3,
          emotesUsed: ["wave"],
          runsCompleted: ["homer-dash"],
          eventsAttended: [],
        },
      }),
    );
    const runtime = createGameplayRuntime(world, { storage, now: () => "2026-12-01T00:00:00Z" });
    const { source, view } = runtime.load();
    expect(source).toBe("migrated");
    expect(view.secretStage).toBe("sealed");
    expect(view.unlockedGlide).toBe(true);
    expect(view.unlockedFoamSaber).toBe(true);
    expect(view.bestTimesMs["homer-dash"]).toBe(40000);
    expect(view.paintIndex).toBe(3);
    expect(view.saberTags).toBe(5);
    expect(runtime.foamSaberUnlocked()).toBe(true);
  });

  it("wakes the society from chat, seals on seven marks, and enables the saber", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    const runtime = createGameplayRuntime(world, { storage, now: () => "2026-12-01T00:00:00Z" });
    runtime.load();

    expect(runtime.swing(0, 0)).toEqual([]);
    expect(types(runtime.submitChat("wa-HOO-wa!!"))).toContain("seven-awakened");

    let sealed = false;
    for (const mark of SEVEN_MARKS) {
      const [mx, mz] = resolveAnchor(world, mark.anchor);
      const events = runtime.update(0.1, ctx(mx, mz));
      if (types(events).includes("seven-complete")) sealed = true;
    }
    expect(sealed).toBe(true);
    const view = runtime.questView();
    expect(view.unlockedGlide).toBe(true);
    expect(view.unlockedFoamSaber).toBe(true);

    const saved = readSave(storage);
    expect(saved.progress.foundSevenMarks).toHaveLength(7);
    expect(saved.progress.unlockedGlide).toBe(true);
  });

  it("tags a mascot through the npc system on a saber swing", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    const runtime = createGameplayRuntime(world, {
      storage,
      now: () => "2026-12-01T00:00:00Z",
      rng: createSeededRng(7),
    });
    runtime.load();

    runtime.submitChat("wahoowa");
    for (const mark of SEVEN_MARKS) {
      const [mx, mz] = resolveAnchor(world, mark.anchor);
      runtime.update(0.1, ctx(mx, mz));
    }

    runtime.updateNpcs(0.016, npcCtx(0, 0, 12, "autumn", runtime.foamSaberUnlocked()));
    const mascot = runtime.npcStates().find((npc) => npc.kind === "mascot");
    expect(mascot).toBeDefined();

    const events = runtime.swing(mascot?.x ?? 0, mascot?.z ?? 0);
    expect(events[0]).toMatchObject({ type: "saber-tag", combo: 1, total: 1 });
    expect(runtime.questView().bucketCompleted).toContain("saber-debut");
  });

  it("exposes bridge and run interactions as positioned offers", () => {
    const storage = createMemoryStorage();
    const runtime = makeRuntime(storage);
    runtime.load();
    const clock = { hourOfDay: 12, season: "autumn" as const };

    const bridgeOffers = runtime.offers(350, 420, clock);
    const bridge = bridgeOffers.find((offer) => offer.id === "beta-bridge");
    expect(bridge).toMatchObject({ label: "Repaint Beta Bridge" });
    expect(bridge?.radius).toBeGreaterThan(0);

    const runOffers = runtime.offers(0, -190, clock);
    const run = runOffers.find((offer) => offer.id === "run-start:homer-dash");
    expect(run).toBeDefined();
    expect(Math.hypot((run?.x ?? 0) - 0, (run?.z ?? 0) - -190)).toBeLessThanOrEqual(run?.radius ?? 0);
  });

  it("gates the Jefferson statue offer to dormant dusk only", () => {
    const storage = createMemoryStorage();
    const runtime = makeRuntime(storage);
    runtime.load();
    const night = { hourOfDay: 21, season: "autumn" as const };
    const day = { hourOfDay: 12, season: "autumn" as const };

    expect(runtime.offers(0, 34, day).map((o) => o.id)).not.toContain("jefferson-statue");
    expect(runtime.offers(0, 34, night).map((o) => o.id)).toContain("jefferson-statue");

    const events = runtime.interact("jefferson-statue", ctx(0, 34, 21));
    expect(types(events)).toContain("seven-awakened");
    expect(runtime.offers(0, 34, night).map((o) => o.id)).not.toContain("jefferson-statue");
  });

  it("runs the Beta Bridge repaint cycle and persists the index", () => {
    const storage = createMemoryStorage();
    const runtime = makeRuntime(storage);
    runtime.load();
    const bridgeCtx = ctx(350, 420);

    expect(types(runtime.interact("beta-bridge", bridgeCtx))).toContain("paint-started");
    runtime.update(2.6, bridgeCtx);
    const applied = runtime.update(8.1, bridgeCtx);
    expect(applied.find((e) => e.type === "paint-applied")).toMatchObject({ index: 1, remote: false });

    const saved = readSave(storage);
    expect(saved.progress.betaBridgePaintIndex).toBe(1);
    expect(saved.gameplay.paintsApplied).toBe(1);
    expect(saved.gameplay.bucketCompleted).toContain("beta-artist");
  });

  it("applies remote bridge repaints without touching local stats", () => {
    const storage = createMemoryStorage();
    const runtime = makeRuntime(storage);
    runtime.load();

    const events = runtime.applyRemotePaint(4);
    expect(events).toMatchObject([{ type: "paint-applied", index: 4, remote: true }]);
    const view = runtime.questView();
    expect(view.paintIndex).toBe(4);
    expect(view.paintsApplied).toBe(0);
  });

  it("starts and finishes a timed run through offers and interact", () => {
    const storage = createMemoryStorage();
    const runtime = makeRuntime(storage);
    runtime.load();
    const clock = { hourOfDay: 12, season: "autumn" as const };

    const offer = runtime.offers(0, -190, clock).find((o) => o.id === "run-start:homer-dash");
    expect(offer).toBeDefined();
    expect(types(runtime.interact(offer?.id ?? "", ctx(0, -190)))).toContain("run-started");

    const finished = runtime.update(30, ctx(0, 52));
    expect(finished.find((e) => e.type === "run-finished")).toMatchObject({ runId: "homer-dash", medal: "gold" });
    expect(runtime.questView().bestTimesMs["homer-dash"]).toBe(30_000);
    const saved = readSave(storage);
    expect(saved.progress.bestTimesMs["homer-dash"]).toBe(30_000);
  });

  it("reset wipes storage and live progress", () => {
    const storage = createMemoryStorage();
    const runtime = makeRuntime(storage);
    runtime.load();
    runtime.update(0.1, ctx(0, 52));
    expect(storage.getItem(SAVE_KEY)).not.toBeNull();

    const view = runtime.reset();
    expect(view.discoveredLandmarks).toHaveLength(0);
    expect(storage.getItem(SAVE_KEY)).toBeNull();
    expect(runtime.foamSaberUnlocked()).toBe(false);
  });
});
