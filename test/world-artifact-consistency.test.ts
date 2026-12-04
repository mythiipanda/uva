import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateWorldArtifactConsistency } from "../scripts/lib/world-artifacts";
import { decodeWorldPack } from "../src/game/world/pack";
import type { WorldSnapshot } from "../src/types/world";

function productionArtifacts(): { diagnostic: WorldSnapshot; runtime: ReturnType<typeof decodeWorldPack> } {
  return {
    diagnostic: JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot,
    runtime: decodeWorldPack(readFileSync("public/data/world.bin")),
  };
}

describe("world diagnostic/runtime artifact consistency", () => {
  it("proves the shipped binary is the quantized runtime encoding of the diagnostic JSON artifact", () => {
    const { diagnostic, runtime } = productionArtifacts();
    expect(validateWorldArtifactConsistency(diagnostic, runtime)).toEqual([]);
  });

  it("detects semantic drift rather than only malformed binary payloads", () => {
    const { diagnostic, runtime } = productionArtifacts();
    const drifted = JSON.parse(JSON.stringify(diagnostic)) as WorldSnapshot;
    drifted.stats.treeCount += 1;
    const errors = validateWorldArtifactConsistency(drifted, runtime);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("not semantically identical");
    expect(errors[0]).toContain("stats.treeCount");
  });

  it("rejects malformed diagnostic artifacts without throwing", () => {
    const { runtime } = productionArtifacts();
    expect(validateWorldArtifactConsistency(null, runtime)).toEqual(["world diagnostic artifact is not an object"]);
    expect(validateWorldArtifactConsistency({ schemaVersion: 2 }, runtime)).toEqual([
      "world diagnostic artifact cannot be materialized as a schema-v2 world snapshot",
    ]);
  });
});
