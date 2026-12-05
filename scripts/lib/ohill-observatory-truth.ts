type TagMap = Record<string, string>;

export const MCCORMICK_OBSERVATORY_OSM_KEY = "way/673015937";
export const OMERF_OSM_KEY = "way/44528715";

export interface OHillBuildingTruthOverride {
  heightMeters?: number;
  inferLevelsAsBuildingLevels?: boolean;
  kind?: "academic" | "service";
  roof?: "dome" | "flat";
  material?: "brick" | "concrete";
}

export function oHillBuildingTruthOverride(key: string, tags: TagMap): OHillBuildingTruthOverride | undefined {
  if (key === MCCORMICK_OBSERVATORY_OSM_KEY && tags["man_made"] === "observatory") {
    return {
      inferLevelsAsBuildingLevels: true,
      kind: "academic",
      roof: "dome",
      material: "brick",
    };
  }
  if (key === OMERF_OSM_KEY) {
    return {
      heightMeters: 5.2,
      kind: "service",
      roof: "flat",
      material: "concrete",
    };
  }
  return undefined;
}

export function tagsForOHillBuildingTruth(tags: TagMap, override: OHillBuildingTruthOverride | undefined): TagMap {
  if (!override?.inferLevelsAsBuildingLevels) return tags;
  if (tags["building:levels"] !== undefined || tags["level"] === undefined) return tags;
  return { ...tags, "building:levels": tags["level"] };
}
