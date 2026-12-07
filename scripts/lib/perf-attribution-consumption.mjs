export const PRODUCTION_ATTRIBUTION_KIND = "uva-production-perf-attribution";
export const PRODUCTION_ATTRIBUTION_SCHEMA_VERSION = 1;
export const PRODUCTION_ATTRIBUTION_JOIN_TOLERANCE_MS = 0.1;

export const PRODUCTION_PHASE_IDS = Object.freeze([
  "input-read",
  "player-update",
  "movement-fixed-substeps",
  "collision-query",
  "gameplay-update",
  "npc-sync",
  "avatar-remote-update",
  "camera-update",
  "ambience-update",
  "quality-update",
  "world-render-update",
  "terrain-lod-update",
  "terrain-tile-rebuild",
  "sky-update",
  "blob-shadow-commit",
  "webgl-render",
]);

export const PRODUCTION_COUNTER_IDS = Object.freeze([
  "fixedSubsteps",
  "collisionResolveCircleCalls",
  "collisionResolveCapsuleCalls",
  "collisionRaycastDownCalls",
  "collisionCandidateIterations",
  "collisionHits",
  "terrainHeightSampleQueries",
  "terrainLodTilesEvaluated",
  "terrainTileRebuilds",
  "terrainTrianglesRebuilt",
  "shadowRefreshRequests",
  "shadowRefreshConsumes",
  "shadowMapRefreshApplied",
]);

const COUNTER_PHASE_RULES = Object.freeze([
  {
    category: "app-terrain-tile-rebuild",
    phase: "terrain-tile-rebuild",
    counters: ["terrainTileRebuilds", "terrainTrianglesRebuilt"],
    reason: "terrain tile rebuild counters and the inclusive terrain-tile-rebuild phase overlap the dropout",
  },
  {
    category: "app-collision-query",
    phase: "collision-query",
    counters: ["collisionResolveCircleCalls", "collisionResolveCapsuleCalls", "collisionRaycastDownCalls", "collisionCandidateIterations", "collisionHits", "terrainHeightSampleQueries"],
    reason: "collision query counters and the inclusive collision-query phase overlap the dropout",
  },
  {
    category: "app-movement-fixed-substeps",
    phase: "movement-fixed-substeps",
    counters: ["fixedSubsteps"],
    reason: "fixed-substep counters and the inclusive movement-fixed-substeps phase overlap the dropout",
  },
  {
    category: "app-terrain-lod-update",
    phase: "terrain-lod-update",
    counters: ["terrainLodTilesEvaluated"],
    reason: "terrain LOD counters and the inclusive terrain-lod-update phase overlap the dropout",
  },
]);

const DIRECT_PHASE_RULES = Object.freeze([
  { category: "app-webgl-render", phase: "webgl-render", reason: "the inclusive webgl-render phase covers the dropout excess" },
  { category: "app-player-update", phase: "player-update", reason: "the inclusive player-update phase covers the dropout excess" },
  { category: "app-world-render-update", phase: "world-render-update", reason: "the inclusive world-render-update phase covers the dropout excess" },
  { category: "app-camera-update", phase: "camera-update", reason: "the inclusive camera-update phase covers the dropout excess" },
  { category: "app-gameplay-update", phase: "gameplay-update", reason: "the inclusive gameplay-update phase covers the dropout excess" },
  { category: "app-input-read", phase: "input-read", reason: "the inclusive input-read phase covers the dropout excess" },
  { category: "app-quality-update", phase: "quality-update", reason: "the inclusive quality-update phase covers the dropout excess" },
]);

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function validProductionAttributionSample(value) {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== PRODUCTION_ATTRIBUTION_SCHEMA_VERSION) return false;
  if (!Number.isInteger(value.frameIndex) || value.frameIndex < 1) return false;
  for (const key of ["rafTimestampMs", "startedAtMs", "endedAtMs", "durationMs"]) {
    if (!finiteNumber(value[key])) return false;
  }
  if (!isRecord(value.phases)) return false;
  if (Object.values(value.phases).some((duration) => !finiteNumber(duration) || duration < 0)) return false;
  if (!isRecord(value.counters)) return false;
  for (const counter of PRODUCTION_COUNTER_IDS) {
    if (!finiteNumber(value.counters[counter]) || value.counters[counter] < 0) return false;
  }
  return typeof value.shadowRenderIncluded === "boolean";
}

function cloneSample(sample) {
  const contractSample = { ...sample };
  delete contractSample.sourceIndex;
  return {
    ...contractSample,
    phases: { ...sample.phases },
    counters: { ...sample.counters },
  };
}

function findNearestSample(samples, timestampMs, usedIndexes) {
  let best = null;
  for (let index = 0; index < samples.length; index += 1) {
    if (usedIndexes.has(index)) continue;
    const sample = samples[index];
    const deltaMs = sample.rafTimestampMs - timestampMs;
    const absDeltaMs = Math.abs(deltaMs);
    if (absDeltaMs > PRODUCTION_ATTRIBUTION_JOIN_TOLERANCE_MS) continue;
    if (best === null || absDeltaMs < best.absDeltaMs) {
      best = { index, sample, deltaMs, absDeltaMs };
    }
  }
  return best;
}

/**
 * Join production frame samples to harness frame intervals. Interval i is the
 * harness rAF interval starting at callbackTimestampsMs[i]; production work in
 * that interval is stamped with the same rAF timestamp because both clocks are
 * the browser performance.now() timeline. The final callback timestamp starts
 * the next, unmeasured interval and is therefore not counted as an orphan.
 */
export function joinProductionAttributionSamples(callbackTimestampsMs, productionSamples) {
  const timestamps = Array.isArray(callbackTimestampsMs) ? callbackTimestampsMs.filter(finiteNumber) : [];
  const rawSamples = Array.isArray(productionSamples) ? productionSamples : [];
  const samples = [];
  const malformedSamples = [];
  rawSamples.forEach((sample, index) => {
    if (validProductionAttributionSample(sample)) samples.push({ ...cloneSample(sample), sourceIndex: index });
    else malformedSamples.push({ sourceIndex: index, reason: "sample violates the uva-production-perf-attribution schema-v1 ring contract" });
  });
  samples.sort((a, b) => a.rafTimestampMs - b.rafTimestampMs || a.frameIndex - b.frameIndex);

  const intervalCount = Math.max(0, timestamps.length - 1);
  const windowStartMs = intervalCount > 0 ? timestamps[0] : null;
  const windowEndMs = intervalCount > 0 ? timestamps[intervalCount] : null;
  const relevant = samples.filter((sample) => (
    windowStartMs !== null &&
    windowEndMs !== null &&
    sample.rafTimestampMs >= windowStartMs - PRODUCTION_ATTRIBUTION_JOIN_TOLERANCE_MS &&
    sample.rafTimestampMs < windowEndMs - PRODUCTION_ATTRIBUTION_JOIN_TOLERANCE_MS
  ));
  const usedIndexes = new Set();
  const frames = [];
  for (let frameIndex = 0; frameIndex < intervalCount; frameIndex += 1) {
    const rafTimestampMs = timestamps[frameIndex];
    const endTimestampMs = timestamps[frameIndex + 1];
    const match = findNearestSample(relevant, rafTimestampMs, usedIndexes);
    if (match) {
      usedIndexes.add(match.index);
      frames.push({
        frameIndex,
        rafTimestampMs,
        endTimestampMs,
        productionFrameIndex: match.sample.frameIndex,
        productionSourceIndex: match.sample.sourceIndex,
        join: match.deltaMs === 0 ? "exact" : "near-exact",
        deltaMs: match.deltaMs,
        sample: cloneSample(match.sample),
      });
    } else {
      frames.push({
        frameIndex,
        rafTimestampMs,
        endTimestampMs,
        productionFrameIndex: null,
        productionSourceIndex: null,
        join: "unmatched",
        deltaMs: null,
        sample: null,
      });
    }
  }
  const unmatchedProductionSamples = relevant
    .filter((_, index) => !usedIndexes.has(index))
    .map((sample) => ({ frameIndex: sample.frameIndex, rafTimestampMs: sample.rafTimestampMs, sourceIndex: sample.sourceIndex }));
  const exactCount = frames.filter((frame) => frame.join === "exact").length;
  const nearExactCount = frames.filter((frame) => frame.join === "near-exact").length;
  const unmatchedHarnessFrames = frames.filter((frame) => frame.join === "unmatched").length;
  const deltas = frames.map((frame) => frame.deltaMs).filter(finiteNumber).map(Math.abs);
  const health = {
    status: malformedSamples.length === 0 && unmatchedHarnessFrames === 0 && unmatchedProductionSamples.length === 0 && intervalCount > 0
      ? (nearExactCount === 0 ? "exact" : "exact-or-near-exact")
      : (intervalCount === 0 ? "no-harness-frames" : "incomplete"),
    alignment: "production-sample-rafTimestampMs-to-harness-raf-interval-start-timestamp",
    clock: "shared browser performance.now() origin; wall-clock is not used",
    toleranceMs: PRODUCTION_ATTRIBUTION_JOIN_TOLERANCE_MS,
    harnessFrameCount: intervalCount,
    productionSampleCount: samples.length,
    relevantProductionSampleCount: relevant.length,
    exactCount,
    nearExactCount,
    unmatchedHarnessFrames,
    unmatchedProductionSamples,
    malformedSamples,
    maxAbsDeltaMs: deltas.length === 0 ? null : Math.max(...deltas),
  };
  return { frames, health };
}

export function productionEvidenceForDropout(productionAttribution, frameIndex) {
  if (!isRecord(productionAttribution)) {
    return { available: false, reason: "production attribution evidence object is missing", join: null, sample: null, counters: null, phases: null };
  }
  const joined = Array.isArray(productionAttribution.joinedFrames)
    ? productionAttribution.joinedFrames.find((frame) => frame?.frameIndex === frameIndex)
    : null;
  if (!joined || !isRecord(joined.sample)) {
    return {
      available: false,
      reason: productionAttribution.enabled === true ? "no production ring sample joined this harness rAF frame" : "production attribution is disabled for strict frequency evidence",
      join: joined ?? null,
      sample: null,
      counters: null,
      phases: null,
    };
  }
  return {
    available: true,
    reason: null,
    join: {
      join: joined.join,
      deltaMs: joined.deltaMs,
      rafTimestampMs: joined.rafTimestampMs,
      productionFrameIndex: joined.productionFrameIndex,
    },
    sample: joined.sample,
    counters: { ...joined.sample.counters },
    phases: { ...joined.sample.phases },
  };
}

function counterTotal(sample, counters) {
  return counters.reduce((total, counter) => total + (finiteNumber(sample?.counters?.[counter]) ? sample.counters[counter] : 0), 0);
}

function inclusivePhaseMs(sample, phase) {
  const value = sample?.phases?.[phase];
  return finiteNumber(value) ? value : 0;
}

/**
 * Determine direct production evidence without summing inclusive nested phase
 * timings. A phase is causal evidence only when that one inclusive interval
 * covers at least the same deterministic 70% excess threshold already used by
 * the LoAF decision-tree branch.
 */
export function classifyProductionAttributionEvidence(sample, excessMs, joinKind = "exact") {
  if (!isRecord(sample) || !finiteNumber(excessMs) || excessMs <= 0) return null;
  const requiredMs = excessMs * 0.7;
  const confidence = joinKind === "exact" ? "high" : "medium";
  for (const rule of COUNTER_PHASE_RULES) {
    const count = counterTotal(sample, rule.counters);
    const phaseMs = inclusivePhaseMs(sample, rule.phase);
    if (count > 0 && phaseMs >= requiredMs) {
      return {
        category: rule.category,
        confidence,
        phase: rule.phase,
        phaseMs,
        evidenceMs: phaseMs,
        requiredMs,
        counters: Object.fromEntries(rule.counters.map((counter) => [counter, sample.counters[counter] ?? 0])),
        reason: `${rule.reason}; one inclusive phase duration covers at least 70 percent of excess frame time`,
      };
    }
  }
  const shadowCount = counterTotal(sample, ["shadowRefreshRequests", "shadowRefreshConsumes", "shadowMapRefreshApplied"]);
  const webglMs = inclusivePhaseMs(sample, "webgl-render");
  if ((shadowCount > 0 || sample.shadowRenderIncluded === true) && webglMs >= requiredMs) {
    return {
      category: "app-webgl-render-shadow-included",
      confidence,
      phase: "webgl-render",
      phaseMs: webglMs,
      evidenceMs: webglMs,
      requiredMs,
      counters: {
        shadowRefreshRequests: sample.counters.shadowRefreshRequests ?? 0,
        shadowRefreshConsumes: sample.counters.shadowRefreshConsumes ?? 0,
        shadowMapRefreshApplied: sample.counters.shadowMapRefreshApplied ?? 0,
      },
      reason: "shadow refresh counters/shadowRenderIncluded show shadow work was included in the measured inclusive webgl-render phase; the unavailable shadow-map-render phase is not fabricated",
    };
  }
  for (const rule of DIRECT_PHASE_RULES) {
    const phaseMs = inclusivePhaseMs(sample, rule.phase);
    if (phaseMs >= requiredMs) {
      return {
        category: rule.category,
        confidence,
        phase: rule.phase,
        phaseMs,
        evidenceMs: phaseMs,
        requiredMs,
        counters: {},
        reason: `${rule.reason}; no inclusive nested phases were summed`,
      };
    }
  }
  if (finiteNumber(sample.durationMs) && sample.durationMs >= requiredMs) {
    return {
      category: "app-main-thread",
      confidence: joinKind === "exact" ? "medium" : "low",
      phase: null,
      phaseMs: null,
      evidenceMs: sample.durationMs,
      requiredMs,
      counters: {},
      reason: "the production frame callback covers at least 70 percent of excess frame time, but sparse inclusive phases do not isolate a more specific owner",
    };
  }
  return null;
}

/**
 * Existing schema-v3 dropout decision-tree precedence, extended only with a
 * direct production-evidence app branch. Automation interference remains first
 * because it invalidates the artifact environment; resource/GC evidence keeps
 * its existing position after app-main-thread evidence and before unexplained.
 */
export function classifyDropoutEvidenceDecision({
  automationOverlapCount,
  productionClassification,
  productionAvailable,
  productionJoinKind,
  scriptExcessMs,
  excessMs,
  longAnimationFrameCount,
  resourceCount,
  resourceMethods,
  heapDropBytes,
  traceGcEventCount,
  longTaskCount,
  traceEnabled,
  traceUnavailable,
}) {
  const reasons = [];
  let category = "unexplained";
  let confidence = "low";
  let releaseMeaning = "counts-against-unexplained-budget";
  if (automationOverlapCount > 0) {
    category = "automation-interference";
    confidence = "medium";
    releaseMeaning = "invalidates-artifact-environment";
    reasons.push("automation/CDP/input activity overlaps the dropout window");
  } else if (productionClassification) {
    category = productionClassification.category;
    confidence = productionClassification.confidence;
    releaseMeaning = "product-failure-if-release-evidence";
    reasons.push(productionClassification.reason);
    if (productionJoinKind === "near-exact") reasons.push(`production rAF timestamp joined within ${PRODUCTION_ATTRIBUTION_JOIN_TOLERANCE_MS} ms near-exact tolerance on the same performance.now() clock`);
  } else if (scriptExcessMs >= excessMs * 0.7 && longAnimationFrameCount > 0) {
    category = "app-main-thread";
    confidence = "medium";
    releaseMeaning = "product-failure-if-release-evidence";
    reasons.push(productionAvailable === true
      ? "LoAF script durations cover at least 70 percent of excess frame time; joined production phases/counters did not isolate a more specific owner"
      : "LoAF script durations cover at least 70 percent of excess frame time; production attribution is disabled or unavailable");
  } else if (resourceCount > 0) {
    category = "resource-upload-or-compile";
    confidence = "medium";
    releaseMeaning = "product-or-warmup-policy-failure-if-release-evidence";
    reasons.push(`WebGL compile/upload/allocation methods overlap: ${resourceMethods.join(",")}`);
  } else if ((heapDropBytes >= 1024 * 1024 || traceGcEventCount > 0) && longTaskCount > 0) {
    category = "gc-main-thread";
    confidence = "low";
    releaseMeaning = "product-failure-unless-externally-induced";
    reasons.push(traceGcEventCount > 0 ? "mapped V8/GC trace events overlap a long-task-overlapped dropout" : "heap drops by at least 1 MiB adjacent to a long-task-overlapped dropout; V8 trace attribution is unavailable or inconclusive");
  } else {
    reasons.push("no overlapping automation, direct production phase/counter attribution, sufficient LoAF script attribution, resource upload/compile counters, quality transition, or corroborating heap/GC evidence was measured");
    if (longTaskCount > 0) reasons.push("a long task overlaps, but available attribution does not identify its owner");
    if (!traceEnabled) reasons.push("tracing was off for this run");
    else if (traceUnavailable) reasons.push("trace evidence is unavailable or unparsable");
    else reasons.push("available trace/observer evidence is insufficient for attribution");
  }
  return { category, confidence, releaseMeaning, reasons };
}
