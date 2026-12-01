import { describe, expect, it } from "vitest";
import { createEventRegistry } from "../src/game/events/registry";
import type { EventContext, GameplayWorld } from "../src/game/events/types";
import { createNpcSystem } from "../src/game/npc/system";
import { createSeededRng } from "../src/game/npc/schedule";
import type { NpcContext } from "../src/game/npc/types";
import { createMemoryStorage, createPersistenceSystem } from "../src/game/persistence/system";
import { defaultSave, type PersistedSave } from "../src/game/persistence/types";
import { createQuestSystem } from "../src/game/quests/system";
import { SEVEN_MARKS } from "../src/game/quests/catalog";
import { resolveAnchor } from "../src/game/events/world";
import type { GameplayEvent, QuestContext } from "../src/game/quests/types";
import type { Season } from "../src/types/game";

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

function eventCtx(x: number, z: number, hour: number, season: Season): EventContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season } };
}

function types(events: GameplayEvent[]): string[] {
  return events.map((event) => event.type);
}

describe("landmark discovery and bucket list", () => {
  it("discovers a landmark inside its radius exactly once", () => {
    const quests = createQuestSystem(testWorld());
    const first = quests.update(0.1, ctx(0, 52));
    expect(types(first)).toContain("landmark-discovered");
    const discovered = first.find((e) => e.type === "landmark-discovered");
    expect(discovered).toMatchObject({ landmarkId: "rotunda", name: "Rotunda" });
    expect(quests.snapshot().discoveredLandmarks).toContain("rotunda");
    expect(quests.update(0.1, ctx(0, 52)).filter((e) => e.type === "landmark-discovered")).toHaveLength(0);
  });

  it("does not discover distant landmarks", () => {
    const quests = createQuestSystem(testWorld());
    const events = quests.update(0.1, ctx(600, 600));
    expect(events.filter((e) => e.type === "landmark-discovered")).toHaveLength(0);
  });

  it("completes bucket entries as goals are met", () => {
    const quests = createQuestSystem(testWorld());
    const events = quests.update(0.1, ctx(0, 52));
    const bucket = events.find((e) => e.type === "bucket-item-completed");
    expect(bucket).toMatchObject({ id: "first-steps" });
    expect(quests.snapshot().bucketCompleted).toContain("first-steps");
  });
});

describe("timed runs", () => {
  it("requires standing at the start line", () => {
    const quests = createQuestSystem(testWorld());
    const events = quests.interact("run-start:homer-dash", ctx(500, 500));
    expect(events[0]).toMatchObject({ type: "toast", tone: "warn" });
    expect(quests.snapshot().activeRunId).toBeNull();
  });

  it("finishes, records elapsed and medal, and keeps the best time", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const started = quests.interact("run-start:homer-dash", ctx(0, -190));
    expect(types(started)).toContain("run-started");
    expect(quests.snapshot().activeRunId).toBe("homer-dash");

    const finished = quests.update(30, ctx(0, 52));
    const finish = finished.find((e) => e.type === "run-finished");
    expect(finish).toMatchObject({ runId: "homer-dash", medal: "gold", best: true });
    expect(quests.snapshot().bestTimesMs["homer-dash"]).toBe(30_000);
    expect(quests.snapshot().runsCompleted).toContain("homer-dash");
    expect(quests.snapshot().activeRunId).toBeNull();
    expect(quests.snapshot().bucketCompleted).toContain("homer-dash");

    quests.interact("run-start:homer-dash", ctx(0, -190));
    quests.update(40, ctx(0, 52));
    expect(quests.snapshot().bestTimesMs["homer-dash"]).toBe(30_000);
  });

  it("abandons a run when the player strays too far from the finish", () => {
    const quests = createQuestSystem(testWorld());
    quests.interact("run-start:homer-dash", ctx(0, -190));
    const events = quests.update(0.5, ctx(900, 900));
    expect(events.find((e) => e.type === "run-abandoned")).toMatchObject({ runId: "homer-dash" });
    expect(quests.snapshot().activeRunId).toBeNull();
  });

  it("exposes run start interactions near the line only", () => {
    const quests = createQuestSystem(testWorld());
    const offers = quests.interactions(0, -190, { hourOfDay: 12, season: "autumn" });
    expect(offers.map((o) => o.id)).toContain("run-start:homer-dash");
    const farOffers = quests.interactions(500, 500, { hourOfDay: 12, season: "autumn" });
    expect(farOffers.filter((o) => o.id.startsWith("run-start:"))).toHaveLength(0);
  });
});

describe("Beta Bridge repaint", () => {
  it("walks set -> painting -> drying -> set and advances the catalog", () => {
    const quests = createQuestSystem(testWorld());
    const bridgeCtx = ctx(350, 420);
    const begin = quests.interact("beta-bridge", bridgeCtx);
    expect(begin).toMatchObject([{ type: "paint-started", index: 1 }]);
    expect(quests.snapshot().paintPhase).toBe("painting");
    expect(quests.interact("beta-bridge", bridgeCtx)).toHaveLength(0);

    quests.update(2.6, bridgeCtx);
    expect(quests.snapshot().paintPhase).toBe("drying");
    const applied = quests.update(8.1, bridgeCtx);
    const paint = applied.find((e) => e.type === "paint-applied");
    expect(paint).toMatchObject({ index: 1, remote: false, name: "Cavalier Blue" });
    expect(quests.snapshot().paintIndex).toBe(1);
    expect(quests.snapshot().paintsApplied).toBe(1);
    expect(quests.snapshot().bucketCompleted).toContain("beta-artist");
  });

  it("applies remote repaints immediately without touching local stats", () => {
    const quests = createQuestSystem(testWorld());
    const events = quests.applyRemotePaint(4);
    expect(events).toMatchObject([{ type: "paint-applied", index: 4, remote: true }]);
    expect(quests.snapshot().paintIndex).toBe(4);
    expect(quests.snapshot().paintsApplied).toBe(0);
    expect(quests.snapshot().bucketCompleted).not.toContain("beta-artist");
  });
});

describe("Seven Society hidden progression", () => {
  it("wakes on the phrase at any hour and offers no marks while dormant", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const markPos = resolveAnchor(world, SEVEN_MARKS[0]!.anchor);
    const dormantEvents = quests.update(0.1, ctx(markPos[0], markPos[1]));
    expect(dormantEvents.filter((e) => e.type === "seven-mark-found")).toHaveLength(0);

    const events = quests.handleChatMessage("wa-HOO-wa!!");
    expect(events[0]).toMatchObject({ type: "seven-awakened", how: "phrase" });
    expect(quests.snapshot().secretStage).toBe("awakened");
    expect(quests.snapshot().bucketCompleted).toContain("seven-awakened");
  });

  it("gates the Jefferson statue ritual to after dusk", () => {
    const quests = createQuestSystem(testWorld());
    const day = quests.interact("jefferson-statue", ctx(0, 34, 12));
    expect(day[0]).toMatchObject({ type: "toast" });
    expect(quests.snapshot().secretStage).toBe("dormant");

    const night = quests.interact("jefferson-statue", ctx(0, 34, 20));
    expect(types(night)).toContain("seven-awakened");
    expect(quests.snapshot().secretStage).toBe("awakened");

    const again = quests.interact("jefferson-statue", ctx(0, 34, 20));
    expect(again[0]).toMatchObject({ type: "toast" });
  });

  it("shows the statue interaction only when dormant and dark", () => {
    const quests = createQuestSystem(testWorld());
    const dayOffers = quests.interactions(0, 34, { hourOfDay: 12, season: "autumn" });
    expect(dayOffers.map((o) => o.id)).not.toContain("jefferson-statue");
    const nightOffers = quests.interactions(0, 34, { hourOfDay: 21, season: "autumn" });
    expect(nightOffers.map((o) => o.id)).toContain("jefferson-statue");
  });

  it("seals after all seven marks and grants glide and the foam saber", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    quests.handleChatMessage("wahoowa");
    for (const mark of SEVEN_MARKS) {
      const [mx, mz] = resolveAnchor(world, mark.anchor);
      const events = quests.update(0.1, ctx(mx, mz));
      if (mark.id === "sigil-jpj") {
        expect(types(events)).toContain("seven-complete");
        expect(types(events)).toContain("unlock-granted");
      }
    }
    const view = quests.snapshot();
    expect(view.secretStage).toBe("sealed");
    expect(view.foundMarks).toHaveLength(7);
    expect(view.unlockedGlide).toBe(true);
    expect(view.unlockedFoamSaber).toBe(true);
    expect(view.bucketCompleted).toEqual(expect.arrayContaining(["all-marks", "glider"]));
  });
});

describe("foam-saber tag", () => {
  it("refuses tags before the saber is unlocked", () => {
    const quests = createQuestSystem(testWorld());
    const events = quests.recordSaberTag();
    expect(events[0]).toMatchObject({ type: "toast", tone: "warn" });
    expect(quests.snapshot().saberTags).toBe(0);
  });

  it("tags mascots, scores combos, and despawns the tagged mascot", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    quests.handleChatMessage("wahoowa");
    for (const mark of SEVEN_MARKS) {
      const [mx, mz] = resolveAnchor(world, mark.anchor);
      quests.update(0.1, ctx(mx, mz));
    }

    const npcs = createNpcSystem(world, { rng: createSeededRng(7) });
    npcs.update(0.016, npcCtx(0, 0, 12, "autumn", true));
    expect(npcs.npcs.some((n) => n.kind === "mascot")).toBe(true);

    const tagged = npcs.tagNearestMascot(0, 0, 200);
    expect(tagged?.activity).toBe("tagged");
    const tagEvents = quests.recordSaberTag();
    expect(tagEvents[0]).toMatchObject({ type: "saber-tag", combo: 1, total: 1 });
    expect(quests.snapshot().bucketCompleted).toContain("saber-debut");

    npcs.update(3, npcCtx(0, 0, 12, "autumn", true));
    expect(tagged?.activity).toBe("fleeing");
    npcs.update(5, npcCtx(0, 0, 12, "autumn", true));
    expect(npcs.npcs.find((n) => n.id === tagged?.id)).toBeUndefined();
  });
});

describe("emotes", () => {
  it("plays emotes, respects the cooldown, and completes the social bucket", () => {
    const quests = createQuestSystem(testWorld());
    quests.update(0.1, ctx(600, 600));
    const first = quests.playEmote("cheer");
    expect(first.map((e) => e.type)).toContain("emote");
    expect(quests.playEmote("dance")).toHaveLength(0);
    quests.update(1.1, ctx(600, 600));
    const second = quests.playEmote("dance");
    expect(second.map((e) => e.type)).toContain("emote");
    expect(quests.snapshot().emotesUsed).toEqual(["cheer", "dance"]);
    expect(quests.snapshot().bucketCompleted).toContain("sociable");
  });
});

describe("persistence", () => {
  it("round-trips a save through storage", () => {
    const storage = createMemoryStorage();
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    const save = defaultSave("2026-12-01T00:00:00Z");
    save.progress.discoveredLandmarks.push("rotunda");
    save.gameplay.saberTags = 3;
    expect(system.save(save)).toBe(true);
    const loaded = system.load();
    expect(loaded.source).toBe("loaded");
    expect(loaded.save.progress.discoveredLandmarks).toEqual(["rotunda"]);
    expect(loaded.save.gameplay.saberTags).toBe(3);
  });

  it("migrates a version-1 save and preserves progress", () => {
    const storage = createMemoryStorage();
    const v1 = {
      version: 1,
      savedAt: "2026-01-01T00:00:00Z",
      progress: {
        discoveredLandmarks: ["rotunda"],
        foundSevenMarks: ["sigil-rotunda"],
        unlockedGlide: false,
        unlockedFoamSaber: false,
        bestTimesMs: { "homer-dash": 42000 },
        betaBridgePaintIndex: 2,
      },
    };
    storage.setItem("uva-simulator:save", JSON.stringify(v1));
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    const loaded = system.load();
    expect(loaded.source).toBe("migrated");
    expect(loaded.save.version).toBe(4);
    expect(loaded.save.progress.bestTimesMs["homer-dash"]).toBe(42000);
    expect(loaded.save.gameplay.sevenAwakened).toBe(false);
  });

  it("recovers from corrupt or foreign data with defaults", () => {
    const storage = createMemoryStorage();
    storage.setItem("uva-simulator:save", "{not json");
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    expect(system.load().source).toBe("recovered");

    storage.setItem("uva-simulator:save", JSON.stringify({ version: 99, progress: {} }));
    const loaded = system.load();
    expect(loaded.source).toBe("recovered");
    expect(loaded.save.progress.discoveredLandmarks).toEqual([]);
  });

  it("rejects saves with malformed fields instead of trusting them", () => {
    const storage = createMemoryStorage();
    const bad: PersistedSave = {
      version: 4,
      savedAt: "now",
      progress: {
        discoveredLandmarks: "rotunda" as unknown as string[],
        foundSevenMarks: [],
        unlockedGlide: false,
        unlockedFoamSaber: false,
        bestTimesMs: {},
        betaBridgePaintIndex: 0,
      },
      gameplay: {
        sevenAwakened: false,
        bucketCompleted: [],
        paintsApplied: 0,
        saberTags: 0,
        saberComboBest: 0,
        emotesUsed: [],
        runsCompleted: [],
        eventsAttended: [],
        echoesFound: [],
        traditionsHonored: [],
        hecklersRepelled: 0,
      },
    };
    storage.setItem("uva-simulator:save", JSON.stringify(bad));
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    expect(system.load().source).toBe("recovered");
  });

  it("reset clears storage and yields defaults", () => {
    const storage = createMemoryStorage();
    const system = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });
    system.save(defaultSave("2026-12-01T00:00:00Z"));
    expect(system.hasSave()).toBe(true);
    const fresh = system.reset();
    expect(fresh.progress.discoveredLandmarks).toEqual([]);
    expect(system.hasSave()).toBe(false);
    expect(system.load().source).toBe("default");
  });

  it("quest capture and restore round-trip through persistence", () => {
    const world = testWorld();
    const storage = createMemoryStorage();
    const persistence = createPersistenceSystem({ storage, now: () => "2026-12-01T00:00:00Z" });

    const quests = createQuestSystem(world);
    quests.update(0.1, ctx(0, 52));
    quests.handleChatMessage("wahoowa");
    const { progress, gameplay } = quests.capture();
    persistence.save({ version: 4, savedAt: "", progress, gameplay });

    const loaded = persistence.load();
    const restored = createQuestSystem(world);
    restored.restore({ progress: loaded.save.progress, gameplay: loaded.save.gameplay });
    const view = restored.snapshot();
    expect(view.discoveredLandmarks).toContain("rotunda");
    expect(view.secretStage).toBe("awakened");
    expect(view.bucketCompleted).toContain("first-steps");
  });
});

describe("world events", () => {
  it("Lighting of the Lawn runs only on winter nights and needs presence", () => {
    const world = testWorld();
    const registry = createEventRegistry(world);
    const summer = registry.update(0.1, eventCtx(0, -95, 20, "summer"));
    expect(summer.windows).not.toContain("lighting-of-the-lawn");
    const winterAway = registry.update(0.1, eventCtx(600, 600, 20, "winter"));
    expect(winterAway.windows).toContain("lighting-of-the-lawn");
    expect(winterAway.active).not.toContain("lighting-of-the-lawn");
    const winterThere = registry.update(0.1, eventCtx(0, -95, 20, "winter"));
    expect(winterThere.entered).toContain("lighting-of-the-lawn");
    const winterDay = registry.update(0.1, eventCtx(0, -95, 12, "winter"));
    expect(winterDay.exited).toContain("lighting-of-the-lawn");
  });

  it("Scott Stadium crowd roars on a schedule while attended", () => {
    const world = testWorld();
    const registry = createEventRegistry(world);
    const ctxAtStadium = eventCtx(-900, 300, 15, "autumn");
    registry.update(0.1, ctxAtStadium);
    let moments = 0;
    for (let i = 0; i < 91; i += 1) {
      moments += registry.update(1, ctxAtStadium).moments.length;
    }
    expect(moments).toBe(1);
    const night = registry.update(0.1, eventCtx(-900, 300, 22, "autumn"));
    expect(night.exited).toContain("scott-stadium-crowd");
  });

  it("quest system surfaces event attendance and crowd moments", () => {
    const world = testWorld();
    const quests = createQuestSystem(world);
    const entered = quests.update(0.1, ctx(-900, 300, 15, "autumn"));
    expect(types(entered)).toContain("event-entered");
    expect(quests.snapshot().eventsAttended).toContain("scott-stadium-crowd");
    expect(quests.snapshot().bucketCompleted).toContain("gameday");
  });
});

describe("NPC scheduling", () => {
  it("scales walker density by hour", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, -95, 12.5));
    const dayWalkers = npcs.npcs.filter((n) => n.kind === "walker").length;
    expect(dayWalkers).toBe(14);
    npcs.update(0.016, npcCtx(0, -95, 3));
    const nightWalkers = npcs.npcs.filter((n) => n.kind === "walker").length;
    expect(nightWalkers).toBe(2);
  });

  it("gates sitters, frisbee, and singers by their windows", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, -95, 12));
    expect(npcs.npcs.some((n) => n.kind === "sitter")).toBe(true);
    expect(npcs.npcs.some((n) => n.kind === "frisbee")).toBe(true);
    expect(npcs.discs).toHaveLength(1);

    npcs.update(0.016, npcCtx(0, -95, 12, "winter"));
    expect(npcs.npcs.some((n) => n.kind === "frisbee")).toBe(false);
    expect(npcs.discs).toHaveLength(0);

    npcs.update(0.016, npcCtx(0, -95, 2));
    expect(npcs.npcs.some((n) => n.kind === "sitter")).toBe(false);
  });

  it("places the a cappella group near Old Cabell during rehearsal hours", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, -200, 18));
    const singers = npcs.npcs.filter((n) => n.kind === "singer");
    expect(singers).toHaveLength(5);
    expect(singers.every((n) => n.activity === "singing")).toBe(true);
  });

  it("runs the shuttle on its route by day and parks it overnight", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0, 12));
    const shuttle = npcs.npcs.find((n) => n.kind === "shuttle");
    expect(shuttle?.activity).toBe("driving");
    const beforeX = shuttle?.x ?? 0;
    const beforeZ = shuttle?.z ?? 0;
    npcs.update(2, npcCtx(0, 0, 12));
    const moved =
      Math.abs((shuttle?.x ?? 0) - beforeX) + Math.abs((shuttle?.z ?? 0) - beforeZ);
    expect(moved).toBeGreaterThan(0);
    npcs.update(0.016, npcCtx(0, 0, 3));
    expect(shuttle?.activity).toBe("parked");
  });

  it("keeps mascots away until the foam saber is unlocked", () => {
    const world = testWorld();
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0, 12, "autumn", false));
    expect(npcs.npcs.some((n) => n.kind === "mascot")).toBe(false);
    npcs.update(0.016, npcCtx(0, 0, 12, "autumn", true));
    expect(npcs.npcs.some((n) => n.kind === "mascot")).toBe(true);
  });
});
