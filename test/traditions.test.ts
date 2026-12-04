import { describe, expect, it } from "vitest";
import type { GameplayWorld } from "../src/game/events/types";
import { BETA_BRIDGE_INTERACTION, TRADITION_PREFIX, createQuestSystem } from "../src/game/quests";
import { TRADITIONS } from "../src/game/quests/catalog";
import type { GameplayEvent, QuestContext } from "../src/game/quests/types";
import type { Season } from "../src/types/game";

function world(): GameplayWorld {
  return {
    bounds: { minX: -1300, minZ: -1800, maxX: 1400, maxZ: 1600 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [0, 52], radius: 34, category: "core", description: "" },
      { id: "the-lawn", name: "The Lawn", position: [0, -95], radius: 110, category: "core", description: "" },
      { id: "memorial-to-enslaved-laborers", name: "Memorial to Enslaved Laborers", position: [210, 0], radius: 35, category: "memorial", description: "" },
      { id: "beta-bridge", name: "Beta Bridge", position: [350, 420], radius: 30, category: "student-life", description: "" },
    ],
    points: [{ id: "jefferson-statue", position: [0, 34], kind: "artwork" }],
    areas: [],
  };
}

function ctx(x: number, z: number, hour = 12, season: Season = "autumn"): QuestContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season } };
}

function events(quests: ReturnType<typeof createQuestSystem>, id: string, x: number, z: number): GameplayEvent[] {
  return quests.interact(id, ctx(x, z));
}

describe("real tradition rituals", () => {
  it("defines only real, non-secret traditions", () => {
    expect(TRADITIONS.length).toBeGreaterThan(0);
    expect(TRADITIONS.every((tradition) => typeof tradition.id === "string" && typeof tradition.title === "string")).toBe(true);
    expect(TRADITIONS.map((tradition) => tradition.id)).not.toEqual(expect.arrayContaining(["secret-society", "seven-society", "ground-echoes"]));
  });

  it("exposes tradition interactions as ritual entries, not hidden objectives", () => {
    const quests = createQuestSystem(world());
    const offers = quests.interactions(210, 14, { hourOfDay: 14, season: "autumn" });
    expect(offers.some((offer) => offer.id.startsWith(TRADITION_PREFIX))).toBe(true);
    expect(offers.every((offer) => !offer.id.startsWith("echo:") && !offer.id.startsWith("run-start:"))).toBe(true);
  });

  it("honors the memorial names tradition once", () => {
    const quests = createQuestSystem(world());
    const id = `${TRADITION_PREFIX}memorial-names`;
    const first = events(quests, id, 210, 14);
    expect(first.some((event) => event.type === "tradition-honored")).toBe(true);
    expect(quests.snapshot().traditionsHonored).toContain("memorial-names");
    const again = events(quests, id, 210, 14);
    expect(again.filter((event) => event.type === "tradition-honored")).toHaveLength(0);
  });

  it("restores honored traditions as ordinary legitimate progress", () => {
    const quests = createQuestSystem(world());
    quests.restore({
      progress: { discoveredLandmarks: [], betaBridgePaintIndex: 0 },
      gameplay: {
        bucketCompleted: [],
        paintsApplied: 0,
        emotesUsed: [],
        eventsAttended: [],
        traditionsHonored: ["memorial-names"],
      },
    });
    expect(quests.snapshot().traditionsHonored).toEqual(["memorial-names"]);
    expect(quests.snapshot()).not.toHaveProperty("foundEchoes");
    expect(quests.snapshot()).not.toHaveProperty("strideUnlocked");
  });
});

describe("retired echo and stride mechanics", () => {
  it("emits nothing when walking former echo locations", () => {
    const quests = createQuestSystem(world());
    const collected: GameplayEvent[] = [];
    for (const [x, z] of [[0, 52], [210, 0], [350, 420]] as Array<[number, number]>) {
      collected.push(...quests.update(0.1, ctx(x, z, 21)));
    }
    expect(collected.some((event) => (event.type as string) === "echo-collected" || (event.type as string) === "echoes-complete")).toBe(false);
    expect(quests.snapshot()).not.toHaveProperty("echoesFound");
    expect(quests.snapshot()).not.toHaveProperty("unlockedStride");
  });

  it("has no echo interactions and no stride speed unlock state", () => {
    const quests = createQuestSystem(world());
    expect(quests.interactions(0, 52, { hourOfDay: 21, season: "autumn" }).some((offer) => offer.id.startsWith("echo:"))).toBe(false);
    expect(quests.snapshot()).not.toHaveProperty("unlockedStride");
    expect(quests.snapshot()).not.toHaveProperty("strideSpeedFactor");
  });
});

describe("Beta Bridge remains legitimate", () => {
  it("keeps the repaint interaction available at the bridge", () => {
    const quests = createQuestSystem(world());
    const offers = quests.interactions(350, 420, { hourOfDay: 12, season: "autumn" });
    expect(offers.some((offer) => offer.id === BETA_BRIDGE_INTERACTION)).toBe(true);
  });
});
