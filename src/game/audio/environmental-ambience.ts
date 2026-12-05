import { audioOutput, getAudioContext, retainAudioContext } from "@/lib/audio-context";
import { hasAudioUserGesture, installAudioUserGestureTracking } from "@/lib/audio-user-gesture";
import type { Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import {
  AMBIENCE_LAYER_MAX,
  createAmbienceSurfaceSampler,
  mixEnvironmentalAmbience,
  type AmbienceMix,
  type AmbienceSurfaceKind,
  type AmbienceSurfaceSampler,
} from "./ambience-mix";

export interface EnvironmentalAmbienceFrame {
  hourOfDay: number;
  season: Season;
  x: number;
  z: number;
  playerSpeed: number;
}

export interface EnvironmentalAmbienceOptions {
  hasUserGesture?: () => boolean;
  acquireContext?: () => AudioContext | null;
  outputFor?: (context: AudioContext) => AudioNode;
  retainContext?: () => () => void;
}

interface AmbienceLayer {
  key: keyof AmbienceMix;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

interface AmbienceGraph {
  context: AudioContext;
  master: GainNode;
  layers: AmbienceLayer[];
  nodes: AudioNode[];
}

export interface EnvironmentalAmbience {
  setWorld(world: WorldSnapshot | null): void;
  setPlaying(playing: boolean): void;
  setSoundEnabled(enabled: boolean): void;
  setHidden(hidden: boolean): void;
  update(dt: number, frame: EnvironmentalAmbienceFrame): void;
  dispose(): void;
}

const FADE_OUT_MS = 380;
const PLACE_REFRESH_SECONDS = 0.5;
const APPLY_INTERVAL_SECONDS = 0.24;
const RESUME_RETRY_SECONDS = 1;

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function ambienceNoiseBuffer(context: BaseAudioContext): AudioBuffer {
  let buffer = noiseBuffers.get(context);
  if (!buffer) {
    const length = Math.floor(context.sampleRate * 4);
    buffer = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      for (let index = 0; index < length; index += 1) {
        data[index] = Math.random() * 2 - 1;
      }
    }
    noiseBuffers.set(context, buffer);
  }
  return buffer;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function gustFactor(seconds: number): number {
  const wave =
    Math.sin(seconds * 0.31) +
    Math.sin(seconds * 0.113 + 1.7) * 0.55 +
    Math.sin(seconds * 0.047 + 4.1) * 0.45;
  return clamp01(0.5 + wave / 4);
}

function insectFlutter(seconds: number): number {
  return 0.78 + 0.22 * Math.sin(seconds * 0.9 + Math.sin(seconds * 0.17) * 2);
}

export function createEnvironmentalAmbience(options: EnvironmentalAmbienceOptions = {}): EnvironmentalAmbience {
  installAudioUserGestureTracking();
  const hasUserGesture = options.hasUserGesture ?? hasAudioUserGesture;
  const acquireContext = options.acquireContext ?? getAudioContext;
  const outputFor = options.outputFor ?? audioOutput;
  const retainContext = options.retainContext ?? retainAudioContext;

  let sampler: AmbienceSurfaceSampler | null = null;
  let surface: AmbienceSurfaceKind = "unknown";
  let graph: AmbienceGraph | null = null;
  let releaseContext: (() => void) | null = null;
  let playing = false;
  let soundEnabled = true;
  let hidden = false;
  let disposed = false;
  let playbackOpen = false;
  let elapsed = 0;
  let placeRefresh = 0;
  let applyIn = 0;
  let resumeRetryIn = 0;
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;

  const clearFadeTimer = () => {
    if (fadeTimer === null) return;
    clearTimeout(fadeTimer);
    fadeTimer = null;
  };

  const shouldBeActive = () =>
    !disposed && playing && soundEnabled && !hidden && hasUserGesture();

  const makeLayer = (
    context: AudioContext,
    noise: AudioBuffer,
    key: keyof AmbienceMix,
    filterType: BiquadFilterType,
    frequency: number,
    q: number,
    playbackRate: number,
    offset: number,
  ): AmbienceLayer => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    source.playbackRate.value = playbackRate;
    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(filter);
    filter.connect(gain);
    source.start(context.currentTime + 0.02, offset);
    return { key, source, filter, gain };
  };

  const ensureGraph = (): AmbienceGraph | null => {
    if (graph) return graph;
    const context = acquireContext();
    if (!context) return null;
    releaseContext = retainContext();
    const master = context.createGain();
    master.gain.value = 0;
    master.connect(outputFor(context));
    const noise = ambienceNoiseBuffer(context);
    const layers = [
      makeLayer(context, noise, "air", "lowpass", 430, 0.45, 0.72, 0.13),
      makeLayer(context, noise, "leaves", "bandpass", 1350, 0.65, 1.05, 1.41),
      makeLayer(context, noise, "grass", "bandpass", 2750, 0.8, 1.38, 2.36),
      makeLayer(context, noise, "insects", "bandpass", 4450, 6, 1.72, 3.08),
    ];
    for (const layer of layers) layer.gain.connect(master);
    graph = {
      context,
      master,
      layers,
      nodes: [master, ...layers.flatMap((layer) => [layer.source, layer.filter, layer.gain])],
    };
    return graph;
  };

  const resumeGraph = (target: AmbienceGraph) => {
    if (target.context.state === "suspended") {
      void target.context.resume().catch(() => undefined);
    }
  };

  const syncPlayback = () => {
    if (disposed) return;
    if (shouldBeActive()) {
      const target = ensureGraph();
      if (!target) return;
      clearFadeTimer();
      resumeGraph(target);
      target.master.gain.setTargetAtTime(1, target.context.currentTime, 0.45);
      playbackOpen = true;
      resumeRetryIn = RESUME_RETRY_SECONDS;
      return;
    }

    if (!graph) {
      playbackOpen = false;
      return;
    }
    graph.master.gain.setTargetAtTime(0, graph.context.currentTime, 0.12);
    playbackOpen = false;
    clearFadeTimer();
    const target = graph;
    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      if (!shouldBeActive() && target.context.state === "running") {
        void target.context.suspend().catch(() => undefined);
      }
    }, FADE_OUT_MS);
  };

  const applyMix = (target: AmbienceGraph, frame: EnvironmentalAmbienceFrame) => {
    const mix = mixEnvironmentalAmbience({
      hourOfDay: frame.hourOfDay,
      season: frame.season,
      surface,
      playerSpeed: frame.playerSpeed,
    });
    const gust = gustFactor(elapsed);
    const flutter = insectFlutter(elapsed);
    for (const layer of target.layers) {
      let intensity = mix[layer.key];
      if (layer.key === "air") intensity *= 0.72 + 0.28 * gust;
      else if (layer.key === "leaves") intensity *= 0.42 + 0.58 * gust;
      else if (layer.key === "insects") intensity *= flutter;
      const targetGain = intensity * AMBIENCE_LAYER_MAX[layer.key];
      layer.gain.gain.setTargetAtTime(targetGain, target.context.currentTime, layer.key === "grass" ? 0.18 : 0.7);
    }
  };

  return {
    setWorld(world) {
      sampler = world ? createAmbienceSurfaceSampler(world) : null;
      surface = "unknown";
      placeRefresh = 0;
    },

    setPlaying(next) {
      if (playing === next) return;
      playing = next;
      syncPlayback();
    },

    setSoundEnabled(next) {
      if (soundEnabled === next) return;
      soundEnabled = next;
      syncPlayback();
    },

    setHidden(next) {
      if (hidden === next) return;
      hidden = next;
      syncPlayback();
    },

    update(dt, frame) {
      if (disposed) return;
      const step = Math.max(0, Math.min(0.1, dt));
      elapsed += step;

      if (shouldBeActive() && !playbackOpen) syncPlayback();
      const target = graph;
      if (!target || !playbackOpen) return;

      if (target.context.state === "suspended") {
        resumeRetryIn -= step;
        if (resumeRetryIn <= 0) {
          resumeGraph(target);
          resumeRetryIn = RESUME_RETRY_SECONDS;
        }
      }

      placeRefresh -= step;
      if (sampler && placeRefresh <= 0) {
        surface = sampler(frame.x, frame.z);
        placeRefresh = PLACE_REFRESH_SECONDS;
      }

      applyIn -= step;
      if (applyIn <= 0) {
        applyMix(target, frame);
        applyIn = APPLY_INTERVAL_SECONDS;
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      clearFadeTimer();
      const target = graph;
      graph = null;
      playbackOpen = false;
      if (target) {
        for (const layer of target.layers) layer.source.stop();
        for (const node of target.nodes) node.disconnect();
      }
      releaseContext?.();
      releaseContext = null;
      sampler = null;
    },
  };
}
