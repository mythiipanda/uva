export const PERF_ATTRIBUTION_SCHEMA_VERSION = 1;
export const PERF_ATTRIBUTION_KIND = "uva-production-perf-attribution";
export const PERF_ATTRIBUTION_DEFAULT_CAPACITY = 900;

export const PERF_PHASE_IDS = [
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
] as const;

export type PerfPhaseId = (typeof PERF_PHASE_IDS)[number];

export const PERF_COUNTER_IDS = [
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
] as const;

export type PerfCounterId = (typeof PERF_COUNTER_IDS)[number];
export type PerfCounterSample = Record<PerfCounterId, number>;

export interface PerfAttributionFrameSample {
  schemaVersion: typeof PERF_ATTRIBUTION_SCHEMA_VERSION;
  frameIndex: number;
  rafTimestampMs: number;
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
  phases: Partial<Record<PerfPhaseId, number>>;
  counters: PerfCounterSample;
  shadowRenderIncluded: boolean;
}

export interface PerfAttributionState {
  schemaVersion: typeof PERF_ATTRIBUTION_SCHEMA_VERSION;
  kind: typeof PERF_ATTRIBUTION_KIND;
  enabled: boolean;
  userTiming: boolean;
  capacity: number;
  ringSamples: number;
  totalFramesRecorded: number;
  overflowDroppedSamples: number;
  phaseIds: readonly PerfPhaseId[];
  counterIds: readonly PerfCounterId[];
  counterSemantics: Record<string, string>;
  unavailablePhases: Record<string, string>;
  activation: Record<string, string>;
}

export interface PerfAttributionSnapshot extends PerfAttributionState {
  samples: PerfAttributionFrameSample[];
}

export interface PerfAttributionConfig {
  enabled?: boolean;
  capacity?: number;
  userTiming?: boolean;
}

interface ActiveFrame {
  frameIndex: number;
  rafTimestampMs: number;
  startedAtMs: number;
  phases: Partial<Record<PerfPhaseId, number>>;
  counters: PerfCounterSample;
  shadowRenderIncluded: boolean;
}

const UNAVAILABLE_PHASES: Record<string, string> = {
  "scene-render-enqueue":
    "THREE.WebGLRenderer.render interleaves scene traversal, render-list enqueue, shadow-map rendering, and WebGL submission; no production seam isolates enqueue without renderer semantic refactoring. The monolithic webgl-render phase is measured instead.",
  "shadow-map-render":
    "Shadow-map draw work occurs inside WebGLRenderer.render when a refresh is applied. Shadow refresh request/consume/apply counters and shadowRenderIncluded frame flags are measured, but the GPU/CPU shadow pass is not separately isolated.",
  "terrain-height-sampling":
    "Terrain height interpolation is encapsulated in the terrain sampler, which is outside the Phase B ownership seam. terrainHeightSampleQueries counts collision raycastDown queries known to perform terrain height lookup work; it is not a total internal interpolation count.",
};

const COUNTER_SEMANTICS: Record<string, string> = {
  fixedSubsteps: "PlayerController fixed movement substeps executed in the frame.",
  collisionResolveCircleCalls: "WorldCollisionSystem.resolveCircle query calls.",
  collisionResolveCapsuleCalls: "WorldCollisionSystem.resolveCapsule query calls.",
  collisionRaycastDownCalls: "WorldCollisionSystem.raycastDown query calls.",
  collisionCandidateIterations: "Collider candidates examined inside spatial-hash cells, before or during vertical/overlap rejection.",
  collisionHits: "Collision hits returned by resolveCircle/resolveCapsule queries.",
  terrainHeightSampleQueries: "raycastDown queries that perform terrain height lookup work; not a complete count of sampler-internal evaluations.",
  terrainLodTilesEvaluated: "Lazy terrain heightfield tile states evaluated for LOD in updateLazyHeightfieldTiles.",
  terrainTileRebuilds: "Lazy terrain heightfield tile meshes rebuilt.",
  terrainTrianglesRebuilt: "Indexed triangles in newly built terrain tile geometry, counted when each rebuild completes.",
  shadowRefreshRequests: "SkyRig shadow refresh requests that mark the sun shadow map dirty.",
  shadowRefreshConsumes: "Consumed pending SkyRig shadow refresh requests.",
  shadowMapRefreshApplied: "Frames where a consumed shadow refresh caused renderer.shadowMap.needsUpdate to be applied.",
};

function zeroCounters(): PerfCounterSample {
  return {
    fixedSubsteps: 0,
    collisionResolveCircleCalls: 0,
    collisionResolveCapsuleCalls: 0,
    collisionRaycastDownCalls: 0,
    collisionCandidateIterations: 0,
    collisionHits: 0,
    terrainHeightSampleQueries: 0,
    terrainLodTilesEvaluated: 0,
    terrainTileRebuilds: 0,
    terrainTrianglesRebuilt: 0,
    shadowRefreshRequests: 0,
    shadowRefreshConsumes: 0,
    shadowMapRefreshApplied: 0,
  };
}

function truthyActivation(value: string | null): boolean {
  if (value === null) return false;
  const normalized = value.toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "ring" || normalized === "timing" || normalized === "on";
}

function positiveCapacity(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isFinite(parsed)) return null;
  const integer = Math.floor(parsed);
  if (integer < 1 || integer > 10000) return null;
  return integer;
}

function cloneSample(sample: PerfAttributionFrameSample): PerfAttributionFrameSample {
  return {
    ...sample,
    phases: { ...sample.phases },
    counters: { ...sample.counters },
  };
}

function emitUserTimingMeasure(name: string, startMs: number, endMs: number): void {
  if (typeof performance === "undefined" || typeof performance.measure !== "function") return;
  try {
    performance.measure(name, { start: startMs, end: endMs });
  } catch {
  }
}

export class ProductionPerfAttribution {
  enabled = false;
  userTiming = false;
  capacity = PERF_ATTRIBUTION_DEFAULT_CAPACITY;

  private ring: Array<PerfAttributionFrameSample | undefined> = [];
  private writeIndex = 0;
  private totalFramesRecorded = 0;
  private overflowDroppedSamples = 0;
  private active: ActiveFrame | null = null;
  private readonly phaseStarts: Partial<Record<PerfPhaseId, number>> = {};

  configure(config: PerfAttributionConfig): void {
    if (config.capacity !== undefined) {
      const capacity = positiveCapacity(config.capacity);
      if (capacity !== null && capacity !== this.capacity) {
        this.capacity = capacity;
        this.ring = [];
        this.writeIndex = 0;
      }
    }
    if (config.userTiming !== undefined) this.userTiming = config.userTiming;
    if (config.enabled !== undefined) this.enabled = config.enabled;
    if (!this.enabled) this.active = null;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.active = null;
  }

  beginFrame(rafTimestampMs: number): void {
    if (!this.enabled) return;
    const startedAtMs = performance.now();
    if (this.active) this.overflowDroppedSamples += 1;
    this.totalFramesRecorded += 1;
    this.active = {
      frameIndex: this.totalFramesRecorded,
      rafTimestampMs,
      startedAtMs,
      phases: {},
      counters: zeroCounters(),
      shadowRenderIncluded: false,
    };
  }

  endFrame(): void {
    if (!this.enabled) return;
    const active = this.active;
    if (!active) return;
    const endedAtMs = performance.now();
    const phases: Partial<Record<PerfPhaseId, number>> = {};
    for (const phase of PERF_PHASE_IDS) {
      const duration = active.phases[phase];
      if (duration !== undefined) phases[phase] = duration;
    }
    const sample: PerfAttributionFrameSample = {
      schemaVersion: PERF_ATTRIBUTION_SCHEMA_VERSION,
      frameIndex: active.frameIndex,
      rafTimestampMs: active.rafTimestampMs,
      startedAtMs: active.startedAtMs,
      endedAtMs,
      durationMs: Math.max(0, endedAtMs - active.startedAtMs),
      phases,
      counters: { ...active.counters },
      shadowRenderIncluded: active.shadowRenderIncluded,
    };
    if (this.ring.length < this.capacity) {
      this.ring.push(sample);
    } else {
      this.ring[this.writeIndex] = sample;
      this.overflowDroppedSamples += 1;
    }
    this.writeIndex = this.capacity === 0 ? 0 : (this.writeIndex + 1) % this.capacity;
    this.active = null;
    if (this.userTiming) emitUserTimingMeasure("uva:perf-frame", active.startedAtMs, endedAtMs);
  }

  beginPhase(phase: PerfPhaseId): void {
    if (!this.enabled || !this.active) return;
    this.phaseStarts[phase] = performance.now();
  }

  endPhase(phase: PerfPhaseId): void {
    if (!this.enabled || !this.active) return;
    const start = this.phaseStarts[phase];
    if (start === undefined) return;
    const end = performance.now();
    this.active.phases[phase] = (this.active.phases[phase] ?? 0) + Math.max(0, end - start);
    delete this.phaseStarts[phase];
    if (this.userTiming) emitUserTimingMeasure(`uva:phase:${phase}`, start, end);
  }

  count(counter: PerfCounterId, amount = 1): void {
    if (!this.enabled || !this.active) return;
    this.active.counters[counter] += amount;
  }

  markShadowRenderIncluded(): void {
    if (!this.enabled || !this.active) return;
    this.active.shadowRenderIncluded = true;
  }

  orderedSamples(): PerfAttributionFrameSample[] {
    const present = this.ring.filter((sample): sample is PerfAttributionFrameSample => sample !== undefined);
    if (present.length < this.capacity) return present.map(cloneSample);
    const ordered: PerfAttributionFrameSample[] = [];
    for (let index = 0; index < present.length; index += 1) {
      const sample = this.ring[(this.writeIndex + index) % this.capacity];
      if (sample) ordered.push(cloneSample(sample));
    }
    return ordered;
  }

  drainSamples(): PerfAttributionFrameSample[] {
    const samples = this.orderedSamples();
    this.ring = [];
    this.writeIndex = 0;
    return samples;
  }

  state(): PerfAttributionState {
    return {
      schemaVersion: PERF_ATTRIBUTION_SCHEMA_VERSION,
      kind: PERF_ATTRIBUTION_KIND,
      enabled: this.enabled,
      userTiming: this.userTiming,
      capacity: this.capacity,
      ringSamples: this.ring.filter((sample) => sample !== undefined).length,
      totalFramesRecorded: this.totalFramesRecorded,
      overflowDroppedSamples: this.overflowDroppedSamples,
      phaseIds: PERF_PHASE_IDS,
      counterIds: PERF_COUNTER_IDS,
      counterSemantics: { ...COUNTER_SEMANTICS },
      unavailablePhases: { ...UNAVAILABLE_PHASES },
      activation: {
        queryParam: "uvaPerfAttrib=1|ring|timing (also accepts uva-perf-attrib)",
        capacityQueryParam: "uvaPerfAttribCapacity=<1..10000> (also accepts uva-perf-attrib-capacity)",
        userTimingQueryParam: "uvaPerfAttribTiming=1 (also accepts uva-perf-attrib-timing)",
        prebootGlobal: "__UVA_PERF_ATTRIBUTION_CONFIG__={enabled:true,capacity,userTiming}",
        runtimeHook: "__UVA_PERF__.setPerfAttributionEnabled(boolean); __UVA_PERF__.configurePerfAttribution(config)",
      },
    };
  }

  snapshot(): PerfAttributionSnapshot {
    return {
      ...this.state(),
      samples: this.orderedSamples(),
    };
  }

  reset(): void {
    this.ring = [];
    this.writeIndex = 0;
    this.totalFramesRecorded = 0;
    this.overflowDroppedSamples = 0;
    this.active = null;
    for (const phase of PERF_PHASE_IDS) delete this.phaseStarts[phase];
  }
}

export const perfAttribution = new ProductionPerfAttribution();

function configureFromRuntime(): void {
  const scope = globalThis as typeof globalThis & {
    location?: { search: string };
    __UVA_PERF_ATTRIBUTION_CONFIG__?: PerfAttributionConfig;
    __UVA_PERF_ATTRIBUTION_RECORDER__?: ProductionPerfAttribution;
  };
  const config = scope.__UVA_PERF_ATTRIBUTION_CONFIG__;
  if (config) perfAttribution.configure(config);

  const location = scope.location;
  if (location?.search) {
    const params = new URLSearchParams(location.search);
    const activation = params.get("uvaPerfAttrib") ?? params.get("uva-perf-attrib");
    const timing = params.get("uvaPerfAttribTiming") ?? params.get("uva-perf-attrib-timing");
    const capacity = params.get("uvaPerfAttribCapacity") ?? params.get("uva-perf-attrib-capacity");
    perfAttribution.configure({
      ...(truthyActivation(activation) ? { enabled: true } : {}),
      ...(truthyActivation(activation) && activation?.toLowerCase() === "timing" ? { userTiming: true } : {}),
      ...(truthyActivation(timing) ? { userTiming: true } : {}),
      ...(positiveCapacity(capacity) !== null ? { capacity: positiveCapacity(capacity)! } : {}),
    });
  }

  scope.__UVA_PERF_ATTRIBUTION_RECORDER__ = perfAttribution;
}

configureFromRuntime();
