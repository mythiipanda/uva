import { describe, expect, it } from "vitest";
import { createGameplayRuntime } from "../src/game/core/gameplay";
import type { GameplayWorld } from "../src/game/events/types";
import { resolveAnchor } from "../src/game/events/world";
import { createNpcSystem } from "../src/game/npc/system";
import { classRush, createSeededRng } from "../src/game/npc/schedule";
import type { NpcContext } from "../src/game/npc/types";
import { createMemoryStorage, createPersistenceSystem } from "../src/game/persistence/system";
import { defaultSave } from "../src/game/persistence/types";
import { createQuestSystem } from "../src/game/quests/system";
import { ECHOES, TRADITIONS } from "../src/game/quests/catalog";
import { TRADITION_PREFIX } from "../src/game/quests/interactions";
import type { GameplayEvent, QuestContext } from "../src/game/quests/types";
import { createInputFrame } from "../src/game/input/types";
import { createFlatCollision } from "../src/game/player/flatCollision";
import { createPlayerController } from "../src/game/player/PlayerController";
import { STRIDE_SPEED_FACTOR } from "../src/game/player/movement";
import type { Season } from "../src/types/game";

const SAVE_KEY = "uva-simulator:save";
const DT = 1 / 60;

function testWorld(): GameplayWorld {
  return {
    bounds: { minX: -2000, minZ: -2000, maxX: 2000, maxZ: 2000 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [-8.7, 0.2], radius: 45, category: "core", description: "" },
      { id: "the-lawn", name: "The Lawn", position: [-107.7, -254.5], radius: 140, category: "core", description: "" },
      { id: "the-corner", name: "The Corner", position: [314.9, -68.9], radius: 90, category: "student-life", description: "" },
      { id: "observatory-hill", name: "Observatory Hill", position: [-1555.4, -12.2], radius: 130, category: "nature", description: "" },
      { id: "davenport-field", name: "Davenport Field", position: [-931.1, 1109.4], radius: 90, category: "athletics", description: "" },
      { id: "madison-bowl", name: "Madison Bowl", position: [102.1, 248.8], radius: 80, category: "nature", description: "" },
      { id: "memorial-to-enslaved-laborers", name: "Memorial to Enslaved Laborers", position: [166.7, -38.0], radius: 35, category: "memorial", description: "" },
      { id: "fralin-museum", name: "The Fralin Museum", position: [32.3, 293.8], radius: 35, category: "academic", description: "" },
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

function echoPosition(world: GameplayWorld, id: string): readonly [number, number] {
  const echo = ECHOES.find((candidate) => candidate.id === id);
  if (!echo) throw new Error(`unknown echo ${id}`);
  return resolveAnchor(world, echo.anchor);
}

function traditionPosition(world: GameplayWorld, id: string): readonly [number, number] {
  const tradition = TRADITIONS.find((candidate) => candidate.id === id);
  if (!tradition) throw new Error(`unknown tradition ${id}`);
  return resolveAnchor(world, tradition.anchor);
}

describe("Grounds echoes", () => {
  it("collects an echo once and reports the remaining count", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const [ex, ez] = echoPosition(world, "echo-rotunda-sing");

    const events = quests.update(0.1, ctx(ex, ez));
    expect(events.find((e) => e.type === "echo-collected")).toMatchObject({
      echoId: "echo-rotunda-sing",
      name: "Rotunda Sing",
      remaining: ECHOES.length - 1,
    });
    expect(quests.snapshot().echoesFound).toContain("echo-rotunda-sing");
    expect(quests.snapshot().bucketCompleted).toContain("first-echo");

    const again = quests.update(0.1, ctx(ex, ez));
    expect(again.filter((e) => e.type === "echo-collected")).toHaveLength(0);
  });

  it("does not collect echoes from a distance", () => {
    const quests = createQuestSystem(testWorld());
    const events = quests.update(0.1, ctx(600, 600));
    expect(events.filter((e) => e.type === "echo-collected")).toHaveLength(0);
  });

  it("grants the Grounds stride when every echo is heard", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    let completed = false;
    for (const echo of ECHOES) {
      const [ex, ez] = resolveAnchor(world, echo.anchor);
      const events = quests.update(0.1, ctx(ex, ez));
      if (types(events).includes("echoes-complete")) completed = true;
    }
    expect(completed).toBe(true);
    const view = quests.snapshot();
    expect(view.echoesFound).toHaveLength(ECHOES.length);
    expect(view.unlockedStride).toBe(true);
    expect(view.bucketCompleted).toEqual(expect.arrayContaining(["echo-hunter", "ground-strider"]));
  });
});

describe("traditions", () => {
  it("offers a tradition inside its window and honors it once", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const [tx, tz] = traditionPosition(world, "memorial-names");

    const offers = quests.interactions(tx, tz, { hourOfDay: 14, season: "autumn" });
    expect(offers.map((o) => o.id)).toContain(`${TRADITION_PREFIX}memorial-names`);

    const honored = quests.interact(`${TRADITION_PREFIX}memorial-names`, ctx(tx, tz, 14));
    expect(honored.find((e) => e.type === "tradition-honored")).toMatchObject({
      traditionId: "memorial-names",
      title: "Names Remembered",
    });
    expect(quests.snapshot().traditionsHonored).toContain("memorial-names");

    const again = quests.interact(`${TRADITION_PREFIX}memorial-names`, ctx(tx, tz, 14));
    expect(again.filter((e) => e.type === "tradition-honored")).toHaveLength(0);
    expect(again[0]).toMatchObject({ type: "toast" });
    expect(quests.interactions(tx, tz, { hourOfDay: 14, season: "autumn" }).map((o) => o.id)).not.toContain(
      `${TRADITION_PREFIX}memorial-names`,
    );
  });

  it("gates traditions to their hours", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const [tx, tz] = traditionPosition(world, "corner-lunch");

    const night = quests.interactions(tx, tz, { hourOfDay: 3, season: "autumn" });
    expect(night.map((o) => o.id)).not.toContain(`${TRADITION_PREFIX}corner-lunch`);

    const day = quests.interactions(tx, tz, { hourOfDay: 12, season: "autumn" });
    expect(day.map((o) => o.id)).toContain(`${TRADITION_PREFIX}corner-lunch`);

    const refused = quests.interact(`${TRADITION_PREFIX}corner-lunch`, ctx(tx, tz, 3));
    expect(refused.filter((e) => e.type === "tradition-honored")).toHaveLength(0);
    expect(quests.snapshot().traditionsHonored).toHaveLength(0);
  });

  it("refuses a tradition from outside its radius", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const refused = quests.interact(`${TRADITION_PREFIX}memorial-names`, ctx(600, 600, 14));
    expect(refused.filter((e) => e.type === "tradition-honored")).toHaveLength(0);
    expect(quests.snapshot().traditionsHonored).toHaveLength(0);
  });

  it("completes the tradition-keeper bucket after four traditions", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    for (const id of ["corner-lunch", "davenport-nine", "madbowl-pickup", "memorial-names"] as const) {
      const [tx, tz] = traditionPosition(world, id);
      quests.interact(`${TRADITION_PREFIX}${id}`, ctx(tx, tz, 14));
    }
    const view = quests.snapshot();
    expect(view.traditionsHonored).toHaveLength(4);
    expect(view.bucketCompleted).toContain("tradition-keeper");
  });
});

describe("discovery feedback", () => {
  it("pings an undiscovered landmark once per approach", () => {
    const quests = createQuestSystem(testWorld());
    // Rotunda at [-8.7, 0.2] radius 45: near band at ~80m, re-arm beyond ~117m.
    const near = ctx(-8.7, 80.2);
    const first = quests.update(0.1, near);
    expect(first.find((e) => e.type === "landmark-nearby")).toMatchObject({
      landmarkId: "rotunda",
      name: "Rotunda",
    });

    const held = quests.update(0.1, near);
    expect(held.filter((e) => e.type === "landmark-nearby")).toHaveLength(0);

    quests.update(0.1, ctx(-8.7, 400));
    const second = quests.update(0.1, near);
    expect(second.filter((e) => e.type === "landmark-nearby" && e.landmarkId === "rotunda")).toHaveLength(1);
  });

  it("stops pinging once the landmark is discovered", () => {
    const quests = createQuestSystem(testWorld());
    quests.update(0.1, ctx(-8.7, 80.2));
    quests.update(0.1, ctx(-8.7, 0.2));
    quests.update(0.1, ctx(-8.7, 400));
    const events = quests.update(0.1, ctx(-8.7, 80.2));
    expect(events.filter((e) => e.type === "landmark-nearby" && e.landmarkId === "rotunda")).toHaveLength(0);
  });
});

describe("NPC schedule depth", () => {
  it("runs joggers on the Lawn during morning and evening only", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });

    npcs.update(0.016, npcCtx(-107.7, -254.5, 8));
    const joggers = npcs.npcs.filter((n) => n.kind === "jogger");
    expect(joggers).toHaveLength(4);
    expect(joggers.every((n) => n.activity === "jogging")).toBe(true);

    const before = joggers.map((n) => [n.x, n.z] as const);
    for (let i = 0; i < 60; i += 1) npcs.update(DT, npcCtx(-107.7, -254.5, 8));
    const moved = joggers.some((n, i) => Math.hypot(n.x - (before[i]?.[0] ?? 0), n.z - (before[i]?.[1] ?? 0)) > 0.5);
    expect(moved).toBe(true);

    npcs.update(0.016, npcCtx(-107.7, -254.5, 12.5));
    expect(npcs.npcs.some((n) => n.kind === "jogger")).toBe(false);
  });

  it("surges walkers during the class-change rush", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0, 12.5));
    const baseWalkers = npcs.npcs.filter((n) => n.kind === "walker").length;
    expect(baseWalkers).toBe(14);

    npcs.update(0.016, npcCtx(0, 0, 12.05));
    const rushWalkers = npcs.npcs.filter((n) => n.kind === "walker").length;
    expect(rushWalkers).toBe(baseWalkers + 6);
  });

  it("identifies rush windows around the top of the hour", () => {
    const clock = (hourOfDay: number) => ({ hourOfDay, season: "autumn" as const });
    expect(classRush(clock(12.05))).toBe(true);
    expect(classRush(clock(12.85))).toBe(true);
    expect(classRush(clock(12.5))).toBe(false);
    expect(classRush(clock(3))).toBe(false);
    expect(classRush(clock(6.5))).toBe(false);
  });
});

describe("Grounds stride", () => {
  it("sprints faster with the stride unlock", () => {
    const collision = createFlatCollision();
    const normal = createPlayerController();
    const strider = createPlayerController({ strideUnlocked: true });
    const sprint = { ...createInputFrame(), moveZ: 1, sprint: true };
    for (let i = 0; i < 90; i += 1) {
      normal.update(DT, sprint, collision);
      strider.update(DT, sprint, collision);
    }
    expect(Math.abs(strider.transform.z)).toBeGreaterThan(Math.abs(normal.transform.z) * (STRIDE_SPEED_FACTOR - 0.03));
  });

  it("toggles back off with setStrideUnlocked", () => {
    const collision = createFlatCollision();
    const strider = createPlayerController({ strideUnlocked: true });
    strider.setStrideUnlocked(false);
    const normal = createPlayerController();
    const sprint = { ...createInputFrame(), moveZ: 1, sprint: true };
    for (let i = 0; i < 90; i += 1) {
      strider.update(DT, sprint, collision);
      normal.update(DT, sprint, collision);
    }
    expect(Math.abs(strider.transform.z - normal.transform.z)).toBeLessThan(0.5);
  });
});

describe("pause semantics", () => {
  it("keeps timers frozen when dt is zero", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const bridgeCtx = ctx(350, 420);
    quests.interact("beta-bridge", bridgeCtx);
    expect(quests.snapshot().paintPhase).toBe("painting");
    for (let i = 0; i < 30; i += 1) quests.update(0, bridgeCtx);
    expect(quests.snapshot().paintPhase).toBe("painting");
  });

  it("keeps NPC positions frozen when dt is zero", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(-107.7, -254.5, 8));
    const before = npcs.npcs.map((n) => [n.x, n.z] as const);
    for (let i = 0; i < 10; i += 1) npcs.update(0, npcCtx(-107.7, -254.5, 8));
    for (const [i, npc] of npcs.npcs.entries()) {
      expect(npc.x).toBe(before[i]?.[0]);
      expect(npc.z).toBe(before[i]?.[1]);
    }
  });
});

describe("traditions persistence", () => {
  it("round-trips echoes and traditions through a version-3 save", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    const runtime = createGameplayRuntime(world, {
      storage,
      now: () => "2026-12-01T00:00:00Z",
      rng: createSeededRng(7),
    });
    runtime.load();

    const [ex, ez] = echoPosition(world, "echo-rotunda-sing");
    runtime.update(0.1, ctx(ex, ez));
    const [tx, tz] = traditionPosition(world, "memorial-names");
    runtime.interact(`${TRADITION_PREFIX}memorial-names`, ctx(tx, tz, 14));

    const raw = storage.getItem(SAVE_KEY);
    expect(raw).not.toBeNull();
    const saved = JSON.parse(raw as string) as { version: number; gameplay: { echoesFound: string[]; traditionsHonored: string[] } };
    expect(saved.version).toBe(4);
    expect(saved.gameplay.echoesFound).toContain("echo-rotunda-sing");
    expect(saved.gameplay.traditionsHonored).toContain("memorial-names");

    const restored = createGameplayRuntime(world, {
      storage,
      now: () => "2026-12-01T00:00:00Z",
      rng: createSeededRng(7),
    });
    const { source, view } = restored.load();
    expect(source).toBe("loaded");
    expect(view.echoesFound).toContain("echo-rotunda-sing");
    expect(view.traditionsHonored).toContain("memorial-names");
    expect(view.bucketCompleted).toContain("first-echo");
  });

  it("migrates a version-2 save, starting echoes and traditions empty", () => {
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 2,
        savedAt: "2026-11-30T00:00:00Z",
        progress: {
          discoveredLandmarks: ["rotunda"],
          foundSevenMarks: [],
          unlockedGlide: false,
          unlockedFoamSaber: false,
          bestTimesMs: {},
          betaBridgePaintIndex: 0,
        },
        gameplay: {
          sevenAwakened: false,
          bucketCompleted: ["first-steps"],
          paintsApplied: 0,
          saberTags: 0,
          saberComboBest: 0,
          emotesUsed: [],
          runsCompleted: [],
          eventsAttended: [],
        },
      }),
    );
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    const loaded = system.load();
    expect(loaded.source).toBe("migrated");
    expect(loaded.save.version).toBe(4);
    expect(loaded.save.gameplay.echoesFound).toEqual([]);
    expect(loaded.save.gameplay.traditionsHonored).toEqual([]);
    expect(loaded.save.gameplay.bucketCompleted).toContain("first-steps");
  });

  it("recovers when the new lists are malformed", () => {
    const storage = createMemoryStorage();
    const bad = defaultSave("2026-12-01T00:00:00Z");
    (bad.gameplay as { echoesFound: unknown }).echoesFound = "not-an-array";
    storage.setItem(SAVE_KEY, JSON.stringify(bad));
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    expect(system.load().source).toBe("recovered");
  });

  it("restores the stride unlock from a fully echoed save", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    const save = defaultSave("2026-12-01T00:00:00Z");
    save.gameplay.echoesFound = ECHOES.map((echo) => echo.id);
    storage.setItem(SAVE_KEY, JSON.stringify(save));

    const runtime = createGameplayRuntime(world, { storage, now: () => "2026-12-01T00:00:00Z" });
    const { view } = runtime.load();
    expect(view.unlockedStride).toBe(true);
    // Derived buckets reconcile on the next update tick.
    runtime.update(0.001, ctx(600, 600));
    expect(runtime.questView().bucketCompleted).toContain("ground-strider");
  });
});
