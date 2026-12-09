import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CIRCULATION_PHASE_A_VERTICAL_LINK_CAP,
  CIRCULATION_PHASE_A_VERTICAL_LINK_IDS,
  inventoryCirculationVerticalNetwork,
} from "../src/game/world/circulation-vertical-network";
import type { WorldSnapshot } from "../src/types/world";

function productionWorld(): WorldSnapshot {
  return JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
}

describe("read-only circulation vertical-network inventory", () => {
  it("inventories exactly the bounded representative case-corridor vertical links", () => {
    const inventory = inventoryCirculationVerticalNetwork(productionWorld());
    expect(inventory.candidateCap).toBe(CIRCULATION_PHASE_A_VERTICAL_LINK_CAP);
    expect(inventory.records).toHaveLength(12);
    expect(inventory.records.map((record) => record.lineId)).toEqual([...CIRCULATION_PHASE_A_VERTICAL_LINK_IDS]);
    for (const record of inventory.records) {
      expect(Number.isFinite(record.lengthMeters)).toBe(true);
      expect(Number.isFinite(record.endpointTerrainElevationsMeters.start)).toBe(true);
      expect(Number.isFinite(record.endpointTerrainElevationsMeters.end)).toBe(true);
      expect(record.owner).not.toBe("unsupported");
      expect(record.supportStatus).toBeDefined();
      expect(record.connectivity).toHaveLength(2);
      for (const connection of record.connectivity) {
        expect(["continuous", "vertical-link-required", "ambiguous-layer", "authored-overlap", "unsupported-gap"]).toContain(connection.classification);
        expect(connection.reason.length).toBeGreaterThan(0);
      }
    }
  });

  it("classifies required ownership, layer, steep-link, and structured cases explicitly", () => {
    const inventory = inventoryCirculationVerticalNetwork(productionWorld());
    const byId = new Map(inventory.records.map((record) => [record.lineId, record]));

    expect(byId.get("w273582962")?.owner).toBe("measured-stair");
    expect(byId.get("w273582962")?.supportStatus).toBe("supported");
    expect(byId.get("w339366956")?.supportStatus).toBe("terrain-draped");

    const layerCase = byId.get("w267801594")!;
    expect(layerCase.layer).toBe(-1);
    expect(layerCase.structure).toBeUndefined();
    expect(layerCase.supportStatus).toBe("ambiguous");
    expect(layerCase.rejectionReason).toBe("layer-without-structure");
    expect(layerCase.connectivity.map((connection) => connection.classification)).toEqual(["ambiguous-layer", "ambiguous-layer"]);

    const authored = byId.get("w339385988")!;
    expect(authored.owner).toBe("authored-lawn");
    expect(authored.supportStatus).toBe("authored-overlap");
    expect(authored.rejectionReason).toBe("authored-lawn-stair");
    expect(authored.connectivity.some((connection) => connection.classification === "authored-overlap")).toBe(true);

    expect(byId.get("w338431164")?.owner).toBe("measured-stair");
    // The analytic switchback partition now supports this otherwise measured
    // 26-riser concrete flight; the sharp-turn rejection remains reserved for
    // acute/non-simple geometry that cannot form valid width-derived landings.
    expect(byId.get("w338431164")?.supportStatus).toBe("supported");
    expect(byId.get("w338431164")?.rejectionReason).toBeUndefined();
    expect(byId.get("w338429157")?.supportStatus).toBe("supported");
    expect(byId.get("w338428774")?.supportStatus).toBe("supported");
    expect(byId.get("w338428766")?.supportStatus).toBe("terrain-draped");
    expect(byId.get("w338428778")?.owner).toBe("structured-crossing");
    expect(byId.get("w338428779")?.owner).toBe("structured-crossing");

    expect(inventory.classificationCounts).toEqual({
      continuous: 4,
      "vertical-link-required": 8,
      "ambiguous-layer": 4,
      "authored-overlap": 1,
      "unsupported-gap": 7,
    });
  });

  it("surfaces authored and structured ownership without double-owning overlaps", () => {
    const inventory = inventoryCirculationVerticalNetwork(productionWorld());
    const ownership = inventory.duplicateOwnership;
    expect(ownership.authoredLawnStairLineIds).toContain("w339385988");
    expect(ownership.authoredBetaBridgeLineIds.length).toBeGreaterThan(0);
    expect(ownership.measuredStairLineIds).toContain("w273582962");
    expect(ownership.structuredCrossingLineIds).toContain("w338428778");
    expect(ownership.structuredCrossingLineIds).toContain("w338428779");
    expect(ownership.measuredStairLineIds.filter((id) => ownership.authoredLawnStairLineIds.includes(id))).toEqual([]);
    expect(ownership.structuredCrossingLineIds.filter((id) => ownership.authoredBetaBridgeLineIds.includes(id))).toEqual([]);
    expect(ownership.measuredStairLineIds.filter((id) => ownership.structuredCrossingLineIds.includes(id))).toEqual([]);
  });

  it("is deterministic across repeated inventories", () => {
    const world = productionWorld();
    const first = inventoryCirculationVerticalNetwork(world);
    const second = inventoryCirculationVerticalNetwork(world);
    expect(second).toEqual(first);
  });
});
