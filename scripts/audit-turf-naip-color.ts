import { writeFile } from "node:fs/promises";
import path from "node:path";
import { readFileSync } from "node:fs";
import { acquireNaipRotundaSample, loadNaipSampleFromCache, sampleNaipGridLocal } from "./lib/naip-ortho";
import { axisPoint, lawnAxis } from "../src/game/world/lawn";
import type { WorldSnapshot } from "../src/types/world";

interface Sample {
  t: number;
  l: number;
  r: number;
  g: number;
  b: number;
  nir: number;
  luminance: number;
  ndvi: number;
  greenBlueRatio: number;
  greenRedRatio: number;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
}

function quantile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? 0;
}

function summarize(samples: readonly Sample[]) {
  const r = mean(samples.map((sample) => sample.r));
  const g = mean(samples.map((sample) => sample.g));
  const b = mean(samples.map((sample) => sample.b));
  const hex = `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
  return {
    count: samples.length,
    meanSrgb: [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))],
    meanHex: hex,
    meanLuminance: Number(mean(samples.map((sample) => sample.luminance)).toFixed(3)),
    meanNdvi: Number(mean(samples.map((sample) => sample.ndvi)).toFixed(4)),
    greenRedRatio: Number(mean(samples.map((sample) => sample.greenRedRatio)).toFixed(4)),
    greenBlueRatio: Number(mean(samples.map((sample) => sample.greenBlueRatio)).toFixed(4)),
    luminanceP10: Number(quantile(samples.map((sample) => sample.luminance), 0.1).toFixed(3)),
    luminanceP90: Number(quantile(samples.map((sample) => sample.luminance), 0.9).toFixed(3)),
  };
}

/** Reproduces the public-domain NAIP color evidence behind the maintained
 * Lawn target. This writes no runtime asset and copies no imagery; it only
 * reports aggregate color statistics for the fixed open central panel. */
async function main(): Promise<void> {
  const outArg = process.argv.find((arg) => arg.startsWith("--out="));
  const outPath = outArg ? path.resolve(outArg.slice("--out=".length)) : null;
  const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  const cacheDir = path.join(process.cwd(), ".artifacts", "cache", "naip");
  await acquireNaipRotundaSample({ cacheDir, worldOrigin: world.origin });
  const { sample, manifest } = await loadNaipSampleFromCache(cacheDir, world.origin);
  const axis = lawnAxis(world);
  if (!axis) throw new Error("Lawn axis unavailable");
  const samples: Sample[] = [];
  for (let t = 112; t < 170; t += 0.6) {
    for (let l = -12; l <= 12; l += 0.6) {
      const [x, z] = axisPoint(axis, t, l);
      const r = sampleNaipGridLocal(sample, x, z, 0, world.origin);
      const g = sampleNaipGridLocal(sample, x, z, 1, world.origin);
      const b = sampleNaipGridLocal(sample, x, z, 2, world.origin);
      const nir = sampleNaipGridLocal(sample, x, z, 3, world.origin);
      if (r === undefined || g === undefined || b === undefined || nir === undefined) continue;
      samples.push({
        t,
        l,
        r,
        g,
        b,
        nir,
        luminance: r * 0.2126 + g * 0.7152 + b * 0.0722,
        ndvi: (nir - r) / Math.max(1, nir + r),
        greenBlueRatio: g / Math.max(1, b),
        greenRedRatio: g / Math.max(1, r),
      });
    }
  }
  const vegetated = samples.filter((sample) => sample.ndvi > 0.22 && sample.luminance > 70);
  const sunlitGreenest = [...vegetated].sort((a, b) => b.greenBlueRatio - a.greenBlueRatio).slice(0, Math.floor(vegetated.length / 4));
  const report = {
    schemaVersion: 1,
    source: {
      license: manifest.tile.license,
      stacItemId: manifest.tile.stacItemId,
      acquisitionDate: manifest.tile.acquisitionDate,
      imageUrl: manifest.tile.imageUrl,
      note: "Aggregate public-domain ortho color evidence only; no source imagery is copied into runtime or committed proof assets.",
    },
    fixedSample: {
      axisTMinMeters: 112,
      axisTMaxMetersExclusive: 170,
      absLateralMaxMeters: 12,
      stepMeters: 0.6,
      vegetationFilter: "ndvi > 0.22 && luminance > 70",
      sunlitSubset: "top quartile by green/blue ratio within the vegetation filter",
    },
    panelVegetated: summarize(vegetated),
    sunlitGreenQuartile: summarize(sunlitGreenest),
    targetInterpretation: {
      hex: "#789462",
      note: "Keeps the reference hue near 94 degrees and legacy value while reducing legacy HSL saturation from about 0.35 to about 0.20. NAIP blue haze and late-October senescence are treated as a chroma ceiling, not copied as literal ground albedo.",
    },
  };
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (outPath) await writeFile(outPath, json);
  else process.stdout.write(json);
}

await main();
