import { describe, expect, it } from "vitest";
import type { GameplayWorld } from "../src/game/events/types";
import { createNpcSystem } from "../src/game/npc/system";
import { createSeededRng } from "../src/game/npc/schedule";
import type { NpcContext } from "../src/game/npc/types";
import { createMemoryStorage, createPersistenceSystem } from "../src/game/persistence/system";
import { defaultGameplay, defaultSave, SAVE_VERSION } from "../src/game/persistence/types";
import { BETA_BRIDGE_INTERACTION, TRADITION_PREFIX, createQuestSystem } from "../src/game/quests";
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

function npcCtx(x: number, z: number, hour = 12, season: Season = "autumn"): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season } };
}

function types(events: GameplayEvent[]): string[] {
  return events.map((event) => event.type);
}

function forbiddenTypes(events: GameplayEvent[]): string[] {
  const forbidden = new Set([
    "run-started",
    "run-finished",
    "run-abandoned",
    "seven-awakened",
    "seven-mark-found",
    "seven-complete",
    "unlock-granted",
    "saber-tag",
    "echo-collected",
    "echoes-complete",
    "heckler-taunt",
    "heckler-repelled",
  ]);
  return types(events).filter((type) => forbidden.has(type));
}

describe("landmark discovery and bucket list", () => {
  it("discovers landmarks once and completes place-true milestones", () => {
    const quests = createQuestSystem(testWorld());
    const events = quests.update(0.1, ctx(0, 52));
    expect(types(events)).toContain("landmark-discovered");
    expect(types(events)).toContain("bucket-item-completed");
    expect(quests.snapshot().discoveredLandmarks).toContain("rotunda");
    expect(quests.snapshot().bucketCompleted).toContain("first-steps");
    expect(quests.update(0.1, ctx(0, 52)).filter((e) => e.type === "landmark-discovered")).toHaveLength(0);
  });

  it("completes explorer after six legitimate discoveries", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    for (const landmark of world.landmarks) quests.update(0.1, ctx(landmark.position[0], landmark.position[1]));
    expect(quests.snapshot().bucketCompleted).toContain("explorer");
  });

  it("contains only legitimate bucket entries", () => {
    const quests = createQuestSystem(testWorld());
    quests.update(0.1, ctx(0, 52));
    expect(quests.snapshot().bucketCompleted).not.toEqual(
      expect.arrayContaining(["homer-dash", "seven-awakened", "all-marks", "glider", "saber-debut", "first-echo", "echo-hunter", "ground-strider", "defend-the-grounds"]),
    );
  });
});

describe("Beta Bridge and emotes", () => {
  it("runs the repaint cycle and tracks only the player's own applications", () => {
    const quests = createQuestSystem(testWorld());
    const bridgeCtx = ctx(350, 420);
    expect(types(quests.interact(BETA_BRIDGE_INTERACTION, bridgeCtx))).toContain("paint-started");
    quests.update(2.6, bridgeCtx);
    const events = quests.update(8.1, bridgeCtx);
    expect(events.find((e) => e.type === "paint-applied")).toMatchObject({ index: 1, remote: false });
    expect(quests.snapshot().paintsApplied).toBe(1);
    expect(quests.snapshot().bucketCompleted).toContain("beta-artist");
  });

  it("uses emotes as themselves, with a cooldown and sociable milestone", () => {
    const quests = createQuestSystem(testWorld());
    expect(types(quests.playEmote("wave"))).toContain("emote");
    expect(quests.playEmote("cheer")).toEqual([]);
    expect(quests.snapshot().emotesUsed).toEqual(["wave"]);
    expect(quests.snapshot().bucketCompleted).toContain("sociable");
  });
});

describe("product-truth absence boundaries", () => {
  it("exposes no chat-to-progression input for wahoowa or any other text", () => {
    const quests = createQuestSystem(testWorld());
    expect("handleChatMessage" in quests).toBe(false);
    expect(quests.snapshot()).not.toHaveProperty("secretStage");
  });

  it("produces no sigil, echo, run, combat, or heckler events while crossing former hotspots", () => {
    const quests = createQuestSystem(testWorld());
    const spots: Array<[number, number]> = [
      [0, 34],
      [0, -190],
      [0, 52],
      [210, 0],
      [350, 420],
    ];
    const events: GameplayEvent[] = [];
    for (const [x, z] of spots) events.push(...quests.update(0.1, ctx(x, z, 21)));
    expect(forbiddenTypes(events)).toEqual([]);
    expect(quests.snapshot()).not.toHaveProperty("foundMarks");
    expect(quests.snapshot()).not.toHaveProperty("echoesFound");
    expect(quests.snapshot()).not.toHaveProperty("bestTimesMs");
    expect(quests.snapshot()).not.toHaveProperty("unlockedGlide");
    expect(quests.snapshot()).not.toHaveProperty("unlockedFoamSaber");
  });

  it("offers no skyline, statue-secret, heckle, or timed-run interaction", () => {
    const quests = createQuestSystem(testWorld());
    const offers = [
      ...quests.interactions(0, 34, { hourOfDay: 21, season: "autumn" }),
      ...quests.interactions(0, -190, { hourOfDay: 12, season: "autumn" }),
    ];
    expect(offers.map((offer) => offer.id)).not.toEqual(
      expect.arrayContaining(["jefferson-statue", "heckle-back", "run-start:homer-dash"]),
    );
    expect(offers.some((offer) => offer.id.startsWith("skyline:"))).toBe(false);
  });

  it("has no quest-system combat or timed-run methods", () => {
    const quests = createQuestSystem(testWorld()) as unknown as Record<string, unknown>;
    for (const key of ["recordSaberTag", "recordHecklerRepel", "cancelRun"]) expect(quests[key]).toBeUndefined();
  });
});

describe("persistence", () => {
  it("round-trips only legitimate progress", () => {
    const storage = createMemoryStorage();
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    system.save(
      { discoveredLandmarks: ["rotunda"], betaBridgePaintIndex: 3 },
      { ...defaultGameplay(), bucketCompleted: ["first-steps"], paintsApplied: 2, emotesUsed: ["wave"], traditionsHonored: ["memorial-names"] },
    );
    const loaded = system.load();
    expect(loaded.source).toBe("loaded");
    expect(loaded.save?.version).toBe(SAVE_VERSION);
    expect(loaded.save?.progress).toEqual({ discoveredLandmarks: ["rotunda"], betaBridgePaintIndex: 3 });
    expect(loaded.save?.gameplay.paintsApplied).toBe(2);
    expect(loaded.save?.gameplay).not.toHaveProperty("saberTags");
  });

  it("migrates legacy saves by preserving allowed progress and stripping prohibited fields", () => {
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 4,
        savedAt: "2026-11-30T00:00:00Z",
        progress: {
          discoveredLandmarks: ["rotunda", "the-lawn"],
          foundSevenMarks: ["mark-1", "mark-2"],
          unlockedGlide: true,
          unlockedFoamSaber: true,
          bestTimesMs: { "homer-dash": 40000 },
          betaBridgePaintIndex: 3,
        },
        gameplay: {
          sevenAwakened: true,
          bucketCompleted: ["first-steps", "all-marks", "glider"],
          paintsApplied: 2,
          saberTags: 5,
          saberComboBest: 3,
          emotesUsed: ["wave"],
          runsCompleted: ["homer-dash"],
          eventsAttended: [],
          echoesFound: ["echo-rotunda-sing"],
          hecklersRepelled: 2,
          traditionsHonored: ["memorial-names"],
        },
      }),
    );
    const system = createPersistenceSystem({ storage });
    const loaded = system.load();
    expect(loaded.source).toBe("migrated");
    expect(loaded.save?.version).toBe(SAVE_VERSION);
    expect(loaded.save?.progress).toEqual({ discoveredLandmarks: ["rotunda", "the-lawn"], betaBridgePaintIndex: 3 });
    expect(loaded.save?.progress).not.toHaveProperty("foundSevenMarks");
    expect(loaded.save?.progress).not.toHaveProperty("unlockedGlide");
    expect(loaded.save?.progress).not.toHaveProperty("bestTimesMs");
    expect(loaded.save?.gameplay).toEqual({
      bucketCompleted: ["first-steps"],
      paintsApplied: 2,
      emotesUsed: ["wave"],
      eventsAttended: [],
      traditionsHonored: ["memorial-names"],
    });
    expect(loaded.save?.gameplay).not.toHaveProperty("sevenAwakened");
    expect(loaded.save?.gameplay).not.toHaveProperty("echoesFound");
    expect(loaded.save?.gameplay).not.toHaveProperty("hecklersRepelled");
    const rewritten = storage.getItem(SAVE_KEY) ?? "";
    expect(rewritten).not.toContain("foundSevenMarks");
    expect(rewritten).not.toContain("unlockedFoamSaber");
    expect(rewritten).not.toContain("echoesFound");
    expect(rewritten).not.toContain("all-marks");
  });

  it("drops retired bucket entries when the quest system restores migrated state", () => {
    const quests = createQuestSystem(testWorld());
    quests.restore({
      progress: { discoveredLandmarks: [], betaBridgePaintIndex: 0 },
      gameplay: {
        ...defaultGameplay(),
        bucketCompleted: ["first-steps", "all-marks", "glider", "echo-hunter"],
      },
    });
    expect(quests.snapshot().bucketCompleted).toEqual(["first-steps"]);
  });

  it("rejects malformed modern saves instead of guessing", () => {
    const storage = createMemoryStorage();
    const save = defaultSave("2026-12-01T00:00:00Z") as unknown as { gameplay: Record<string, unknown> };
    save.gameplay.paintsApplied = -1;
    storage.setItem(SAVE_KEY, JSON.stringify(save));
    expect(createPersistenceSystem({ storage }).load().source).toBe("corrupt");
    expect(storage.getItem(SAVE_KEY)).toBe(JSON.stringify(save));
  });
});

describe("ambient NPC life", () => {
  it("spawns walkers, sitters, singers, joggers, and a shuttle without combat actors", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, -95, 12));
    expect(npcs.npcs.length).toBeGreaterThan(0);
    expect(npcs.npcs.some((n) => n.kind === "walker")).toBe(true);
    expect(npcs.npcs.some((n) => (n.kind as string) === "mascot")).toBe(false);
    expect(npcs.npcs.some((n) => (n.kind as string) === "heckler")).toBe(false);
    expect(npcs.npcs.some((n) => ["taunting", "surrendering", "tagged", "fleeing"].includes(n.activity))).toBe(false);
  });

  it("keeps the shuttle on its route by day and parks it overnight", () => {
    const npcs = createNpcSystem(testWorld(), { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0, 12));
    const shuttle = npcs.npcs.find((n) => n.kind === "shuttle");
    expect(shuttle?.activity).toBe("driving");
    npcs.update(0.016, npcCtx(0, 0, 3));
    expect(shuttle?.activity).toBe("parked");
  });

  it("exposes no mascot or heckler combat methods", () => {
    const npcs = createNpcSystem(testWorld()) as unknown as Record<string, unknown>;
    expect(npcs.tagNearestMascot).toBeUndefined();
    expect(npcs.bonkNearestHeckler).toBeUndefined();
    expect(npcs.drainEvents).toBeUndefined();
  });
});

describe("tradition contract smoke", () => {
  it("keeps tradition interactions in the legitimate interaction surface", () => {
    const quests = createQuestSystem(testWorld());
    const offers = quests.interactions(210, 14, { hourOfDay: 14, season: "autumn" });
    expect(offers.map((offer) => offer.id)).toContain(`${TRADITION_PREFIX}memorial-names`);
  });
});
