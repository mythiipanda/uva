import { describe, expect, it } from "vitest";
import { compilePinnedCirculation } from "../scripts/lib/circulation-construction";
import { validateWorldCirculation } from "../scripts/lib/circulation-schema";
import { emptyWorldSnapshot, validateWorldSnapshot } from "../scripts/lib/world-schema";

async function validCirculation() {
  return structuredClone(await compilePinnedCirculation(process.cwd()));
}

describe("CIRC-SC circulation schema validation", () => {
  it("accepts the pinned first slice and requires it in production circulation mode", async () => {
    const circulation = await validCirculation();
    expect(validateWorldCirculation(circulation)).toEqual([]);
    expect(validateWorldCirculation(circulation, { requireFirstSlice: true })).toEqual([]);
  });

  it("rejects wrong evidence hashes and wrong production slice identity", async () => {
    const badHash = await validCirculation();
    badHash.evidencePackSha256 = "0".repeat(64);
    expect(validateWorldCirculation(badHash).some((error) => error.includes("pinned CIRC-SC evidence artifact"))).toBe(true);

    const extraAssembly = await validCirculation();
    extraAssembly.assemblies.push(structuredClone(extraAssembly.assemblies[0]!));
    expect(validateWorldCirculation(extraAssembly, { requireFirstSlice: true }).some((error) => error.includes("exactly one assembly"))).toBe(true);
  });

  it("rejects low-confidence derived fallback widths when marked for physical geometry", async () => {
    const circulation = await validCirculation();
    const crossing = circulation.assemblies[0]!.crossings[0]!;
    expect(crossing.visualWidthMeters.use).toBe("styling");
    crossing.visualWidthMeters.use = "geometry";
    const errors = validateWorldCirculation(circulation);
    expect(errors.some((error) => error.includes("fallback visual width is marked for physical geometry"))).toBe(true);
    expect(errors.some((error) => error.includes("low-confidence"))).toBe(true);
  });

  it("rejects non-authoritative carriageway widths for geometry and dishonest kerb treatments", async () => {
    const circulation = await validCirculation();
    const assembly = circulation.assemblies[0]!;
    assembly.stations[2]!.carriageway.widthStatus = "crossing-observation";
    assembly.crossings[0]!.endpoints[0]!.treatment = "geometric-lowered-or-flush-ramp";
    const errors = validateWorldCirculation(circulation);
    expect(errors.some((error) => error.includes("non-authoritative crossing-observation width"))).toBe(true);
    expect(errors.some((error) => error.includes("unknown kerb evidence does not control treatment"))).toBe(true);
  });

  it("keeps circulation optional in fixture worlds while production validation requires it", () => {
    const fixture = emptyWorldSnapshot();
    expect(validateWorldSnapshot(fixture)).toEqual([]);
    fixture.schemaVersion = 3;
    expect(validateWorldSnapshot(fixture)).toEqual([]);
    expect(validateWorldSnapshot(fixture, { requireCirculationSchema: true })).toContain("production world is missing the structured circulation payload");
    expect(validateWorldSnapshot(fixture, { requireCirculationSemantics: true })).toContain("production world is missing the structured circulation payload");
  });
});
