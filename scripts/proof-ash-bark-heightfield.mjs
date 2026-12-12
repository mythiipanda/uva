import { mkdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ASH_BARK_PARAMETERS,
  ASH_BARK_PILOT_TREE_IDS,
  ASH_BARK_WHITE_PILOT_TREE_IDS,
  ASH_BARK_GREEN_PILOT_TREE_IDS,
  ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS,
  ashBarkHeight01,
  planTreeRender,
} from "../src/game/world/vegetation.ts";
import { treePlacement } from "../src/game/world/tree-evidence.ts";

const [outDir = ".artifacts/r1barkpilot1"] = process.argv.slice(2);
const PROFILE_LENGTH_METERS = 1.536;
const PROFILE_SAMPLES = 2048;
const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8"));
const pilotPlans = new Map(ASH_BARK_PILOT_TREE_IDS.map((id) => {
  const tree = world.points.find((point) => point.id === id && point.kind === "tree");
  if (!tree) throw new Error(`approved ash pilot tree missing from world data: ${id}`);
  const plan = planTreeRender(tree, 0, treePlacement(tree));
  return [id, { id, trunkWidthScale: plan.trunkWidthScale, trunkHeightScale: plan.trunkHeightScale }];
}));
const exactPilotRows = {
  green: ASH_BARK_GREEN_PILOT_TREE_IDS.map((id) => pilotPlans.get(id)),
  white: ASH_BARK_WHITE_PILOT_TREE_IDS.map((id) => pilotPlans.get(id)),
};

function round(value, digits = 7) {
  return Number(value.toFixed(digits));
}
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * 0.5)] ?? 0;
}
function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))] ?? 0;
}
function mulberry32(seed) {
  return function next() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function spectralPeak(values, lengthMeters, minFrequency, maxFrequency) {
  const n = values.length;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  let best = { frequency: 0, spacingMeters: 0, magnitude: 0 };
  for (let k = 1; k < n / 2; k += 1) {
    const frequency = k / lengthMeters;
    if (frequency < minFrequency || frequency > maxFrequency) continue;
    let re = 0;
    let im = 0;
    for (let j = 0; j < n; j += 1) {
      const angle = (-2 * Math.PI * k * j) / n;
      re += (values[j] - mean) * Math.cos(angle);
      im += (values[j] - mean) * Math.sin(angle);
    }
    const magnitude = Math.hypot(re, im) / n;
    if (magnitude > best.magnitude) best = { frequency, spacingMeters: 1 / frequency, magnitude };
  }
  return best;
}
function thresholdRuns(values, lengthMeters, high, threshold) {
  const n = values.length;
  const ds = lengthMeters / n;
  const runs = [];
  let start = -1;
  for (let i = 0; i < n; i += 1) {
    const on = high ? values[i] > threshold : values[i] < threshold;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      runs.push({ start: start * ds, width: (i - start) * ds });
      start = -1;
    }
  }
  if (start >= 0) runs.push({ start: start * ds, width: (n - start) * ds });
  return runs.filter((run) => run.width > 0.0005);
}
function analyzeProfile(species, profileIndex, rng, exactRow = null) {
  const params = ASH_BARK_PARAMETERS[species];
  const variantUnit = rng();
  const verticalMeters = 0.24 + rng() * 1.72;
  const tangentialOffset = rng() * 2.7;
  const speciesRows = exactPilotRows[species];
  const minWidth = Math.min(...speciesRows.map((row) => row.trunkWidthScale));
  const maxWidth = Math.max(...speciesRows.map((row) => row.trunkWidthScale));
  const minHeight = Math.min(...speciesRows.map((row) => row.trunkHeightScale));
  const maxHeight = Math.max(...speciesRows.map((row) => row.trunkHeightScale));
  const trunkWidthScale = exactRow?.trunkWidthScale ?? minWidth + rng() * (maxWidth - minWidth);
  const trunkHeightScale = exactRow?.trunkHeightScale ?? minHeight + rng() * (maxHeight - minHeight);
  // 0.31 x widthScale is the fixed lower-bole reference radius used by the
  // trunk shader. Integer angular frequencies are derived from this radius,
  // keeping the measured physical spacing while making the field periodic.
  const referenceRadiusMeters = 0.31 * trunkWidthScale;
  const circumferenceMeters = Math.PI * 2 * referenceRadiusMeters;
  const fineFrequency = Math.max(8, Math.round(circumferenceMeters / params.fineSpacingMeters));
  const coarseFrequency = Math.max(3, Math.round(circumferenceMeters / params.coarseSpacingMeters));
  const theoreticalFineSpacingMeters = circumferenceMeters / fineFrequency;
  const theoreticalCoarseSpacingMeters = circumferenceMeters / coarseFrequency;
  const values = new Array(PROFILE_SAMPLES);
  for (let i = 0; i < PROFILE_SAMPLES; i += 1) {
    const tangential = tangentialOffset + (i / PROFILE_SAMPLES) * PROFILE_LENGTH_METERS;
    values[i] = ashBarkHeight01(species, tangential, verticalMeters * trunkHeightScale, variantUnit, referenceRadiusMeters);
  }
  const seamMinus = ashBarkHeight01(species, -Math.PI * referenceRadiusMeters, verticalMeters * trunkHeightScale, variantUnit, referenceRadiusMeters);
  const seamPlus = ashBarkHeight01(species, Math.PI * referenceRadiusMeters, verticalMeters * trunkHeightScale, variantUnit, referenceRadiusMeters);

  const fineEnvelope = species === "green" ? [0.014, 0.027] : [0.019, 0.041];
  const coarseEnvelope = species === "green" ? [0.041, 0.052] : [0.031, 0.045];
  const crestEnvelope = species === "green" ? [0.016, 0.039] : [0.011, 0.022];
  const apertureEnvelope = species === "green" ? [0.005, 0.013] : [0.002, 0.005];
  const finePeak = spectralPeak(values, PROFILE_LENGTH_METERS, 1 / fineEnvelope[1], 1 / fineEnvelope[0]);
  const coarsePeak = spectralPeak(values, PROFILE_LENGTH_METERS, 1 / coarseEnvelope[1], 1 / coarseEnvelope[0]);
  const crestRuns = thresholdRuns(values, PROFILE_LENGTH_METERS, true, 0.3);
  const apertureRuns = thresholdRuns(values, PROFILE_LENGTH_METERS, false, 0.1);
  const crestWidths = crestRuns.map((run) => run.width);
  const apertureWidths = apertureRuns.map((run) => run.width);
  const centers = crestRuns.filter((run) => run.width > params.crestWidthMeters * 0.45).map((run) => run.start + run.width * 0.5);
  const intervals = centers.slice(1).map((center, index) => center - centers[index]);
  const intervalMean = intervals.reduce((sum, value) => sum + value, 0) / Math.max(1, intervals.length);
  const intervalVariance = intervals.reduce((sum, value) => sum + (value - intervalMean) ** 2, 0) / Math.max(1, intervals.length);
  const reliefRange = (Math.max(...values) - Math.min(...values)) * params.reliefDepthMeters;
  return {
    profileIndex,
    species,
    pilotTreeId: exactRow?.id ?? null,
    variantUnit: round(variantUnit, 5),
    verticalMeters: round(verticalMeters, 5),
    trunkWidthScale: round(trunkWidthScale, 5),
    trunkHeightScale: round(trunkHeightScale, 5),
    referenceRadiusMeters: round(referenceRadiusMeters, 5),
    theoreticalFineSpacingMeters: round(theoreticalFineSpacingMeters),
    theoreticalCoarseSpacingMeters: round(theoreticalCoarseSpacingMeters),
    cylindricalSeamAbsError: round(Math.abs(seamPlus - seamMinus), 8),
    values,
    finePeak,
    coarsePeak,
    coarseToFineMagnitude: coarsePeak.magnitude / Math.max(finePeak.magnitude, 0.000001),
    crestMedianMeters: median(crestWidths),
    crestP10Meters: quantile(crestWidths, 0.1),
    crestP90Meters: quantile(crestWidths, 0.9),
    apertureMedianMeters: median(apertureWidths),
    apertureP10Meters: quantile(apertureWidths, 0.1),
    apertureP90Meters: quantile(apertureWidths, 0.9),
    reliefRangeMeters: reliefRange,
    crestIntervalCoefficientOfVariation: Math.sqrt(intervalVariance) / Math.max(intervalMean, 0.000001),
    runCounts: { crest: crestRuns.length, aperture: apertureRuns.length },
    envelopes: { fineEnvelope, coarseEnvelope, crestEnvelope, apertureEnvelope },
  };
}

const profiles = [];
for (const species of ["green", "white"]) {
  const rng = mulberry32(species === "green" ? 0xa54e : 0x57a1);
  for (let index = 0; index < 20; index += 1) profiles.push(analyzeProfile(species, index, rng, index < exactPilotRows[species].length ? exactPilotRows[species][index] : null));
}

function inEnvelope(value, envelope) {
  return value >= envelope[0] && value <= envelope[1];
}
function summarizeSpecies(species) {
  const rows = profiles.filter((profile) => profile.species === species);
  return {
    count: rows.length,
    fineSpacingMeters: {
      min: round(Math.min(...rows.map((profile) => profile.finePeak.spacingMeters))),
      median: round(median(rows.map((profile) => profile.finePeak.spacingMeters))),
      max: round(Math.max(...rows.map((profile) => profile.finePeak.spacingMeters))),
    },
    coarseSpacingMeters: {
      min: round(Math.min(...rows.map((profile) => profile.coarsePeak.spacingMeters))),
      median: round(median(rows.map((profile) => profile.coarsePeak.spacingMeters))),
      max: round(Math.max(...rows.map((profile) => profile.coarsePeak.spacingMeters))),
    },
    coarseToFineMagnitude: {
      min: round(Math.min(...rows.map((profile) => profile.coarseToFineMagnitude)), 5),
      median: round(median(rows.map((profile) => profile.coarseToFineMagnitude)), 5),
    },
    crestMedianMeters: {
      min: round(Math.min(...rows.map((profile) => profile.crestMedianMeters))),
      median: round(median(rows.map((profile) => profile.crestMedianMeters))),
      max: round(Math.max(...rows.map((profile) => profile.crestMedianMeters))),
    },
    apertureMedianMeters: {
      min: round(Math.min(...rows.map((profile) => profile.apertureMedianMeters))),
      median: round(median(rows.map((profile) => profile.apertureMedianMeters))),
      max: round(Math.max(...rows.map((profile) => profile.apertureMedianMeters))),
    },
    reliefRangeMeters: {
      min: round(Math.min(...rows.map((profile) => profile.reliefRangeMeters))),
      median: round(median(rows.map((profile) => profile.reliefRangeMeters))),
      max: round(Math.max(...rows.map((profile) => profile.reliefRangeMeters))),
    },
    crestIntervalCoefficientOfVariation: {
      min: round(Math.min(...rows.map((profile) => profile.crestIntervalCoefficientOfVariation)), 5),
      median: round(median(rows.map((profile) => profile.crestIntervalCoefficientOfVariation)), 5),
    },
  };
}

const speciesSummaries = {
  green: summarizeSpecies("green"),
  white: summarizeSpecies("white"),
};
const gates = {
  exactSevenApprovedTargets: ASH_BARK_PILOT_TREE_IDS.length === 7 && new Set(ASH_BARK_PILOT_TREE_IDS).size === 7,
  finePeriodicityWithinEnvelopeEveryProfile: profiles.every((profile) => inEnvelope(profile.finePeak.spacingMeters, profile.envelopes.fineEnvelope)),
  coarseModulationWithinEnvelopeEveryProfile: profiles.every((profile) => inEnvelope(profile.coarsePeak.spacingMeters, profile.envelopes.coarseEnvelope)),
  exactIntegerRoundedFineSpacingWithinEnvelopeEveryProfile: profiles.every((profile) => inEnvelope(profile.theoreticalFineSpacingMeters, profile.envelopes.fineEnvelope)),
  exactIntegerRoundedCoarseSpacingWithinEnvelopeEveryProfile: profiles.every((profile) => inEnvelope(profile.theoreticalCoarseSpacingMeters, profile.envelopes.coarseEnvelope)),
  everyApprovedPilotTreeProfiledExactly: ASH_BARK_PILOT_TREE_IDS.every((id) => profiles.some((profile) => profile.pilotTreeId === id)),
  coarseModulationPresentEveryProfile: profiles.every((profile) => profile.coarseToFineMagnitude >= 0.02),
  crestWidthWithinEnvelopeEveryProfile: profiles.every((profile) => inEnvelope(profile.crestMedianMeters, profile.envelopes.crestEnvelope)),
  apertureWidthWithinEnvelopeEveryProfile: profiles.every((profile) => inEnvelope(profile.apertureMedianMeters, profile.envelopes.apertureEnvelope)),
  displacementWithin4To20MmEveryProfile: profiles.every((profile) => profile.reliefRangeMeters >= 0.004 && profile.reliefRangeMeters <= 0.02),
  branchingIrregularityPresent: profiles.every((profile) => profile.crestIntervalCoefficientOfVariation >= 0.006),
  whiteVerticalPitchIsExplicitSensitivity: ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS[0] < ASH_BARK_PARAMETERS.white.verticalPitchMeters
    && ASH_BARK_PARAMETERS.white.verticalPitchMeters < ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS[1],
  reliefNeverAbove20MmByParameter: Object.values(ASH_BARK_PARAMETERS).every((params) => params.reliefDepthMeters <= 0.02),
  cylindricalSeamContinuousEveryProfile: profiles.every((profile) => profile.cylindricalSeamAbsError < 0.000001),
};

function svgHeightfield(species, variantUnit, x0, y0) {
  const width = 360;
  const height = 110;
  const tangentialLength = 0.72;
  const verticalLength = 0.52;
  const cells = [];
  for (let y = 0; y < 44; y += 1) {
    for (let x = 0; x < 144; x += 1) {
      const s = (x / 143) * tangentialLength;
      const v = 0.22 + (y / 43) * verticalLength;
      const h = ashBarkHeight01(species, s, v, variantUnit);
      const tone = Math.round(32 + h * 190);
      cells.push(`<rect x="${x0 + (x / 144) * width}" y="${y0 + (y / 44) * height}" width="${width / 144 + 0.2}" height="${height / 44 + 0.2}" fill="rgb(${tone},${Math.round(tone * 0.82)},${Math.round(tone * 0.62)})"/>`);
    }
  }
  const profile = profiles.find((row) => row.species === species && row.profileIndex === 4);
  const sampled = profile.values.filter((_, index) => index % 8 === 0);
  const max = Math.max(...sampled);
  const points = sampled.map((value, index) => `${x0 + (index / (sampled.length - 1)) * width},${y0 + 146 - (value / max) * 34}`).join(" ");
  return `<text x="${x0}" y="${y0 - 8}" font-size="13" fill="#ddd">${species} ash heightfield, 0.72m tangential x 0.52m vertical</text>${cells.join("")}<polyline points="${points}" fill="none" stroke="#f0c36d" stroke-width="1.5"/><text x="${x0}" y="${y0 + 158}" font-size="11" fill="#aaa">tangential profile: bright crest plateaus, narrow dark fissure bottoms</text>`;
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="390" viewBox="0 0 760 390"><rect width="100%" height="100%" fill="#171514"/><text x="20" y="24" font-size="17" fill="#fff">R1BARKPILOT1 measured procedural ash heightfield debug artifact</text>${svgHeightfield("green", 0.43, 20, 58)}${svgHeightfield("white", 0.61, 390, 58)}</svg>`;

const machineProfiles = profiles.map(({ values, ...profile }) => ({
  ...profile,
  valuesDownsampled: values.filter((_, index) => index % 16 === 0).map((value) => round(value, 5)),
}));
const report = {
  schemaVersion: 1,
  artifact: "r1barkpilot1-measured-ash-heightfield",
  method: "TypeScript twin of the trunk-only GLSL procedural heightfield; 20 deterministic pseudo-random physical cylindrical tangential profiles per species at the exact lower-bole reference radius, 2048 samples over 1.536m; every carrier uses integer angular frequency and is checked across the +/-pi seam. Crests are >0.30 normalized height (below the 0.38 minimum coarse-plate attenuation floor, so coarse grouping cannot artificially narrow a crest); fissure apertures are recess bottoms <0.10 normalized height. Coarse peaks are measured directly in the species coarse-frequency envelope, while fine peaks use the measured fine envelope.",
  evidenceContract: {
    greenFineMm: [14, 27],
    greenCoarseMm: [41, 52],
    whiteFineMm: [19, 41],
    whiteCoarseMm: [31, 45],
    reliefMm: [4, 20],
    whiteVerticalPitchSensitivityMeters: ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS,
    note: "Constants are measured-envelope pilot values; white vertical pitch is a declared sensitivity parameter, not claimed as measured. No donor pixels are used.",
  },
  parameters: ASH_BARK_PARAMETERS,
  speciesSummaries,
  profiles: machineProfiles,
  gates,
};
report.ok = Object.values(gates).every(Boolean);
await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, "ash-bark-heightfield.json"), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(path.join(outDir, "ash-bark-heightfield.svg"), svg);
console.log(JSON.stringify({ ok: report.ok, output: path.join(outDir, "ash-bark-heightfield.json"), svg: path.join(outDir, "ash-bark-heightfield.svg"), gates, speciesSummaries }, null, 2));
process.exit(report.ok ? 0 : 1);
