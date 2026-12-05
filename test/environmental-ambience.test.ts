import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import {
  AMBIENCE_LAYER_MAX,
  createAmbienceSurfaceSampler,
  mixEnvironmentalAmbience,
  nightFactor,
} from "../src/game/audio/ambience-mix";
import {
  createEnvironmentalAmbience,
  type EnvironmentalAmbienceFrame,
} from "../src/game/audio/environmental-ambience";

class FakeAudioParam {
  value: number;
  targets: Array<{ value: number; startTime: number; timeConstant: number }> = [];

  constructor(value = 0) {
    this.value = value;
  }

  setValueAtTime(value: number): void {
    this.value = value;
  }

  linearRampToValueAtTime(value: number): void {
    this.value = value;
  }

  exponentialRampToValueAtTime(value: number): void {
    this.value = value;
  }

  setTargetAtTime(value: number, startTime: number, timeConstant: number): void {
    this.targets.push({ value, startTime, timeConstant });
    this.value = value;
  }

  cancelScheduledValues(): void {
    this.targets = [];
  }
}

class FakeAudioNode {
  readonly connections: unknown[] = [];
  disconnects = 0;

  connect(destination: unknown): unknown {
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnects += 1;
  }
}

class FakeGainNode extends FakeAudioNode {
  readonly gain = new FakeAudioParam();
}

class FakeBiquadFilterNode extends FakeAudioNode {
  type: BiquadFilterType = "lowpass";
  readonly frequency = new FakeAudioParam();
  readonly Q = new FakeAudioParam();
}

class FakeBufferSourceNode extends FakeAudioNode {
  buffer: unknown = null;
  loop = false;
  readonly playbackRate = new FakeAudioParam(1);
  startCalls = 0;
  stopCalls = 0;

  start(): void {
    this.startCalls += 1;
  }

  stop(): void {
    this.stopCalls += 1;
  }
}

class FakeAudioBuffer {
  private readonly channels: Float32Array[];

  constructor(channelCount: number, readonly length: number) {
    this.channels = Array.from({ length: channelCount }, () => new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

class FakeAudioContext {
  readonly sampleRate = 48000;
  readonly destination = new FakeAudioNode();
  readonly gains: FakeGainNode[] = [];
  readonly filters: FakeBiquadFilterNode[] = [];
  readonly sources: FakeBufferSourceNode[] = [];
  readonly buffers: FakeAudioBuffer[] = [];
  state: AudioContextState = "suspended";
  currentTime = 0;
  resumeCalls = 0;
  suspendCalls = 0;

  createGain(): FakeGainNode {
    const node = new FakeGainNode();
    this.gains.push(node);
    return node;
  }

  createBiquadFilter(): FakeBiquadFilterNode {
    const node = new FakeBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  createBufferSource(): FakeBufferSourceNode {
    const node = new FakeBufferSourceNode();
    this.sources.push(node);
    return node;
  }

  createBuffer(channelCount: number, length: number): FakeAudioBuffer {
    const buffer = new FakeAudioBuffer(channelCount, length);
    this.buffers.push(buffer);
    return buffer;
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = "running";
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.suspendCalls += 1;
    this.state = "suspended";
    return Promise.resolve();
  }
}

function frame(patch: Partial<EnvironmentalAmbienceFrame> = {}): EnvironmentalAmbienceFrame {
  return {
    hourOfDay: 22,
    season: "summer",
    x: 0,
    z: 0,
    playerSpeed: 0,
    ...patch,
  };
}

function ambienceWorld() {
  const world = emptyWorldSnapshot();
  world.areas.push(
    {
      id: "lawn",
      outline: [[-60, -60], [60, -60], [60, 60], [-60, 60]],
      kind: "grass",
    },
    {
      id: "grove",
      outline: [[-12, -12], [12, -12], [12, 12], [-12, 12]],
      kind: "wood",
    },
    {
      id: "plaza",
      outline: [[80, -20], [120, -20], [120, 20], [80, 20]],
      holes: [[[90, -8], [110, -8], [110, 8], [90, 8]]],
      kind: "plaza",
    },
  );
  return world;
}

function harness(initialGesture: boolean) {
  const context = new FakeAudioContext();
  let gesture = initialGesture;
  let retainCalls = 0;
  let releaseCalls = 0;
  const acquireContext = vi.fn(() => context as unknown as AudioContext);
  const ambience = createEnvironmentalAmbience({
    hasUserGesture: () => gesture,
    acquireContext,
    outputFor: () => context.destination as unknown as AudioNode,
    retainContext: () => {
      retainCalls += 1;
      return () => {
        releaseCalls += 1;
      };
    },
  });
  return {
    ambience,
    context,
    acquireContext,
    retainCalls: () => retainCalls,
    releaseCalls: () => releaseCalls,
    setGesture(next: boolean) {
      gesture = next;
    },
  };
}

function activate(h: ReturnType<typeof harness>): void {
  h.ambience.setWorld(ambienceWorld());
  h.ambience.setPlaying(true);
  h.ambience.update(1 / 60, frame());
}

function latestTarget(param: FakeAudioParam): number {
  return param.targets[param.targets.length - 1]?.value ?? param.value;
}

describe("environmental ambience mix", () => {
  it("selects a seasonally and nocturnally appropriate insect bed", () => {
    const summerNight = mixEnvironmentalAmbience({ hourOfDay: 22, season: "summer", surface: "grass", playerSpeed: 0 });
    const autumnNight = mixEnvironmentalAmbience({ hourOfDay: 22, season: "autumn", surface: "grass", playerSpeed: 0 });
    const winterNight = mixEnvironmentalAmbience({ hourOfDay: 22, season: "winter", surface: "grass", playerSpeed: 0 });
    const summerNoon = mixEnvironmentalAmbience({ hourOfDay: 12, season: "summer", surface: "grass", playerSpeed: 0 });

    expect(summerNight.insects).toBeGreaterThan(0.85);
    expect(autumnNight.insects).toBeGreaterThan(0.35);
    expect(autumnNight.insects).toBeLessThan(summerNight.insects);
    expect(winterNight.insects).toBe(0);
    expect(summerNoon.insects).toBe(0);
  });

  it("fades night smoothly at dusk and dawn boundaries", () => {
    expect(nightFactor(12)).toBe(0);
    expect(nightFactor(17)).toBe(0);
    expect(nightFactor(18)).toBeGreaterThan(0);
    expect(nightFactor(18)).toBeLessThan(1);
    expect(nightFactor(22)).toBe(1);
    expect(nightFactor(5)).toBeGreaterThan(0);
    expect(nightFactor(5)).toBeLessThan(1);
    expect(nightFactor(6)).toBe(0);
  });

  it("uses surface and player context without exceeding normalized layer bounds", () => {
    const wood = mixEnvironmentalAmbience({ hourOfDay: 20, season: "autumn", surface: "wood", playerSpeed: 0 });
    const plaza = mixEnvironmentalAmbience({ hourOfDay: 20, season: "autumn", surface: "plaza", playerSpeed: 0 });
    const idleGrass = mixEnvironmentalAmbience({ hourOfDay: 20, season: "summer", surface: "grass", playerSpeed: 0 });
    const walkingGrass = mixEnvironmentalAmbience({ hourOfDay: 20, season: "summer", surface: "grass", playerSpeed: 4.6 });

    expect(wood.leaves).toBeGreaterThan(plaza.leaves);
    expect(wood.air).toBeLessThan(plaza.air);
    expect(walkingGrass.grass).toBeGreaterThan(idleGrass.grass * 4);
    expect(idleGrass.air).toBeGreaterThan(0.8);

    for (const season of ["spring", "summer", "autumn", "winter"] as const) {
      for (const surface of ["grass", "wood", "plaza", "water", "sports", "parking", "construction", "unknown"] as const) {
        const mix = mixEnvironmentalAmbience({ hourOfDay: 23, season, surface, playerSpeed: 30 });
        for (const value of Object.values(mix)) {
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("samples the most local surface polygon and honors holes", () => {
    const sample = createAmbienceSurfaceSampler(ambienceWorld());
    expect(sample(0, 0)).toBe("wood");
    expect(sample(30, 30)).toBe("grass");
    expect(sample(100, 0)).toBe("unknown");
    expect(sample(85, 0)).toBe("plaza");
    expect(sample(500, 500)).toBe("unknown");
  });
});

describe("environmental ambience lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates no audio context or nodes before a user gesture", () => {
    const h = harness(false);
    h.ambience.setWorld(ambienceWorld());
    h.ambience.setPlaying(true);
    h.ambience.update(1 / 60, frame());

    expect(h.acquireContext).not.toHaveBeenCalled();
    expect(h.context.sources).toHaveLength(0);

    h.setGesture(true);
    h.ambience.update(1 / 60, frame());

    expect(h.acquireContext).toHaveBeenCalledTimes(1);
    expect(h.context.resumeCalls).toBe(1);
    expect(h.context.sources).toHaveLength(4);
    expect(h.retainCalls()).toBe(1);
    h.ambience.dispose();
  });

  it("fades out and suspends when sound is turned off, then resumes cleanly", () => {
    const h = harness(true);
    activate(h);
    const master = h.context.gains[0]!;
    expect(latestTarget(master.gain)).toBe(1);

    h.ambience.setSoundEnabled(false);
    expect(latestTarget(master.gain)).toBe(0);
    expect(h.context.suspendCalls).toBe(0);
    vi.advanceTimersByTime(381);
    expect(h.context.suspendCalls).toBe(1);

    h.ambience.setSoundEnabled(true);
    expect(h.context.resumeCalls).toBe(2);
    expect(latestTarget(master.gain)).toBe(1);
    vi.advanceTimersByTime(500);
    expect(h.context.suspendCalls).toBe(1);
    h.ambience.dispose();
  });

  it("handles pause and tab visibility as interruptible lifecycle states", () => {
    const h = harness(true);
    activate(h);

    h.ambience.setPlaying(false);
    vi.advanceTimersByTime(100);
    h.ambience.setPlaying(true);
    vi.advanceTimersByTime(500);
    expect(h.context.suspendCalls).toBe(0);

    h.ambience.setHidden(true);
    vi.advanceTimersByTime(381);
    expect(h.context.suspendCalls).toBe(1);

    h.ambience.setHidden(false);
    expect(h.context.resumeCalls).toBe(2);
    h.ambience.dispose();
  });

  it("disposes sources, connections, and the retained context exactly once", () => {
    const h = harness(true);
    activate(h);

    h.ambience.dispose();
    expect(h.context.sources.every((source) => source.stopCalls === 1)).toBe(true);
    expect(h.context.gains.every((gain) => gain.disconnects === 1)).toBe(true);
    expect(h.context.filters.every((filter) => filter.disconnects === 1)).toBe(true);
    expect(h.releaseCalls()).toBe(1);

    h.ambience.update(1 / 60, frame());
    h.ambience.dispose();
    expect(h.context.sources.every((source) => source.stopCalls === 1)).toBe(true);
    expect(h.releaseCalls()).toBe(1);
  });

  it("keeps node and buffer use bounded across repeated lifecycle and mix updates", () => {
    const h = harness(true);
    activate(h);

    for (let index = 0; index < 12; index += 1) {
      h.ambience.setPlaying(false);
      vi.advanceTimersByTime(500);
      h.ambience.setPlaying(true);
      h.ambience.update(0.25, frame({ x: index * 7, z: index * -3, hourOfDay: 18 + (index % 5), playerSpeed: index % 2 }));
    }

    expect(h.acquireContext).toHaveBeenCalledTimes(1);
    expect(h.context.buffers).toHaveLength(1);
    expect(h.context.sources).toHaveLength(4);
    expect(h.context.filters).toHaveLength(4);
    expect(h.context.gains).toHaveLength(5);
    expect(h.context.sources.every((source) => source.startCalls === 1)).toBe(true);
    h.ambience.dispose();
  });

  it("keeps every synthesized layer below restrained gain ceilings", () => {
    const h = harness(true);
    activate(h);
    for (let index = 0; index < 8; index += 1) {
      h.ambience.update(0.25, frame({ playerSpeed: 8, hourOfDay: 22, season: "summer" }));
    }

    const layerGains = h.context.gains.slice(1);
    const ceilings = [AMBIENCE_LAYER_MAX.air, AMBIENCE_LAYER_MAX.leaves, AMBIENCE_LAYER_MAX.grass, AMBIENCE_LAYER_MAX.insects];
    expect(layerGains).toHaveLength(4);
    for (const [index, gain] of layerGains.entries()) {
      for (const target of gain.gain.targets) {
        expect(target.value).toBeLessThanOrEqual(ceilings[index]!);
      }
    }
    h.ambience.dispose();
  });
});
