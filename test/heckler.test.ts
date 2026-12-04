import { describe, expect, it } from "vitest";
import type { GameplayWorld } from "../src/game/events/types";
import { createNpcSystem } from "../src/game/npc/system";
import { createSeededRng } from "../src/game/npc/schedule";
import type { NpcContext } from "../src/game/npc/types";
import { createMemoryStorage, createPersistenceSystem } from "../src/game/persistence/system";
import { defaultGameplay, defaultSave, SAVE_VERSION } from "../src/game/persistence/types";
import { createQuestSystem } from "../src/game/quests";
import type { QuestContext } from "../src/game/quests/types";

function world(): GameplayWorld {
  return {
    bounds: { minX: -1300, minZ: -1800, maxX: 1400, maxZ: 1600 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [0, 52], radius: 34, category: "core", description: "" },
      { id: "the-lawn", name: "The Lawn", position: [0, -95], radius: 110, category: "core", description: "" },
    ],
    points: [],
    areas: [{ id: "lawn", outline: [[-22, 10], [22, 10], [22, -200], [-22, -200]], kind: "grass" }],
  };
}

function ctx(x: number, z: number, hour = 12): QuestContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season: "autumn" } };
}

function npcCtx(x: number, z: number, hour = 12): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season: "autumn" } };
}

describe("heckler and mascot combat removal", () => {
  it("never spawns mascots or hecklers, even for long-lived mature state", () => {
    const npcs = createNpcSystem(world(), { rng: createSeededRng(20261204) });
    const allIds = new Set<string>();
    for (let i = 0; i < 300; i += 1) {
      npcs.update(0.1, npcCtx((i % 10) - 5, -95 + (i % 7) * 5, i % 24));
      for (const npc of npcs.npcs) allIds.add(`${npc.kind}:${npc.activity}`);
    }
    expect(npcs.npcs.length).toBeGreaterThan(0);
    expect([...allIds].filter((id) => /^(mascot|heckler):/.test(id))).toEqual([]);
    expect([...allIds].filter((id) => /(taunting|surrendering|tagged|fleeing)/.test(id))).toEqual([]);
  });

  it("exposes no heckler prompt, saber bonk, mascot tag, or combat event API", () => {
    const npcs = createNpcSystem(world()) as unknown as Record<string, unknown>;
    const quests = createQuestSystem(world()) as unknown as Record<string, unknown>;
    expect(npcs.tagNearestMascot).toBeUndefined();
    expect(npcs.bonkNearestHeckler).toBeUndefined();
    expect(quests.recordSaberTag).toBeUndefined();
    expect(quests.recordHecklerRepel).toBeUndefined();
    expect(createQuestSystem(world()).interactions(0, -95, { hourOfDay: 12, season: "autumn" }).some((offer) => offer.id === "heckle-back")).toBe(false);
  });

  it("produces only legitimate neutral interactions and no invisible taunts", () => {
    const npcs = createNpcSystem(world(), { rng: createSeededRng(1) });
    const seen: string[] = [];
    for (let i = 0; i < 120; i += 1) {
      npcs.update(0.1, npcCtx(0, -95, 20));
      seen.push(...npcs.npcs.map((npc) => `${npc.kind}:${npc.activity}`));
    }
    expect(seen.filter((value) => /heckler|taunting/i.test(value))).toEqual([]);
  });

  it("does not treat a bonk, heckle, or wahoowa as gameplay input", () => {
    const quests = createQuestSystem(world());
    const before = quests.capture();
    expect("handleChatMessage" in quests).toBe(false);
    expect(quests.interact("heckle-back", ctx(0, -95))[0]).toMatchObject({ type: "toast", text: "Nothing to do here." });
    expect(quests.capture()).toEqual(before);
  });

  it("migrates and drops heckler, feather, and saber persistence", () => {
    const storage = createMemoryStorage();
    const legacy = defaultSave("2026-11-01T00:00:00Z") as unknown as {
      version: number;
      progress: Record<string, unknown>;
      gameplay: Record<string, unknown>;
    };
    legacy.version = 4;
    legacy.progress.unlockedFoamSaber = true;
    legacy.progress.bestTimesMs = { "homer-dash": 30_000 };
    legacy.gameplay.saberTags = 4;
    legacy.gameplay.saberComboBest = 3;
    legacy.gameplay.hecklersRepelled = 2;
    legacy.gameplay.gobblerFeathers = 9;
    storage.setItem("uva-simulator:save", JSON.stringify(legacy));
    const loaded = createPersistenceSystem({ storage }).load();
    expect(loaded.source).toBe("migrated");
    expect(loaded.save?.version).toBe(SAVE_VERSION);
    expect(loaded.save?.progress).not.toHaveProperty("unlockedFoamSaber");
    expect(loaded.save?.progress).not.toHaveProperty("bestTimesMs");
    for (const key of ["saberTags", "saberComboBest", "hecklersRepelled", "gobblerFeathers"]) {
      expect(loaded.save?.gameplay).not.toHaveProperty(key);
    }
    expect(loaded.save?.gameplay).toEqual(defaultGameplay());
  });
});
