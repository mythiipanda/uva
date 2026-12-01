import * as THREE from "three";
import type { RealtimeClient } from "@/game/net";
import { createAvatar, type AvatarAnimation, type AvatarHandle } from "@/game/player";
import type { PlayerTransform } from "@/types/game";
import type { PlayerIdentity, ServerRealtimeMessage } from "@/types/realtime";

type WireEmote = Extract<ServerRealtimeMessage, { type: "emote" }>["emote"];
type PresencePlayer = PlayerIdentity & { transform?: PlayerTransform };

export interface RemotePlayerManagerOptions {
  /** Render delay behind the freshest sample, mirroring the net-side buffer. */
  interpolationDelayMs?: number;
  /** Drop a remote avatar after this much silence from the wire. */
  staleMs?: number;
  /** How long a network emote overrides the sampled animation. */
  emoteMs?: number;
  /** Floating display-name sprites; skipped where document is unavailable. */
  nameTags?: boolean;
  /** Injectable clock; defaults to Date.now. */
  now?: () => number;
}

export interface RemotePlayerManager {
  /** Scene subtree that owns every remote avatar. */
  readonly group: THREE.Group;
  readonly size: number;
  /** Subscribe to a realtime client; returns the detach function. */
  attach(client: RealtimeClient): () => void;
  /** Advance interpolation and evict stale players. Allocation-free. */
  update(dtSeconds: number): void;
  has(id: string): boolean;
  /** Live render transform for a remote player; do not retain or mutate. */
  transformOf(id: string): PlayerTransform | null;
  /** Invoke for each remote player with a live transform. Allocation-free. */
  forEachTransform(callback: (transform: PlayerTransform) => void): void;
  /** Drop every remote avatar. */
  clear(): void;
  dispose(): void;
}

const DEFAULT_INTERPOLATION_DELAY_MS = 120;
const DEFAULT_STALE_MS = 20_000;
const DEFAULT_EMOTE_MS = 1_800;
const NAME_TAG_Y = 2.06;

// The avatar pose set has no dedicated dance or point clips; the wave and
// jump channels read closest on the low-poly rig.
const EMOTE_ANIMATION: Record<WireEmote, AvatarAnimation> = {
  wave: "wave",
  cheer: "jump",
  dance: "wave",
  point: "wave",
};

interface RemoteEntry {
  avatar: AvatarHandle;
  tag: THREE.Sprite | null;
  prev: PlayerTransform;
  next: PlayerTransform;
  render: PlayerTransform;
  prevAt: number;
  nextAt: number;
  lastSentAt: number;
  hasTransform: boolean;
  lastSeenAt: number;
  emoteAnimation: AvatarAnimation | null;
  emoteUntil: number;
}

function blankTransform(): PlayerTransform {
  return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, movementMode: "grounded", animation: "idle" };
}

function copyTransformInto(dst: PlayerTransform, src: PlayerTransform): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.yaw = src.yaw;
  dst.pitch = src.pitch;
  dst.movementMode = src.movementMode;
  dst.animation = src.animation;
}

function lerpAngle(from: number, to: number, alpha: number): number {
  const fullTurn = Math.PI * 2;
  let delta = (to - from) % fullTurn;
  if (delta > Math.PI) delta -= fullTurn;
  if (delta < -Math.PI) delta += fullTurn;
  return from + delta * alpha;
}

function createNameTag(name: string): THREE.Sprite | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const text = name.slice(0, 32);
  ctx.font = "600 30px 'Libre Franklin', 'Segoe UI', sans-serif";
  const width = Math.min(canvas.width - 16, ctx.measureText(text).width + 30);
  ctx.fillStyle = "rgba(8, 12, 24, 0.55)";
  ctx.beginPath();
  ctx.roundRect((canvas.width - width) / 2, 8, width, 48, 12);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, canvas.width / 2, 34);
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  sprite.scale.set(1.7, 0.42, 1);
  sprite.position.y = NAME_TAG_Y;
  return sprite;
}

function disposeTag(tag: THREE.Sprite): void {
  tag.material.map?.dispose();
  tag.material.dispose();
}

/**
 * Renders the players a realtime client reports. Event-driven: it mirrors
 * join/leave/presence/state/emote messages instead of polling snapshots, so
 * the per-frame update only interpolates into reused transform objects.
 */
export function createRemotePlayerManager(options: RemotePlayerManagerOptions = {}): RemotePlayerManager {
  const delayMs = options.interpolationDelayMs ?? DEFAULT_INTERPOLATION_DELAY_MS;
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const emoteMs = options.emoteMs ?? DEFAULT_EMOTE_MS;
  const nameTags = options.nameTags ?? true;
  const now = options.now ?? ((): number => Date.now());

  const group = new THREE.Group();
  group.name = "remote-players";
  const remotes = new Map<string, RemoteEntry>();
  let selfId: string | null = null;

  function add(identity: PlayerIdentity, transform?: PlayerTransform): void {
    if (identity.id === selfId || remotes.has(identity.id)) return;
    const avatar = createAvatar({
      skinTone: identity.customization.skinTone,
      shirtColor: identity.customization.shirtColor,
      pantsColor: identity.customization.pantsColor,
      hat: identity.customization.hat,
      accentColor: identity.customization.shirtColor,
    });
    avatar.group.name = `remote-player-${identity.id}`;
    // Remote movers stay out of the baked sun shadow map; GameEngine grounds
    // them with blob shadows via forEachTransform.
    avatar.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.castShadow = false;
    });
    const tag = nameTags ? createNameTag(identity.customization.displayName) : null;
    if (tag) avatar.group.add(tag);
    const entry: RemoteEntry = {
      avatar,
      tag,
      prev: blankTransform(),
      next: blankTransform(),
      render: blankTransform(),
      prevAt: 0,
      nextAt: 0,
      lastSentAt: Number.NEGATIVE_INFINITY,
      hasTransform: false,
      lastSeenAt: now(),
      emoteAnimation: null,
      emoteUntil: 0,
    };
    remotes.set(identity.id, entry);
    if (transform) {
      const at = now();
      copyTransformInto(entry.prev, transform);
      copyTransformInto(entry.next, transform);
      copyTransformInto(entry.render, transform);
      entry.prevAt = at;
      entry.nextAt = at;
      entry.hasTransform = true;
      entry.avatar.group.position.set(transform.x, transform.y, transform.z);
      entry.avatar.group.rotation.y = transform.yaw;
    } else {
      entry.avatar.group.visible = false;
    }
    group.add(avatar.group);
  }

  function removeEntry(id: string): void {
    const entry = remotes.get(id);
    if (!entry) return;
    remotes.delete(id);
    entry.avatar.dispose();
    if (entry.tag) disposeTag(entry.tag);
  }

  function applyPresence(players: PresencePlayer[]): void {
    const keep = new Set<string>();
    for (const player of players) {
      if (player.id === selfId) continue;
      keep.add(player.id);
      const existing = remotes.get(player.id);
      if (existing) {
        existing.lastSeenAt = now();
        if (!existing.hasTransform && player.transform) {
          copyTransformInto(existing.prev, player.transform);
          copyTransformInto(existing.next, player.transform);
          existing.prevAt = now();
          existing.nextAt = now();
          existing.hasTransform = true;
          existing.avatar.group.visible = true;
        }
      } else {
        add(player, player.transform);
      }
    }
    for (const id of remotes.keys()) {
      if (!keep.has(id)) removeEntry(id);
    }
  }

  function pushState(id: string, transform: PlayerTransform, sentAt: number): void {
    const entry = remotes.get(id);
    if (!entry || sentAt <= entry.lastSentAt) return;
    entry.lastSentAt = sentAt;
    const at = now();
    entry.lastSeenAt = at;
    if (!entry.hasTransform) {
      copyTransformInto(entry.prev, transform);
      entry.prevAt = at;
      entry.hasTransform = true;
      entry.avatar.group.visible = true;
    } else {
      copyTransformInto(entry.prev, entry.next);
      entry.prevAt = entry.nextAt;
    }
    copyTransformInto(entry.next, transform);
    entry.nextAt = at;
  }

  function playEmote(id: string, emote: WireEmote): void {
    const entry = remotes.get(id);
    if (!entry) return;
    entry.emoteAnimation = EMOTE_ANIMATION[emote];
    entry.emoteUntil = now() + emoteMs;
    entry.lastSeenAt = now();
  }

  return {
    group,

    get size() {
      return remotes.size;
    },

    attach(client) {
      const detach = [
        client.on("welcome", (message) => {
          selfId = message.id;
        }),
        client.on("presence", (message) => applyPresence(message.players)),
        client.on("player-joined", (message) => add(message.player)),
        client.on("player-left", (message) => removeEntry(message.id)),
        client.on("player-state", (message) => pushState(message.id, message.transform, message.sentAt)),
        client.on("emote", (message) => playEmote(message.id, message.emote)),
      ];
      return () => {
        for (const off of detach) off();
      };
    },

    update(dtSeconds) {
      if (remotes.size === 0) return;
      const at = now();
      const renderAt = at - delayMs;
      for (const [id, entry] of remotes) {
        if (staleMs > 0 && at - entry.lastSeenAt > staleMs) {
          removeEntry(id);
          continue;
        }
        if (!entry.hasTransform) continue;
        if (entry.emoteUntil <= at) entry.emoteAnimation = null;
        const span = entry.nextAt - entry.prevAt;
        const alpha = span <= 0 ? 1 : Math.min(1, Math.max(0, (renderAt - entry.prevAt) / span));
        const prev = entry.prev;
        const next = entry.next;
        const target = entry.render;
        target.x = prev.x + (next.x - prev.x) * alpha;
        target.y = prev.y + (next.y - prev.y) * alpha;
        target.z = prev.z + (next.z - prev.z) * alpha;
        target.yaw = lerpAngle(prev.yaw, next.yaw, alpha);
        target.pitch = prev.pitch + (next.pitch - prev.pitch) * alpha;
        const discrete = alpha < 0.5 ? prev : next;
        target.movementMode = discrete.movementMode;
        target.animation = entry.emoteAnimation ?? discrete.animation;
        entry.avatar.update(dtSeconds, target);
      }
    },

    has(id) {
      return remotes.has(id);
    },

    transformOf(id) {
      const entry = remotes.get(id);
      return entry && entry.hasTransform ? entry.render : null;
    },

    forEachTransform(callback) {
      for (const entry of remotes.values()) {
        if (entry.hasTransform) callback(entry.render);
      }
    },

    clear() {
      for (const id of Array.from(remotes.keys())) removeEntry(id);
    },

    dispose() {
      for (const id of Array.from(remotes.keys())) removeEntry(id);
      group.removeFromParent();
    },
  };
}
