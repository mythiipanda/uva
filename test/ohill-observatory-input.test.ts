import { describe, expect, it } from "vitest";
import { loadOHillObservatoryPinnedInput } from "../scripts/lib/ohill-observatory-input";
import type { OsmElement } from "../scripts/lib/osm";
import { buildWorldSnapshot } from "../scripts/lib/world-build";

describe("pinned McCormick Observatory compiler input", () => {
  it("validates the byte-pinned upstream artifact and compiles observatory truth without landmark-linking the way", async () => {
    const pinned = await loadOHillObservatoryPinnedInput();
    expect(pinned.sha256).toBe("4186c9ca54df331c444032e2fdbce7b009417117d32523d469817c265bbfa6ad");
    expect(pinned.elements.filter((element) => element.type === "node")).toHaveLength(30);
    expect(pinned.elements.filter((element) => element.type === "way")).toHaveLength(1);

    const omerf: OsmElement = {
      type: "way",
      id: 44528715,
      geometry: [
        { lat: 38.0355, lon: -78.5205 },
        { lat: 38.0355, lon: -78.5202 },
        { lat: 38.0358, lon: -78.5202 },
        { lat: 38.0358, lon: -78.5205 },
        { lat: 38.0355, lon: -78.5205 },
      ],
      tags: {
        building: "yes",
        name: "Observatory Mountain Engineering Research Facility",
      },
    };
    const { world, resolutions } = buildWorldSnapshot([...pinned.elements, omerf]);
    const observatory = world.buildings.find((building) => building.id === "w673015937");
    const correctedOmerf = world.buildings.find((building) => building.id === "w44528715");
    const landmark = world.landmarks.find((candidate) => candidate.id === "observatory-hill");

    expect(observatory).toBeDefined();
    expect(observatory?.landmarkId).toBeUndefined();
    expect(observatory?.kind).toBe("academic");
    expect(observatory?.roof).toBe("dome");
    expect(observatory?.material).toBe("brick");
    expect(observatory?.levels).toBe(2);
    expect(world.names[observatory!.nameIndex!]).toBe("Leander McCormick Observatory");
    expect(correctedOmerf?.landmarkId).toBeUndefined();
    expect(correctedOmerf?.kind).toBe("service");
    expect(correctedOmerf?.height).toBeCloseTo(5.2, 4);
    expect(correctedOmerf?.material).toBe("concrete");
    expect(correctedOmerf?.roof).toBe("flat");
    expect(landmark?.position[0]).toBeCloseTo(-1662.65, 1);
    expect(landmark?.position[1]).toBeCloseTo(314.05, 1);
    expect(resolutions.find((resolution) => resolution.id === "observatory-hill")?.detail).toContain("curated coordinate");
  });
});
