import { describe, expect, it } from "vitest";
import { createGameplayRuntime, HECKLE_BACK_INTERACTION } from "../src/game/core/gameplay";
import type { GameplayWorld } from "../src/game/events/types";
import { createNpcSystem } from "../src/game/npc/system";
import {
  HECKLER_COOLDOWN_SECONDS,
  HECKLER_FLEE_SECONDS,
  HECKLER_LINES,
  HECKLER_LINGER_SECONDS,
  HECKLER_SURRENDER_SECONDS,
  HECKLER_TAUNT_SECONDS,
} from "../src/game/npc/schedule";
import type { NpcContext } from "../src/game/npc/types";
import { createMemoryStorage } from "../src/game/persistence/system";
import { defaultSave } from "../src/game/persistence/types";
import { createQuestSystem } from "../src/game/quests/system";
import { SEVEN_MARKS } from "../src/game/quests/catalog";
import type { GameplayEvent, QuestContext } from "../src/game/quests/types";
import type { Season } from "../src/types/game";

const SAVE_KEY = "uva-simulator:save";

function testWorld(): GameplayWorld {
  return {
    bounds: { minX: -2000, minZ: -2000, maxX: 2000, maxZ: 2000 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [-8.7, 0.2], radius: 45, category: "core", description: "" },
      { id: "the-lawn", name: "The Lawn", position: [0, -95], radius: 110, category: "core", description: "" },
      { id: "the-corner", name: "The Corner", position: [314.9, -68.9], radius: 90, category: "student-life", description: "" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -220], radius: 34, category: "academic", description: "" },
      { id: "newcomb-hall", name: "Newcomb Hall", position: [-284.4, 24.4], radius: 45, category: "student-life", description: "" },
      { id: "madison-bowl", name: "Madison Bowl", position: [102.1, 248.8], radius: 80, category: "nature", description: "" },
    ],
    points: [
      { id: "jefferson-statue", position: [0, 34], kind: "artwork" },
      { id: "homer-statue", position: [0, -190], kind: "artwork" },
    ],
    areas: [],
  };
}

function ctx(x: number, z: number, hour = 12.5, season: Season = "autumn"): QuestContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season } };
}

function npcCtx(x: number, z: number, hour = 12.5, season: Season = "autumn", saber = false): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season }, foamSaberUnlocked: saber };
}

function types(events: GameplayEvent[]): string[] {
  return events.map((event) => event.type);
}

/** Luckiest Hokie in the Commonwealth: every roll lands. */
const lucky = () => 0;
/** Never rolls under the spawn chance. */
const unlucky = () => 0.99;

function hecklerRuntime(storage: ReturnType<typeof createMemoryStorage>, rng: () => number = lucky) {
  return createGameplayRuntime(testWorld(), {
    storage,
    now: () => "2026-12-01T00:00:00Z",
    rng,
  });
}

describe("Hokie heckler spawn rules", () => {
  it("appears near a busy landmark on a lucky roll", () => {
    const npcs = createNpcSystem(testWorld(), { rng: lucky });
    npcs.update(0.016, npcCtx(0, -95));
    const heckler = npcs.npcs.find((n) => n.kind === "heckler");
    expect(heckler).toBeDefined();
    expect(heckler?.activity).toBe("taunting");
  });

  it("stays rare: unlucky rolls, deep night, and empty corners see nobody", () => {
    const world = testWorld();
    const night = createNpcSystem(world, { rng: lucky });
    night.update(0.016, npcCtx(0, -95, 3));
    expect(night.npcs.some((n) => n.kind === "heckler")).toBe(false);

    const middle = createNpcSystem(world, { rng: lucky });
    middle.update(0.016, npcCtx(900, 900));
    expect(middle.npcs.some((n) => n.kind === "heckler")).toBe(false);

    const rolls = createNpcSystem(world, { rng: unlucky });
    for (let i = 0; i < 30; i += 1) rolls.update(1, npcCtx(0, -95));
    expect(rolls.npcs.some((n) => n.kind === "heckler")).toBe(false);
  });

  it("never doubles up while one is already holding court", () => {
    const npcs = createNpcSystem(testWorld(), { rng: lucky });
    npcs.update(0.016, npcCtx(0, -95));
    for (let i = 0; i < 20; i += 1) npcs.update(1, npcCtx(0, -95));
    expect(npcs.npcs.filter((n) => n.kind === "heckler")).toHaveLength(1);
  });

  it("waddles home when ignored past its patience", () => {
    const npcs = createNpcSystem(testWorld(), { rng: lucky });
    npcs.update(0.016, npcCtx(0, -95));
    expect(npcs.npcs.some((n) => n.kind === "heckler")).toBe(true);
    npcs.update(HECKLER_LINGER_SECONDS + 1, npcCtx(0, -95));
    const heckler = npcs.npcs.find((n) => n.kind === "heckler");
    expect(heckler?.activity).toBe("fleeing");
    npcs.update(HECKLER_FLEE_SECONDS + 1, npcCtx(0, -95));
    expect(npcs.npcs.some((n) => n.kind === "heckler")).toBe(false);
  });
});

describe("heckler taunts", () => {
  it("chirps once on sight, then on a beat, and drains each line once", () => {
    const npcs = createNpcSystem(testWorld(), { rng: lucky });
    npcs.update(0.016, npcCtx(0, -95));
    const first = npcs.drainEvents();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ type: "heckler-taunt" });
    expect(HECKLER_LINES).toContain(first[0]?.type === "heckler-taunt" ? first[0].line : "");

    expect(npcs.drainEvents()).toHaveLength(0);
    npcs.update(HECKLER_TAUNT_SECONDS + 0.1, npcCtx(0, -95));
    expect(npcs.drainEvents().filter((e) => e.type === "heckler-taunt")).toHaveLength(1);
  });

  it("rides out of the runtime as a typed event plus a toast", () => {
    const runtime = hecklerRuntime(createMemoryStorage());
    runtime.load();
    const events = runtime.updateNpcs(0.016, npcCtx(0, -95));
    expect(types(events)).toContain("heckler-taunt");
    expect(types(events)).toContain("toast");
    const taunt = events.find((e) => e.type === "heckler-taunt");
    expect(taunt && "line" in taunt && HECKLER_LINES.includes(taunt.line)).toBe(true);
  });
});

describe("repelling the heckler", () => {
  it("offers heckle-back in banter range and repels with a comic surrender", () => {
    const storage = createMemoryStorage();
    const runtime = hecklerRuntime(storage);
    runtime.load();
    runtime.updateNpcs(0.016, npcCtx(0, -95));

    const heckler = runtime.npcStates().find((n) => n.kind === "heckler");
    expect(heckler).toBeDefined();
    const px = (heckler?.x ?? 0) + 2;
    const pz = heckler?.z ?? 0;

    const offers = runtime.offers(px, pz, { hourOfDay: 12.5, season: "autumn" });
    expect(offers.map((o) => o.id)).toContain(HECKLE_BACK_INTERACTION);

    const events = runtime.interact(HECKLE_BACK_INTERACTION, ctx(px, pz));
    expect(events.find((e) => e.type === "heckler-repelled")).toMatchObject({ manner: "heckle" });
    expect(events.filter((e) => e.type === "toast").length).toBeGreaterThanOrEqual(2);
    expect(types(events)).toContain("bucket-item-completed");

    const view = runtime.questView();
    expect(view.hecklersRepelled).toBe(1);
    expect(view.hokieFeather).toBe(true);
    expect(view.bucketCompleted).toContain("defend-the-grounds");

    expect(runtime.npcStates().find((n) => n.id === heckler?.id)?.activity).toBe("surrendering");
    runtime.updateNpcs(HECKLER_SURRENDER_SECONDS + 0.2, npcCtx(px, pz));
    expect(runtime.npcStates().find((n) => n.id === heckler?.id)?.activity).toBe("fleeing");
  });

  it("drops the Gobbler Feather only once", () => {
    const quests = createQuestSystem(testWorld());
    const first = quests.recordHecklerRepel("heckle");
    expect(first.filter((e) => e.type === "toast")).toHaveLength(2);
    const second = quests.recordHecklerRepel("bonk");
    expect(second.find((e) => e.type === "heckler-repelled")).toMatchObject({ manner: "bonk" });
    expect(second.filter((e) => e.type === "toast")).toHaveLength(1);
    expect(quests.snapshot().hecklersRepelled).toBe(2);
  });

  it("bonks the heckler with the foam saber once it is unlocked", () => {
    const storage = createMemoryStorage();
    const save = defaultSave("2026-12-01T00:00:00Z");
    save.progress.foundSevenMarks = SEVEN_MARKS.map((mark) => mark.id);
    save.progress.unlockedFoamSaber = true;
    save.progress.unlockedGlide = true;
    save.gameplay.sevenAwakened = true;
    storage.setItem(SAVE_KEY, JSON.stringify(save));

    const runtime = hecklerRuntime(storage);
    const { view } = runtime.load();
    expect(view.unlockedFoamSaber).toBe(true);

    runtime.updateNpcs(0.016, npcCtx(0, -95));
    const heckler = runtime.npcStates().find((n) => n.kind === "heckler");
    expect(heckler).toBeDefined();

    const events = runtime.swing(heckler?.x ?? 0, heckler?.z ?? 0);
    expect(events.find((e) => e.type === "heckler-repelled")).toMatchObject({ manner: "bonk" });
    expect(runtime.questView().hecklersRepelled).toBe(1);
  });

  it("keeps the foam saber sealed away from an unarmed swing", () => {
    const runtime = hecklerRuntime(createMemoryStorage());
    runtime.load();
    runtime.updateNpcs(0.016, npcCtx(0, -95));
    const heckler = runtime.npcStates().find((n) => n.kind === "heckler");
    expect(runtime.swing(heckler?.x ?? 0, heckler?.z ?? 0)).toEqual([]);
    expect(runtime.npcStates().find((n) => n.id === heckler?.id)?.activity).toBe("taunting");
  });

  it("heckles back politely when no heckler is close enough to hear", () => {
    const runtime = hecklerRuntime(createMemoryStorage());
    runtime.load();
    const events = runtime.interact(HECKLE_BACK_INTERACTION, ctx(600, 600));
    expect(events[0]).toMatchObject({ type: "toast", tone: "info" });
    expect(runtime.questView().hecklersRepelled).toBe(0);
  });

  it("respects the cooldown before another heckler dares the trip", () => {
    const runtime = hecklerRuntime(createMemoryStorage());
    runtime.load();
    runtime.updateNpcs(0.016, npcCtx(0, -95));
    const heckler = runtime.npcStates().find((n) => n.kind === "heckler");
    runtime.interact(HECKLE_BACK_INTERACTION, ctx(heckler?.x ?? 0, heckler?.z ?? 0));

    // The cooldown runs from the heckler's exit (~7s after the repel), so
    // the Commonwealth stays quiet well past the raw cooldown constant.
    for (let i = 0; i < HECKLER_COOLDOWN_SECONDS - 10; i += 1) {
      runtime.updateNpcs(1, npcCtx(0, -95));
    }
    expect(runtime.npcStates().some((n) => n.kind === "heckler")).toBe(false);

    for (let i = 0; i < 25; i += 1) runtime.updateNpcs(1, npcCtx(0, -95));
    expect(runtime.npcStates().some((n) => n.kind === "heckler")).toBe(true);
  });
});

describe("heckler persistence and pause", () => {
  it("round-trips the repel tally, feather, and bucket entry through a save", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    const runtime = hecklerRuntime(storage);
    runtime.load();
    runtime.updateNpcs(0.016, npcCtx(0, -95));
    const heckler = runtime.npcStates().find((n) => n.kind === "heckler");
    runtime.interact(HECKLE_BACK_INTERACTION, ctx(heckler?.x ?? 0, heckler?.z ?? 0));

    const saved = JSON.parse(storage.getItem(SAVE_KEY) ?? "null") as {
      gameplay: { hecklersRepelled: number; bucketCompleted: string[] };
    };
    expect(saved.gameplay.hecklersRepelled).toBe(1);
    expect(saved.gameplay.bucketCompleted).toContain("defend-the-grounds");

    const restored = createGameplayRuntime(world, {
      storage,
      now: () => "2026-12-01T00:00:00Z",
      rng: lucky,
    });
    const { source, view } = restored.load();
    expect(source).toBe("loaded");
    expect(view.hecklersRepelled).toBe(1);
    expect(view.hokieFeather).toBe(true);
    expect(view.bucketCompleted).toContain("defend-the-grounds");
  });

  it("migrates a version-3 save with the heckler tally starting at zero", () => {
    const storage = createMemoryStorage();
    const v3 = defaultSave("2026-11-30T00:00:00Z") as unknown as {
      version: number;
      gameplay: Record<string, unknown>;
    };
    v3.version = 3;
    delete v3.gameplay.hecklersRepelled;
    storage.setItem(SAVE_KEY, JSON.stringify(v3));

    const runtime = createGameplayRuntime(testWorld(), {
      storage,
      now: () => "2026-12-01T00:00:00Z",
    });
    const { source, view } = runtime.load();
    expect(source).toBe("migrated");
    expect(view.hecklersRepelled).toBe(0);
    expect(view.hokieFeather).toBe(false);
  });

  it("freezes hecklers and taunts while dt is zero", () => {
    const npcs = createNpcSystem(testWorld(), { rng: lucky });
    npcs.update(0.016, npcCtx(0, -95));
    const heckler = npcs.npcs.find((n) => n.kind === "heckler");
    expect(heckler).toBeDefined();
    npcs.drainEvents();

    for (let i = 0; i < 30; i += 1) npcs.update(0, npcCtx(0, -95));
    expect(npcs.drainEvents()).toHaveLength(0);
    expect(npcs.npcs.find((n) => n.id === heckler?.id)?.x).toBe(heckler?.x);

    const bonked = npcs.bonkNearestHeckler(heckler?.x ?? 0, heckler?.z ?? 0, 10);
    expect(bonked?.activity).toBe("surrendering");
    for (let i = 0; i < 30; i += 1) npcs.update(0, npcCtx(0, -95));
    expect(npcs.npcs.find((n) => n.id === heckler?.id)?.activity).toBe("surrendering");
  });
});
