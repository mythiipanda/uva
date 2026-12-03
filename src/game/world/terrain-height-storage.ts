import type { WorldHeightStorage } from "@/types/world";

type TerrainHeightReader = (index: number) => number | undefined;

const quantizedUnitsPerMeter = new WeakMap<WorldHeightStorage, number>();

export function markQuantizedHeightStorage(heights: WorldHeightStorage, unitsPerMeter: number): void {
  quantizedUnitsPerMeter.set(heights, unitsPerMeter);
}

export function createTerrainHeightReader(heights: WorldHeightStorage): TerrainHeightReader {
  const unitsPerMeter = quantizedUnitsPerMeter.get(heights);
  if (unitsPerMeter === undefined) return (index) => heights[index];
  return (index) => {
    const height = heights[index];
    return height === undefined ? undefined : Math.round(height * unitsPerMeter) / unitsPerMeter;
  };
}
