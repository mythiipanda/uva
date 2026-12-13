import * as THREE from "three";
import { createCameraRig, type CameraRig } from "@/game/camera";
import type { GameClock } from "@/game/events";
import { createKeyboardMouseInput, createInputFrame, createVirtualJoystick, type KeyboardMouseInput, type VirtualJoystick } from "@/game/input";
import { createDiscObject, createNpcObject, npcVisualLod, sampleNpcGround, sampleVehicleGround, setNpcDressSeason, syncNpcObject, type NpcContext, type NpcState } from "@/game/npc";
import { createAvatar, createFlatCollision, createInteractionRegistry, createPlayerController, type AvatarHandle, type PlayerController } from "@/game/player";
import { BETA_BRIDGE_PAINTS, type GameplayEvent, type QuestContext, type QuestStateView } from "@/game/quests";
import { createWorldRuntime, type WorldRuntime, type WorldRuntimeMount } from "@/game/world/runtime";
import { colonnadePaverTextureStatus, preloadColonnadePaverTextures } from "@/game/world/landmarks/lawn";
import { centralPaverPackedAtlasTexture, centralPaverTextureDiagnostics } from "@/game/render/central-paver-texture";
import { facadeBrickPackedAtlasTexture, facadeBrickTextureDiagnostics } from "@/game/render/facade-brick-texture";
import { leafset027ClusterAtlasTexture, leafset027TextureDiagnostics } from "@/game/world/vegetation-leaf-photo-texture";
import { createTeleportPlanner, type TeleportPlanner } from "@/game/world/teleport";
import { createPlaceIndex, createPlaceResolutionTarget, type PlaceIndex } from "@/game/world/place-index";
import {
  createRealtimeClient,
  realtimeWebSocketUrl,
  validatePlayerCustomization,
  type RealtimeClient,
  type RealtimeClientOptions,
  type RealtimeConnectionStatus,
} from "@/game/net";
import { createBlobShadows, type BlobShadows } from "@/game/render/blobShadow";
import { createAdaptiveQualityGovernor, QUALITY_PROFILES, rendererLightingSettings, type AdaptiveQualityGovernor } from "@/game/render/quality";
import { createEnvironmentalAmbience } from "@/game/audio/environmental-ambience";
import { semanticSolarHour } from "@/game/world/solar";
import { perfAttribution } from "@/game/perf/attribution";
import { createGameplayRuntime, type GameplayRuntime } from "./gameplay";
import { createRemotePlayerManager, type RemotePlayerManager } from "./remote-players";
import type { InputFrame } from "@/game/core/systems";
import type { InterfaceCommand } from "@/lib/interface";
import {
  getWorldLoadingState,
  reportWorldRuntimeError,
  reportWorldRuntimeReady,
} from "@/lib/world-loading";
import { DEFAULT_GAME_SETTINGS, NAVIGATION_EXACT_ARRIVAL_OFFSET_METERS } from "@/types/game";
import type { AppMode, GameEvent, GameSettings, GameSnapshot, NavigationTeleportResult, PlayerCustomization, QualityStatus, WorldLoadingState } from "@/types/game";

export type GameEventListener = (event: GameEvent) => void;

export interface GameEngineOptions {
  /** Enter online mode once the world finishes loading. Default true. */
  online?: boolean;
  /** WebSocket endpoint; defaults to same-origin /api/realtime. */
  realtimeUrl?: string;
  /** Socket factory override for tests and embeds. */
  createSocket?: (url: string) => WebSocket;
  /** Local identity broadcast to remote players. */
  customization?: Partial<PlayerCustomization>;
  /** Built-in DOM joystick for bare engine embeds. React shells should disable
   * this when they provide their own touch controls. Default true. */
  virtualJoystick?: boolean;
  proofHideLocalAvatar?: boolean;
  proofHideNpcs?: boolean;
}

const UVA_BLUE = 0x232d4b;
const OFFER_REFRESH_SECONDS = 0.15;
const INITIAL_SPAWN = { x: -61.56, z: 144.46, yaw: -0.35009 } as const;

const DEFAULT_PLAYER_CUSTOMIZATION: PlayerCustomization = {
  displayName: "Wahoo",
  skinTone: "#e0a884",
  shirtColor: "#e57200",
  pantsColor: "#232d4b",
  hat: "cavalier",
};

function mergeCustomization(base: PlayerCustomization, patch?: Partial<PlayerCustomization>): PlayerCustomization {
  const next = { ...base };
  if (!patch) return next;
  if (patch.displayName !== undefined) next.displayName = patch.displayName;
  if (patch.skinTone !== undefined) next.skinTone = patch.skinTone;
  if (patch.shirtColor !== undefined) next.shirtColor = patch.shirtColor;
  if (patch.pantsColor !== undefined) next.pantsColor = patch.pantsColor;
  if (patch.hat !== undefined) next.hat = patch.hat;
  return next;
}

type RuntimeSystems = WorldRuntimeMount & {
  teleport: TeleportPlanner;
};

function disposeNpcObject(object: THREE.Object3D): void {
  object.removeFromParent();
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (!child.geometry.userData.sharedNpcAsset) child.geometry.dispose();
      const material = child.material;
      const materials = Array.isArray(material) ? material : [material];
      for (const m of materials) {
        if (!m.userData.sharedNpcAsset) m.dispose();
      }
    }
  });
}


export interface NpcProofProjection {
  valid: boolean;
  viewZ: number;
  ndcX: number | null;
  ndcY: number | null;
  ndcZ: number | null;
  screenX: number | null;
  screenY: number | null;
  frameLabel: "in-frame" | "edge" | "out-of-frame" | "behind-camera" | "invalid";
}

/** Perspective-project one copied proof point with the same Three.js matrix
 * path used by rendering. The caller owns camera matrix freshness; this pure
 * helper performs the perspective divide through Vector3.project(). */
export function projectNpcProofPoint(
  camera: THREE.PerspectiveCamera,
  x: number,
  y: number,
  z: number,
  viewportWidth: number,
  viewportHeight: number,
): NpcProofProjection {
  const center = new THREE.Vector3(x, y, z);
  const viewPoint = center.clone().applyMatrix4(camera.matrixWorldInverse);
  const clip = center.clone().project(camera);
  const finite = Number.isFinite(clip.x) && Number.isFinite(clip.y) && Number.isFinite(clip.z);
  const inDepth = viewPoint.z < 0 && clip.z >= -1 && clip.z <= 1;
  const inPlane = finite && Math.abs(clip.x) <= 1 && Math.abs(clip.y) <= 1;
  const edge = finite && inDepth && inPlane && (Math.abs(clip.x) > 0.82 || Math.abs(clip.y) > 0.86);
  return {
    valid: finite && viewPoint.z < 0,
    viewZ: viewPoint.z,
    ndcX: finite ? clip.x : null,
    ndcY: finite ? clip.y : null,
    ndcZ: finite ? clip.z : null,
    screenX: finite && viewportWidth > 0 ? ((clip.x + 1) / 2) * viewportWidth : null,
    screenY: finite && viewportHeight > 0 ? ((1 - clip.y) / 2) * viewportHeight : null,
    frameLabel: !finite || viewPoint.z >= 0 ? "behind-camera" : !inDepth || !inPlane ? "out-of-frame" : edge ? "edge" : "in-frame",
  };
}

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly emit: GameEventListener;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private clock = new THREE.Clock();
  private frameHandle = 0;
  private frameCount = 0;
  private resizeObserver: ResizeObserver | null = null;
  private disposed = false;

  private input: KeyboardMouseInput | null = null;
  private joystick: VirtualJoystick | null = null;
  private readonly inputFrame: InputFrame = createInputFrame();
  private readonly joystickFrame = { x: 0, y: 0, active: false };
  private controller: PlayerController | null = null;
  private avatar: AvatarHandle | null = null;
  private rig: CameraRig | null = null;
  private systems: RuntimeSystems | null = null;
  private worldRuntime: WorldRuntime | null = null;
  private placeIndex: PlaceIndex | null = null;
  private readonly navigationTeleportOutcomes: NavigationTeleportResult[] = [];
  private readonly placeResolution = createPlaceResolutionTarget();
  private readonly fallbackCollision = createFlatCollision();
  private worldInfo = { parseMs: 0, loadMs: 0, bytes: 0, buildings: 0, landmarks: 0 };
  private worldLoadInFlight = false;
  private worldLoadFailed = false;

  private gameplay: GameplayRuntime | null = null;
  private npcGroup: THREE.Group | null = null;
  private blobShadows: BlobShadows | null = null;
  private readonly npcObjects = new Map<string, THREE.Group>();
  private readonly discObjects = new Map<string, THREE.Mesh>();
  private readonly npcGroundSamples = new Map<string, { x: number; z: number; y: number; elapsed: number }>();
  private readonly liveIds = new Set<string>();
  private bridgeObject: THREE.Object3D | null = null;
  private readonly interactions = createInteractionRegistry();
  private offerSignature = "";
  private offerTimer = 0;
  private readonly gameClock: GameClock = { hourOfDay: 12, season: "autumn" };
  private readonly gameplayCtx: QuestContext = { playerX: 0, playerZ: 0, clock: this.gameClock };
  private readonly npcCtx: NpcContext = { playerX: 0, playerZ: 0, clock: this.gameClock };
  private mode: AppMode = "menu";
  private touchMoveX = 0;
  private touchMoveZ = 0;
  private touchJumpHeld = false;
  private touchJumpQueued = false;
  private touchSprintHeld = false;
  private queuedInteract = false;
  private readonly ambience = createEnvironmentalAmbience();
  private readonly handlePageHide = (): void => {
    this.gameplay?.flush();
    this.ambience.setHidden(true);
  };
  private readonly handleVisibilityChange = (): void => {
    if (typeof document !== "undefined") this.ambience.setHidden(document.visibilityState === "hidden");
  };

  private customization: PlayerCustomization;
  private onlineWanted: boolean;
  private net: RealtimeClient | null = null;
  private netDetach: (() => void) | null = null;
  private netStatus: RealtimeConnectionStatus = "offline";
  private remotePlayers: RemotePlayerManager | null = null;
  private readonly qualityGovernor: AdaptiveQualityGovernor = createAdaptiveQualityGovernor();
  private lightingPipelineKey = "";

  private settings: GameSettings = { ...DEFAULT_GAME_SETTINGS };

  private readonly engineOptions: GameEngineOptions;

  constructor(container: HTMLElement, emit: GameEventListener, options: GameEngineOptions = {}) {
    this.container = container;
    this.emit = emit;
    this.engineOptions = options;
    this.onlineWanted = options.online ?? true;
    this.customization = mergeCustomization(DEFAULT_PLAYER_CUSTOMIZATION, options.customization);
  }

  start(): void {
    if (this.renderer) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = false;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.applyQualityToRenderer();

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(UVA_BLUE);
    scene.fog = new THREE.Fog(UVA_BLUE, 80, 520);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(55, this.container.clientWidth / Math.max(1, this.container.clientHeight), 0.1, 900);
    camera.position.set(10, 5, 12);
    this.camera = camera;

    this.controller = createPlayerController({
      spawn: INITIAL_SPAWN,
      interactions: this.interactions,
      onEvent: (event) => {
        if (event.type === "interaction-available") this.emit({ type: "interaction-available", id: event.id, label: event.label });
        else if (event.type === "interaction-cleared") this.emit({ type: "interaction-cleared" });
        else if (event.type === "interact") this.handleInteract(event.id);
        else if (event.type === "landed") this.onLandedEffect(event.fallSpeed);
      },
    });
    this.avatar = createAvatar(this.customization);
    this.avatar.setProofHidden(this.engineOptions.proofHideLocalAvatar === true);
    // The sun shadow map is baked on demand; movers keep out of it and use blob shadows.
    this.avatar.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.castShadow = false;
    });
    scene.add(this.avatar.group);

    this.blobShadows = createBlobShadows(192);
    scene.add(this.blobShadows.object);
    this.rig = createCameraRig(camera, {
      collideWithWorld: true,
      shoulderOffset: 0.34,
      reducedMotion: this.settings.reducedMotion,
    });

    const npcGroup = new THREE.Group();
    npcGroup.name = "npcs";
    scene.add(npcGroup);
    this.npcGroup = npcGroup;

    const remotePlayers = createRemotePlayerManager();
    scene.add(remotePlayers.group);
    this.remotePlayers = remotePlayers;

    this.input = createKeyboardMouseInput(renderer.domElement, { pointerLockOnClick: true });
    if ((this.engineOptions.virtualJoystick ?? true) && window.matchMedia("(pointer: coarse)").matches) {
      this.joystick = createVirtualJoystick(this.container);
    }

    window.addEventListener("pagehide", this.handlePageHide);
    if (typeof document !== "undefined") {
      this.ambience.setHidden(document.visibilityState === "hidden");
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.clock.start();
    this.installPerfHooks();
    void this.loadWorld();
    this.loop();
  }

  snapshot(): GameSnapshot {
    const transform = this.controller?.transform ?? {
      x: 0,
      y: 0,
      z: 8,
      yaw: 0,
      pitch: 0,
      movementMode: "grounded" as const,
      animation: "idle" as const,
    };
    const view = this.gameplay?.questView();
    const snap: GameSnapshot = {
      mode: this.mode,
      movementMode: transform.movementMode,
      player: { ...transform },
      settings: { ...this.settings },
      progress: view
        ? {
            discoveredLandmarks: [...view.discoveredLandmarks],
            betaBridgePaintIndex: view.paintIndex,
          }
        : {
            discoveredLandmarks: [],
            betaBridgePaintIndex: 0,
          },
      onlineCount: this.netStatus === "online" ? (this.net?.snapshot().onlineCount ?? 0) : 0,
      networkStatus: this.netStatus,
    };
    const place = this.placeIndex?.resolve(transform.x, transform.z, this.placeResolution) ?? null;
    if (place !== null) {
      snap.nearbyPlace = place.name;
      snap.place = { ...place };
    }
    return snap;
  }

  updateSettings(patch: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...patch };
    if (patch.qualityPreference !== undefined) this.qualityGovernor.setPreference(patch.qualityPreference);
    if (patch.sound !== undefined) this.ambience.setSoundEnabled(this.settings.sound);
    this.applySettings();
  }

  teleport(x: number, z: number, yaw?: number, groundY?: number): void {
    if (groundY === undefined) this.controller?.teleport(x, z, yaw);
    else this.controller?.teleport(x, z, yaw, groundY);
  }

  private navigationLandmarkName(landmarkId: string): string | undefined {
    return this.systems?.world.landmarks.find((landmark) => landmark.id === landmarkId)?.name;
  }

  private emitNavigationTeleportOutcome(outcome: NavigationTeleportResult): void {
    this.navigationTeleportOutcomes.push(outcome);
    if (this.navigationTeleportOutcomes.length > 50) this.navigationTeleportOutcomes.shift();
    this.emit(outcome);
  }

  /** Command boundary used by the React shell. Commands are deliberately
   * small semantic intents; the shell never reaches into mutable internals. */
  dispatch(command: InterfaceCommand): void {
    switch (command.type) {
      case "enter-grounds":
        this.setMode("playing");
        break;
      case "pause":
        this.setMode("paused");
        this.input?.exitPointerLock();
        break;
      case "resume":
        this.setMode("playing");
        break;
      case "return-to-menu":
        this.setMode("menu");
        this.input?.exitPointerLock();
        break;
      case "retry-world":
        this.retryWorldLoad();
        break;
      case "teleport": {
        const landmarkName = this.navigationLandmarkName(command.landmarkId);
        const namedOutcome = landmarkName ? { landmarkName } : {};
        if (!this.systems || !this.controller) {
          this.emitNavigationTeleportOutcome({
            type: "navigation-teleport-result",
            status: "world-not-ready",
            landmarkId: command.landmarkId,
            ...namedOutcome,
          });
          break;
        }
        const destination = this.systems.teleport.destinationFor(command.landmarkId, this.controller.transform.yaw);
        if (!destination) {
          this.emitNavigationTeleportOutcome({
            type: "navigation-teleport-result",
            status: "no-safe-destination",
            landmarkId: command.landmarkId,
            ...namedOutcome,
          });
          break;
        }
        this.controller.teleport(destination.x, destination.z, destination.yaw, destination.groundY);
        this.setMode("playing");
        this.emitNavigationTeleportOutcome({
          type: "navigation-teleport-result",
          status: "arrived",
          landmarkId: command.landmarkId,
          ...namedOutcome,
          arrival: destination.arrivalOffset <= NAVIGATION_EXACT_ARRIVAL_OFFSET_METERS ? "exact" : "outdoor-approach",
          arrivalOffset: destination.arrivalOffset,
          x: destination.x,
          z: destination.z,
          groundY: destination.groundY,
        });
        break;
      }
      case "apply-settings":
        this.updateSettings(command.settings);
        break;
      case "apply-customization":
        this.setPlayerCustomization(command.customization);
        break;
      case "chat":
        this.submitChat(command.text);
        break;
      case "emote":
        this.playEmote(command.emote);
        break;
      case "interact":
        this.queuedInteract = true;
        break;
      case "touch-move":
        this.touchMoveX = command.x;
        this.touchMoveZ = command.z;
        break;
      case "touch-button":
        if (command.button === "jump") {
          if (command.pressed && !this.touchJumpHeld) this.touchJumpQueued = true;
          this.touchJumpHeld = command.pressed;
        } else if (command.button === "sprint") {
          this.touchSprintHeld = command.pressed;
        } else if (command.pressed) {
          this.queuedInteract = true;
        }
        break;
    }
  }

  private setMode(mode: AppMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.ambience.setPlaying(mode === "playing");
    this.emit({ type: "mode-changed", mode });
  }

  /** Enter or leave online mode. Connecting waits for the world to load;
   * leaving drops the socket and every remote avatar. */
  setOnline(enabled: boolean): void {
    this.onlineWanted = enabled;
    this.syncRealtime();
  }

  /** Socket status; "offline" until the world is ready and a socket opens. */
  networkStatus(): RealtimeConnectionStatus {
    return this.netStatus;
  }

  /** Merge a customization patch into the local identity, rebuild the avatar,
   * and re-hello the socket when online. Invalid patches are ignored. */
  setPlayerCustomization(patch: Partial<PlayerCustomization>): void {
    const merged = mergeCustomization(this.customization, patch);
    if (!validatePlayerCustomization(merged)) return;
    this.customization = merged;
    this.net?.setCustomization(merged);
    if (this.scene && this.avatar) {
      const next = createAvatar(merged);
      next.setFirstPerson(this.settings.firstPerson);
      next.setProofHidden(this.engineOptions.proofHideLocalAvatar === true);
      next.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.castShadow = false;
      });
      this.scene.add(next.group);
      this.avatar.dispose();
      this.avatar = next;
    }
  }

  /** Chat path: chat is only chat, locally and on the wire. */
  submitChat(text: string): void {
    this.net?.sendChat(text);
  }

  playEmote(id: string): void {
    if (!this.gameplay) return;
    const events = this.gameplay.playEmote(id);
    this.dispatchGameplay(events);
    for (const event of events) {
      if (event.type === "emote") this.net?.sendEmote(event.emote);
    }
  }

  /** Net seam: a Beta Bridge repaint that arrived over the wire. */
  applyRemotePaint(index: number): void {
    if (this.gameplay) this.dispatchGameplay(this.gameplay.applyRemotePaint(index));
  }

  /** Same path as the primary-action input binding, for touch buttons. */
  triggerPrimaryAction(): void {
    this.handlePrimaryAction();
  }

  /** Read-only quest state for HUD/debug; fresh copies, safe to retain. */
  questState(): QuestStateView | null {
    return this.gameplay?.questView() ?? null;
  }

  /** Copied NPC rows for debug/perf inspection; no live internals leak. */
  npcStates(): NpcState[] {
    const gameplay = this.gameplay;
    return gameplay ? gameplay.npcStates().map((npc) => ({ ...npc })) : [];
  }

  /** Wipe stored and live progress back to a fresh visit. */
  resetProgress(): void {
    const gameplay = this.gameplay;
    if (!gameplay) return;
    const view = gameplay.reset();
    this.applyBridgePaint(view.paintIndex);
    this.offerTimer = OFFER_REFRESH_SECONDS;
    this.emit({ type: "quest-updated" });
    this.dispatchGameplay([{ type: "toast", text: "Progress reset.", tone: "info" }]);
  }

  /** Force a save write, for tests and explicit UI checkpoints. */
  flushProgress(): void {
    this.gameplay?.flush();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameHandle);
    window.removeEventListener("pagehide", this.handlePageHide);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.ambience.dispose();
    this.resizeObserver?.disconnect();
    this.input?.dispose();
    this.joystick?.dispose();
    this.controller?.dispose();
    this.avatar?.dispose();
    this.rig?.dispose();
    this.gameplay?.dispose();
    this.gameplay = null;
    this.closeRealtime();
    this.remotePlayers?.dispose();
    this.remotePlayers = null;
    for (const object of this.npcObjects.values()) disposeNpcObject(object);
    for (const object of this.discObjects.values()) disposeNpcObject(object);
    this.npcObjects.clear();
    this.discObjects.clear();
    this.npcGroundSamples.clear();
    this.blobShadows?.dispose();
    this.blobShadows = null;
    this.npcGroup?.removeFromParent();
    this.npcGroup = null;
    this.bridgeObject = null;
    this.interactions.clear();
    this.offerSignature = "";
    this.worldRuntime?.dispose();
    this.worldRuntime = null;
    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
    }
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.systems = null;
    this.placeIndex = null;
  }

  private installPerfHooks(): void {
    const target = window as typeof window & {
      __UVA_PERF__?: {
        teleport: (x: number, z: number, yaw?: number, groundY?: number) => boolean;
        setViewpoint: (viewpoint: { position: { x: number; z: number }; yaw?: number }) => boolean;
        getWorldInfo: () => { parseMs: number; loadMs: number; bytes: number; buildings: number; landmarks: number };
        getWorldLoading: () => WorldLoadingState;
        getRendererInfo: () => { calls: number; triangles: number; geometries: number; textures: number; programs: number };
        getGeometryOwnerProofStatus: () => Record<string, unknown>;
        getPaverProofStatus: () => Record<string, unknown> | null;
        getFacadeBrickProofStatus: () => Record<string, unknown>;
        getLeafsetPhotoProofStatus: () => Record<string, unknown>;
        getCentralPaverProofStatus: () => Record<string, unknown>;
        getQualityStatus: () => Readonly<QualityStatus>;
        getPlayer: () => { x: number; y: number; z: number; yaw: number } | null;
        getNavigationStatus: () => { ready: boolean };
        getNavigationTeleportOutcomes: () => NavigationTeleportResult[];
        getProofCaptureState: () => {
          proofHideLocalAvatar: boolean;
          localAvatarGroupVisible: boolean | null;
          proofHideNpcs: boolean;
          npcGroupVisible: boolean | null;
        };
        getNpcProofState: () => {
          capturedAtMs: number;
          player: { x: number; y: number; z: number; yaw: number } | null;
          camera: {
            position: { x: number; y: number; z: number };
            quaternion: { x: number; y: number; z: number; w: number };
            fov: number;
            aspect: number;
            near: number;
            far: number;
            viewportWidth: number;
            viewportHeight: number;
            projectionMatrix: number[];
            matrixWorldInverse: number[];
            matrixWorldInverseConsistent: boolean;
            matrixWorldInverseMaxAbsError: number;
            matrixWorldTransformConsistent: boolean;
            matrixWorldTransformMaxAbsError: number;
          } | null;
          npcs: Array<{
            id: string;
            kind: NpcState["kind"];
            activity: NpcState["activity"];
            x: number;
            z: number;
            visualOriginY: number | null;
            torsoY: number | null;
            heading: number;
            speed: number;
            phase: number;
            ownerType: "path" | "plaza" | "unowned";
            ownerId: string | null;
            distanceM: number;
            signedAngleDeg: number;
            lod: "detail" | "silhouette" | "hidden" | "unspawned";
            projected: NpcProofProjection;
          }>;
        };
        getPerfAttribution: () => ReturnType<typeof perfAttribution.snapshot>;
        drainPerfAttributionSamples: () => ReturnType<typeof perfAttribution.drainSamples>;
        configurePerfAttribution: (config: Parameters<typeof perfAttribution.configure>[0]) => void;
        setPerfAttributionEnabled: (enabled: boolean) => void;
        resetPerfAttribution: () => void;
      };
    };
    target.__UVA_PERF__ = {
      teleport: (x, z, yaw, groundY) => {
        this.teleport(x, z, yaw, groundY);
        return true;
      },
      setViewpoint: (viewpoint) => {
        this.teleport(viewpoint.position.x, viewpoint.position.z, viewpoint.yaw ?? 0);
        return true;
      },
      getWorldInfo: () => ({ ...this.worldInfo }),
      getWorldLoading: () => ({ ...getWorldLoadingState() }),
      getRendererInfo: () => ({
        calls: this.renderer?.info.render.calls ?? 0,
        triangles: this.renderer?.info.render.triangles ?? 0,
        geometries: this.renderer?.info.memory.geometries ?? 0,
        textures: this.renderer?.info.memory.textures ?? 0,
        programs: this.renderer?.info.programs?.length ?? 0,
      }),
      // Diagnostic-only scene/resource census used to distinguish a real
      // geometry ownership leak from asynchronous renderer-memory residency in
      // proof captures. It does not alter runtime behavior or expose controls.
      getGeometryOwnerProofStatus: () => {
        const meshCountByOwner: Record<string, number> = {};
        const terrainGeometryIdsByName: Record<string, number> = {};
        const uniqueGeometryIds = new Set<number>();
        let meshCount = 0;
        let visibleMeshCount = 0;
        this.scene?.traverse((object) => {
          const mesh = object as THREE.Mesh;
          if (!mesh.isMesh) return;
          meshCount += 1;
          if (mesh.visible) visibleMeshCount += 1;
          const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
          if (geometry) uniqueGeometryIds.add(geometry.id);
          const name = mesh.name || "(unnamed)";
          const owner = name.startsWith("terrain-inner-heightfield-") ? "terrain-inner-heightfield"
            : name.startsWith("terrain-heightfield-") ? "terrain-outer-heightfield"
              : name.includes("terrain") ? "terrain-other"
                : name.includes("npc") ? "npc"
                  : name.includes("avatar") ? "avatar"
                    : name.includes("lawn-colonnade-herringbone") ? "colonnade-herringbone"
                      : name ? "named-static-or-merged" : "unnamed-static-or-merged";
          meshCountByOwner[owner] = (meshCountByOwner[owner] ?? 0) + 1;
          if ((owner === "terrain-inner-heightfield" || owner === "terrain-outer-heightfield") && geometry) {
            terrainGeometryIdsByName[name] = geometry.id;
          }
        });
        return {
          meshCount,
          visibleMeshCount,
          sceneUniqueGeometryCount: uniqueGeometryIds.size,
          rendererMemoryGeometryCount: this.renderer?.info.memory.geometries ?? 0,
          meshCountByOwner,
          terrainGeometryIdsByName,
        };
      },
      getPaverProofStatus: () => {
        const mesh = this.scene?.getObjectByName("lawn-colonnade-herringbone-floors") as THREE.Mesh | undefined;
        const material = mesh?.material as THREE.MeshStandardMaterial | undefined;
        if (!mesh || !material) return null;
        const textureStatus = (texture: THREE.Texture | undefined) => {
          const image = texture?.image as { width?: number; height?: number; complete?: boolean } | undefined;
          return texture ? {
            name: texture.name,
            width: image?.width ?? 0,
            height: image?.height ?? 0,
            complete: image?.complete ?? true,
            colorSpace: texture.colorSpace,
            generateMipmaps: texture.generateMipmaps,
            minFilter: texture.minFilter,
            anisotropy: texture.anisotropy,
          } : null;
        };
        return {
          meshName: mesh.name,
          materialType: material.type,
          metalness: material.metalness,
          scaleVersion: material.userData.uvaColonnadePaverScale ?? null,
          textureState: colonnadePaverTextureStatus(),
          packedAtlas: textureStatus(material.userData.uvaPaverPackedAtlas as THREE.Texture | undefined),
          contactTable: textureStatus(material.userData.uvaPaverContactTable as THREE.Texture | undefined),
          contactProof: material.userData.uvaPaverContactProof ?? null,
        };
      },
      getFacadeBrickProofStatus: () => {
        const texture = facadeBrickPackedAtlasTexture();
        const image = texture.image as { width?: number; height?: number; complete?: boolean } | undefined;
        return {
          ...facadeBrickTextureDiagnostics(),
          texture: {
            name: texture.name,
            width: image?.width ?? 0,
            height: image?.height ?? 0,
            complete: image?.complete ?? true,
            colorSpace: texture.colorSpace,
            generateMipmaps: texture.generateMipmaps,
            minFilter: texture.minFilter,
            anisotropy: texture.anisotropy,
          },
        };
      },
      getLeafsetPhotoProofStatus: () => {
        const texture = leafset027ClusterAtlasTexture();
        const image = texture.image as { width?: number; height?: number; complete?: boolean } | undefined;
        let sceneLightCount = 0;
        this.scene?.traverse((object) => {
          if ((object as THREE.Light).isLight) sceneLightCount += 1;
        });
        return {
          ...leafset027TextureDiagnostics(),
          sceneLightCount,
          texture: {
            name: texture.name,
            width: image?.width ?? 0,
            height: image?.height ?? 0,
            complete: image?.complete ?? true,
            colorSpace: texture.colorSpace,
            generateMipmaps: texture.generateMipmaps,
            minFilter: texture.minFilter,
            anisotropy: texture.anisotropy,
          },
        };
      },
      getCentralPaverProofStatus: () => {
        const texture = centralPaverPackedAtlasTexture();
        const image = texture.image as { width?: number; height?: number; complete?: boolean } | undefined;
        return {
          ...centralPaverTextureDiagnostics(),
          texture: {
            name: texture.name,
            width: image?.width ?? 0,
            height: image?.height ?? 0,
            complete: image?.complete ?? true,
            colorSpace: texture.colorSpace,
            generateMipmaps: texture.generateMipmaps,
            minFilter: texture.minFilter,
            magFilter: texture.magFilter,
            wrapS: texture.wrapS,
            wrapT: texture.wrapT,
            anisotropy: texture.anisotropy,
          },
        };
      },
      getQualityStatus: () => ({ ...this.qualityGovernor.status }),
      getPlayer: () => {
        if (!this.controller) return null;
        const { x, y, z, yaw } = this.controller.transform;
        return { x, y, z, yaw };
      },
      getNavigationStatus: () => ({ ready: Boolean(this.systems && this.controller) }),
      getNavigationTeleportOutcomes: () => this.navigationTeleportOutcomes.map((outcome) => ({ ...outcome })),
      getProofCaptureState: () => ({
        proofHideLocalAvatar: this.engineOptions.proofHideLocalAvatar === true,
        localAvatarGroupVisible: this.avatar?.group.visible ?? null,
        proofHideNpcs: this.engineOptions.proofHideNpcs === true,
        npcGroupVisible: this.npcGroup?.visible ?? null,
      }),
      // Diagnostic-only copied census for browser-correlated NPC proof. Every
      // row is scalar data copied at invocation time; no mutable NPC, object,
      // camera, or renderer internals are exposed, and normal play performs no
      // projection/census work unless proof tooling explicitly calls this hook.
      getNpcProofState: () => {
        const player = (() => {
          if (!this.controller) return null;
          const { x, y, z, yaw } = this.controller.transform;
          return { x, y, z, yaw };
        })();
        const camera = this.camera;
        const inverseConsistency = (() => {
          if (!camera) return { consistent: false, maxAbsError: Number.NaN, inverseConsistent: false, inverseMaxAbsError: Number.NaN, transformConsistent: false, transformMaxAbsError: Number.NaN };
          // Do not mutate camera state in a read-only diagnostic. The capture
          // must correlate with the matrix used for presented pixels; verify
          // that renderer-maintained matrixWorldInverse really is the inverse
          // of matrixWorld instead of silently refreshing it mid-frame.
          const expected = camera.matrixWorld.clone().invert();
          const expectedWorld = new THREE.Matrix4().compose(camera.position, camera.quaternion, camera.scale);
          let maxAbsError = 0;
          let transformMaxAbsError = 0;
          for (let index = 0; index < 16; index += 1) {
            maxAbsError = Math.max(maxAbsError, Math.abs(expected.elements[index]! - camera.matrixWorldInverse.elements[index]!));
            transformMaxAbsError = Math.max(transformMaxAbsError, Math.abs(expectedWorld.elements[index]! - camera.matrixWorld.elements[index]!));
          }
          return {
            consistent: maxAbsError <= 1e-7 && transformMaxAbsError <= 1e-6,
            maxAbsError: Math.max(maxAbsError, transformMaxAbsError),
            inverseConsistent: maxAbsError <= 1e-7,
            inverseMaxAbsError: maxAbsError,
            transformConsistent: transformMaxAbsError <= 1e-6,
            transformMaxAbsError,
          };
        })();
        const canvas = this.renderer?.domElement;
        const viewportWidth = canvas?.clientWidth || canvas?.width || 0;
        const viewportHeight = canvas?.clientHeight || canvas?.height || 0;
        const cameraCopy = camera ? {
          position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
          quaternion: { x: camera.quaternion.x, y: camera.quaternion.y, z: camera.quaternion.z, w: camera.quaternion.w },
          fov: camera.fov,
          aspect: camera.aspect,
          near: camera.near,
          far: camera.far,
          viewportWidth,
          viewportHeight,
          projectionMatrix: [...camera.projectionMatrix.elements],
          matrixWorldInverse: [...camera.matrixWorldInverse.elements],
          matrixWorldInverseConsistent: inverseConsistency.inverseConsistent,
          matrixWorldInverseMaxAbsError: inverseConsistency.inverseMaxAbsError,
          matrixWorldTransformConsistent: inverseConsistency.transformConsistent,
          matrixWorldTransformMaxAbsError: inverseConsistency.transformMaxAbsError,
        } : null;
        const npcs = this.npcStates().map((state) => {
          const ownerState = state as NpcState & { pathId?: string; plazaId?: string };
          const dx = player ? state.x - player.x : 0;
          const dz = player ? state.z - player.z : 0;
          const distanceM = player ? Math.hypot(dx, dz) : Number.NaN;
          const forwardX = player ? -Math.sin(player.yaw) : 0;
          const forwardZ = player ? -Math.cos(player.yaw) : 0;
          const signedAngleDeg = player
            ? Math.atan2(forwardX * dz - forwardZ * dx, forwardX * dx + forwardZ * dz) * 180 / Math.PI
            : Number.NaN;
          const object = this.npcObjects.get(state.id);
          const detail = object?.getObjectByName("npc-detail");
          const silhouette = object?.getObjectByName("npc-silhouette");
          const lod = !object ? "unspawned" as const
            : object.visible === false ? "hidden" as const
              : detail?.visible === true ? "detail" as const
                : silhouette?.visible === true ? "silhouette" as const
                  : "hidden" as const;
          // Project the torso/head area rather than the feet. The object origin
          // is measured ground; +0.9m is the humanoid mass center and is purely
          // a proof projection convention, not a runtime transform.
          const torsoY = object ? object.position.y + 0.9 : null;
          const projected = camera && object && torsoY !== null
            ? projectNpcProofPoint(camera, state.x, torsoY, state.z, viewportWidth, viewportHeight)
            : {
              valid: false,
              viewZ: Number.NaN,
              ndcX: null,
              ndcY: null,
              ndcZ: null,
              screenX: null,
              screenY: null,
              frameLabel: "invalid" as const,
            };
          return {
            id: state.id,
            kind: state.kind,
            activity: state.activity,
            x: state.x,
            z: state.z,
            visualOriginY: object?.position.y ?? null,
            torsoY,
            heading: state.heading,
            speed: state.speed,
            phase: state.phase,
            ownerType: ownerState.pathId !== undefined ? "path" as const : ownerState.plazaId !== undefined ? "plaza" as const : "unowned" as const,
            ownerId: ownerState.pathId ?? ownerState.plazaId ?? null,
            distanceM,
            signedAngleDeg,
            lod,
            projected,
          };
        });
        return { capturedAtMs: performance.now(), player, camera: cameraCopy, npcs };
      },
      getPerfAttribution: () => perfAttribution.snapshot(),
      drainPerfAttributionSamples: () => perfAttribution.drainSamples(),
      configurePerfAttribution: (config) => perfAttribution.configure(config),
      setPerfAttributionEnabled: (enabled) => perfAttribution.setEnabled(enabled),
      resetPerfAttribution: () => perfAttribution.reset(),
    };
  }

  private waitForPresentedFrames(frames: number, capMs: number): Promise<void> {
    if (this.frameCount >= frames) return new Promise((resolve) => setTimeout(resolve, 0));
    return new Promise((resolve) => {
      const started = performance.now();
      const timer = setTimeout(resolve, capMs);
      const tick = () => {
        if (this.disposed || this.frameCount >= frames || performance.now() - started >= capMs) {
          clearTimeout(timer);
          // Resolve through a fresh task so the build can never preempt rAF
          // callbacks still queued in the current frame batch.
          setTimeout(resolve, 0);
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  private retryWorldLoad(): void {
    if (!this.worldLoadFailed || this.worldLoadInFlight || this.systems || this.disposed) return;
    void this.loadWorld();
  }

  private async loadWorld(): Promise<void> {
    const scene = this.scene;
    if (!scene || this.worldLoadInFlight || this.systems) return;
    this.worldLoadInFlight = true;
    this.worldLoadFailed = false;
    try {
      await preloadColonnadePaverTextures();
      const runtime = createWorldRuntime();
      this.worldRuntime = runtime;
      const mounted = await runtime.mount({
        scene,
        environment: () => ({
          quality: this.qualityGovernor.activeLevel,
          season: this.settings.season,
          timeOfDay: this.timeOfDayHours(),
        }),
        waitForPresentedFrames: (frames, capMs) => this.waitForPresentedFrames(frames, capMs),
        onDataLoaded: (info) => {
          this.worldInfo = { ...info };
        },
      });
      if (!mounted || this.disposed || !this.scene) return;
      const { world, render, collision } = mounted;
      this.systems = { world, render, collision, teleport: createTeleportPlanner(world, collision) };
      this.ambience.setWorld(world);
      this.applySettings();
      this.placeIndex = createPlaceIndex(world);
      this.controller?.teleport(INITIAL_SPAWN.x, INITIAL_SPAWN.z, INITIAL_SPAWN.yaw);

      const gameplay = createGameplayRuntime(world);
      const { view } = gameplay.load();
      this.gameplay = gameplay;
      this.bridgeObject = render.group.getObjectByName("landmark-beta-bridge") ?? null;
      this.applyBridgePaint(view.paintIndex);
      this.emit({ type: "quest-updated" });
      this.syncRealtime();
      reportWorldRuntimeReady();
    } catch (error) {
      this.worldLoadFailed = true;
      const loading = getWorldLoadingState();
      const dataError = loading.phase === "error" && loading.errorSource === "data";
      if (!dataError) {
        reportWorldRuntimeError(error);
        console.error("Unable to load UVA world", error);
      }
    } finally {
      this.worldLoadInFlight = false;
    }
  }

  private applySettings(): void {
    // The NPC dress cache is module-level and may exist before asynchronous
    // world systems finish mounting, so the season bridge must not be gated on
    // runtime construction.
    setNpcDressSeason(this.settings.season);
    if (!this.systems) return;
    this.systems.render.setSeason(this.settings.season);
    this.systems.render.setTimeOfDay(this.timeOfDayHours());
    this.rig?.setFirstPerson(this.settings.firstPerson);
    this.rig?.setReducedMotion(this.settings.reducedMotion);
    this.avatar?.setFirstPerson(this.settings.firstPerson);
    if (this.renderer) this.applyQualityToRenderer();
  }

  private applyQualityToRenderer(): void {
    if (!this.renderer) return;
    const status = this.qualityGovernor.status;
    const profile = QUALITY_PROFILES[status.activeLevel];
    const lighting = rendererLightingSettings(status.activeLevel);
    const ratio = Math.min(window.devicePixelRatio, profile.pixelRatioCap) * status.resolutionScale;
    this.renderer.setPixelRatio(Math.max(0.55, ratio));
    this.renderer.toneMapping = lighting.toneMapping === "neutral" ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = lighting.toneMappingExposure;
    this.renderer.shadowMap.enabled = lighting.shadowsEnabled;
    this.renderer.shadowMap.needsUpdate = lighting.shadowsEnabled;

    const pipelineKey = `${lighting.toneMapping}:${lighting.toneMappingExposure}:${lighting.shadowsEnabled}`;
    if (pipelineKey !== this.lightingPipelineKey) {
      this.lightingPipelineKey = pipelineKey;
      if (this.scene) {
        const materials = new Set<THREE.Material>();
        this.scene.traverse((object) => {
          const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          if (!material) return;
          for (const item of Array.isArray(material) ? material : [material]) materials.add(item);
        });
        for (const material of materials) material.needsUpdate = true;
      }
    }
  }

  private timeOfDayHours(): number {
    const timeOfDay = this.settings.timeOfDay;
    if (timeOfDay === "live") return new Date().getHours() + new Date().getMinutes() / 60;
    return semanticSolarHour(timeOfDay, this.settings.season);
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private dispatchGameplay(events: GameplayEvent[]): void {
    if (events.length === 0) return;
    for (const event of events) {
      switch (event.type) {
        case "emote":
          this.controller?.playEmote("wave");
          break;
        case "paint-applied":
          this.applyBridgePaint(event.index);
          if (!event.remote) this.net?.sendBetaPaint(event.index);
          break;
      }
      if (event.type === "landmark-discovered") {
        this.emit({ type: "landmark-discovered", landmarkId: event.landmarkId, name: event.name });
      } else {
        this.emit({ type: "gameplay", event });
      }
    }
    this.emit({ type: "quest-updated" });
  }

  private handleInteract(id: string): void {
    const gameplay = this.gameplay;
    if (!gameplay || !this.controller) return;
    const ctx = this.gameplayCtx;
    ctx.playerX = this.controller.transform.x;
    ctx.playerZ = this.controller.transform.z;
    this.dispatchGameplay(gameplay.interact(id, ctx));
    this.offerTimer = OFFER_REFRESH_SECONDS;
  }

  private onLandedEffect(fallSpeed: number): void {
    const strength = Math.min(1, Math.max(0, (fallSpeed - 8) / 18));
    if (strength <= 0) return;
    this.rig?.impulse(this.settings.reducedMotion ? strength * 0.25 : strength);
  }

  private handlePrimaryAction(): void {
    // Primary action currently has no combat or traversal binding. Keeping the
    // method as a harmless seam preserves the touch-input command contract.
  }

  /** Connects only while online mode is wanted, the world is loaded, and the
   * build or explicit test socket exposes a realtime endpoint. Plain Vite
   * previews cannot upgrade `/api/realtime`, so they remain strictly offline. */
  private syncRealtime(): void {
    const endpointAvailable =
      this.engineOptions.realtimeUrl !== undefined ||
      this.engineOptions.createSocket !== undefined ||
      import.meta.env.VITE_UVA_REALTIME === "1";
    if (this.onlineWanted && endpointAvailable && this.systems !== null && !this.disposed) {
      if (!this.net) this.openRealtime();
    } else if (this.net) {
      this.closeRealtime();
    }
  }

  private openRealtime(): void {
    if (this.net || this.disposed) return;
    const url = this.engineOptions.realtimeUrl ?? realtimeWebSocketUrl(window.location);
    const clientOptions: RealtimeClientOptions = {
      url,
      customization: { ...this.customization },
      autoConnect: false,
    };
    if (this.engineOptions.createSocket) clientOptions.createSocket = this.engineOptions.createSocket;
    const client = createRealtimeClient(clientOptions);
    this.net = client;
    const detach: Array<() => void> = [];
    if (this.remotePlayers) detach.push(this.remotePlayers.attach(client));
    detach.push(
      client.on("status", (status) => {
        this.netStatus = status;
        if (status === "offline") this.remotePlayers?.clear();
        this.emit({ type: "network-status", status });
      }),
      client.on("chat", (message) => {
        // Own messages already ran through submitChat locally.
        if (message.id === client.snapshot().id) return;
        this.emit({ type: "chat", id: message.id, displayName: message.displayName, text: message.text });
      }),
      client.on("beta-paint", (message) => {
        if (message.id === client.snapshot().id) return;
        if (this.gameplay) this.dispatchGameplay(this.gameplay.applyRemotePaint(message.paintIndex));
      }),
      client.on("error", (message) => {
        this.dispatchGameplay([{ type: "toast", text: message.message, tone: "warn" }]);
      }),
    );
    this.netDetach = () => {
      for (const off of detach) off();
    };
    client.connect();
  }

  private closeRealtime(): void {
    this.netDetach?.();
    this.netDetach = null;
    this.net?.disconnect();
    this.net = null;
    this.remotePlayers?.clear();
    if (this.netStatus !== "offline") {
      this.netStatus = "offline";
      this.emit({ type: "network-status", status: "offline" });
    }
  }

  private syncInteractionOffers(): void {
    const gameplay = this.gameplay;
    if (!gameplay || !this.controller) return;
    const px = this.controller.transform.x;
    const pz = this.controller.transform.z;
    const offers = gameplay.offers(px, pz, this.gameClock);
    const signature = offers.map((offer) => offer.id).join("|");
    if (signature === this.offerSignature) return;
    this.offerSignature = signature;
    this.interactions.clear();
    for (const offer of offers) {
      this.interactions.add({ id: offer.id, label: offer.label, x: offer.x, z: offer.z, radius: offer.radius });
    }
  }

  private syncNpcObjects(elapsed: number): void {
    const gameplay = this.gameplay;
    const group = this.npcGroup;
    if (!gameplay || !group) return;
    if (this.engineOptions.proofHideNpcs === true) {
      group.visible = false;
      for (const object of this.npcObjects.values()) disposeNpcObject(object);
      for (const object of this.discObjects.values()) disposeNpcObject(object);
      this.npcObjects.clear();
      this.discObjects.clear();
      this.npcGroundSamples.clear();
      this.liveIds.clear();
      return;
    }
    group.visible = true;
    const live = this.liveIds;
    live.clear();
    const cameraX = this.camera?.position.x ?? this.npcCtx.playerX;
    const cameraZ = this.camera?.position.z ?? this.npcCtx.playerZ;
    const collision = this.systems?.collision ?? this.fallbackCollision;
    for (const npc of gameplay.npcStates()) {
      live.add(npc.id);
      let object = this.npcObjects.get(npc.id);
      if (!object) {
        object = createNpcObject(npc);
        object.traverse((child) => {
          if (child instanceof THREE.Mesh) child.castShadow = false;
        });
        this.npcObjects.set(npc.id, object);
        group.add(object);
      }
      const cameraDistance = Math.hypot(npc.x - cameraX, npc.z - cameraZ);
      const lod = npcVisualLod(npc.kind, cameraDistance);
      // Beyond the humanoid hide distance the height is not observable and the
      // object pose is skipped in the NPC visual sync. Reuse the last coherent
      // height rather than paying a collision raycast for every hidden walker.
      let groundY = object.position.y;
      if (lod !== "hidden") {
        if (npc.kind === "shuttle") {
          groundY = sampleVehicleGround(collision, npc.x, npc.z);
        } else {
          // Ground ownership is static during a frame-to-frame walk cycle, while
          // the collision query is the dominant NPC sync cost. Reuse a nearby
          // sample and refresh after a short horizontal stride (or after hidden
          // LOD has made a sample stale). Detail pedestrians refresh often enough
          // for walking-scale slopes; distant silhouettes use a coarser stride
          // because a centimeter-scale terrain lag is not visually resolvable.
          const cached = this.npcGroundSamples.get(npc.id);
          const moveGate = lod === "detail" ? 0.25 : 0.6;
          const ageGate = lod === "detail" ? 0.8 : 1.6;
          const moved = cached ? Math.hypot(npc.x - cached.x, npc.z - cached.z) : Infinity;
          if (!cached || moved >= moveGate || elapsed - cached.elapsed >= ageGate) {
            groundY = sampleNpcGround(collision, npc.x, npc.z);
            this.npcGroundSamples.set(npc.id, { x: npc.x, z: npc.z, y: groundY, elapsed });
          } else {
            groundY = cached.y;
          }
        }
      }
      syncNpcObject(object, npc, elapsed, groundY, cameraDistance);
      if (lod !== "hidden") {
        if (npc.kind === "shuttle") this.blobShadows?.add(npc.x, npc.z, 2.1, groundY);
        else this.blobShadows?.add(npc.x, npc.z, 0.55, groundY, npc.heading, "humanoid");
      }
    }
    for (const [id, object] of this.npcObjects) {
      if (!live.has(id)) {
        disposeNpcObject(object);
        this.npcObjects.delete(id);
        this.npcGroundSamples.delete(id);
      }
    }
    live.clear();
    for (const disc of gameplay.discStates()) {
      live.add(disc.id);
      let object = this.discObjects.get(disc.id);
      if (!object) {
        object = createDiscObject();
        object.castShadow = false;
        this.discObjects.set(disc.id, object);
        group.add(object);
      }
      const groundY = sampleNpcGround(collision, disc.x, disc.z);
      object.position.set(disc.x, groundY + disc.y, disc.z);
      object.rotation.y = elapsed * 3;
      this.blobShadows?.add(disc.x, disc.z, 0.35, groundY);
    }
    for (const [id, object] of this.discObjects) {
      if (!live.has(id)) {
        disposeNpcObject(object);
        this.discObjects.delete(id);
      }
    }
  }

  private applyBridgePaint(index: number): void {
    const bridge = this.bridgeObject;
    if (!bridge) return;
    const count = BETA_BRIDGE_PAINTS.length;
    const paint = BETA_BRIDGE_PAINTS[((index % count) + count) % count];
    if (!paint) return;
    const base = new THREE.Color(paint.baseColor);
    const accent = new THREE.Color(paint.accentColor);
    for (const child of bridge.children) {
      // Paintable bridge faces are explicit landmark roles; deck, abutments,
      // and structural concrete must not be touched.
      if (!(child instanceof THREE.Mesh)) continue;
      const role = child.userData.betaBridgePaintRole;
      if (role !== "base" && role !== "accent") continue;
      if (child.material instanceof THREE.MeshLambertMaterial) {
        child.material.color.copy(role === "base" ? base : accent);
      }
    }
  }

  private mergeTouchInput(): void {
    let moveX = this.inputFrame.moveX + this.touchMoveX;
    let moveZ = this.inputFrame.moveZ + this.touchMoveZ;
    const magnitude = Math.hypot(moveX, moveZ);
    if (magnitude > 1) {
      moveX /= magnitude;
      moveZ /= magnitude;
    }
    this.inputFrame.moveX = moveX;
    this.inputFrame.moveZ = moveZ;
    this.inputFrame.sprint = this.inputFrame.sprint || this.touchSprintHeld;
    this.inputFrame.jumpHeld = this.inputFrame.jumpHeld || this.touchJumpHeld;
    if (this.touchJumpQueued) {
      this.inputFrame.jumpPressed = true;
      this.touchJumpQueued = false;
    }
    if (this.queuedInteract) {
      this.inputFrame.interactPressed = true;
      this.queuedInteract = false;
    }
  }

  private loop = (rafTimestampMs?: number): void => {
    if (this.disposed || !this.renderer || !this.scene || !this.camera) return;
    perfAttribution.beginFrame(typeof rafTimestampMs === "number" ? rafTimestampMs : performance.now());
    const perfOn = perfAttribution.enabled;
    try {
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    const simulationDt = this.mode === "paused" ? 0 : dt;
    const elapsed = this.clock.elapsedTime;
    const collision = this.systems?.collision ?? this.fallbackCollision;

    if (this.input && this.controller) {
      let joystickInput: { x: number; y: number; active: boolean } | null = null;
      if (this.joystick) {
        this.joystickFrame.x = this.joystick.vector.x;
        this.joystickFrame.y = this.joystick.vector.y;
        this.joystickFrame.active = this.joystick.active;
        joystickInput = this.joystickFrame;
      }
      if (perfOn) perfAttribution.beginPhase("input-read");
      this.input.readFrame(this.inputFrame, joystickInput);
      this.mergeTouchInput();
      if (this.mode !== "playing") {
        this.inputFrame.moveX = 0;
        this.inputFrame.moveZ = 0;
        this.inputFrame.sprint = false;
        this.inputFrame.jumpPressed = false;
        this.inputFrame.jumpHeld = false;
        this.inputFrame.interactPressed = false;
        this.inputFrame.primaryActionPressed = false;
      }
      if (perfOn) perfAttribution.endPhase("input-read");
      if (perfOn) perfAttribution.beginPhase("player-update");
      this.controller.update(simulationDt, this.inputFrame, collision);
      if (perfOn) perfAttribution.endPhase("player-update");
      // Throttled inside the client; gated on status so degraded sockets cost nothing per frame.
      if (this.netStatus === "online") this.net?.sendTransform(this.controller.transform);
    }
    this.blobShadows?.begin();
    if (this.gameplay && this.controller) {
      const gameplay = this.gameplay;
      const transform = this.controller.transform;
      const clock = this.gameClock;
      clock.hourOfDay = this.timeOfDayHours();
      clock.season = this.settings.season;
      const ctx = this.gameplayCtx;
      ctx.playerX = transform.x;
      ctx.playerZ = transform.z;
      if (perfOn) perfAttribution.beginPhase("gameplay-update");
      this.dispatchGameplay(gameplay.update(simulationDt, ctx));

      const npcCtx = this.npcCtx;
      npcCtx.playerX = transform.x;
      npcCtx.playerZ = transform.z;
      this.dispatchGameplay(gameplay.updateNpcs(simulationDt, npcCtx));
      if (perfOn) perfAttribution.endPhase("gameplay-update");
      if (perfOn) perfAttribution.beginPhase("npc-sync");
      this.syncNpcObjects(elapsed);
      if (perfOn) perfAttribution.endPhase("npc-sync");

      this.offerTimer += simulationDt;
      if (this.offerTimer >= OFFER_REFRESH_SECONDS) {
        this.offerTimer = 0;
        this.syncInteractionOffers();
      }
    }
    if (perfOn) perfAttribution.beginPhase("avatar-remote-update");
    if (this.avatar && this.controller) {
      this.avatar.update(simulationDt, this.controller.transform, this.controller.state.facingYaw, this.controller.state);
      const playerGround = collision.raycastDown(this.controller.transform.x, this.controller.transform.z, this.controller.transform.y + 0.5) ?? 0;
      if (this.engineOptions.proofHideLocalAvatar !== true) {
        this.blobShadows?.add(this.controller.transform.x, this.controller.transform.z, 0.6, playerGround, this.controller.state.facingYaw, "humanoid");
      }
    }
    this.remotePlayers?.update(dt);
    this.remotePlayers?.forEachTransform((t) => {
      const remoteGround = collision.raycastDown(t.x, t.z, t.y + 0.5) ?? 0;
      this.blobShadows?.add(t.x, t.z, 0.6, remoteGround, t.yaw, "humanoid");
    });
    if (perfOn) perfAttribution.endPhase("avatar-remote-update");
    if (this.rig && this.controller) {
      if (perfOn) perfAttribution.beginPhase("camera-update");
      this.rig.update(dt, this.controller.transform, collision, this.controller.state);
      if (perfOn) perfAttribution.endPhase("camera-update");
    }
    if (this.controller) {
      if (perfOn) perfAttribution.beginPhase("ambience-update");
      this.ambience.update(dt, {
        hourOfDay: this.timeOfDayHours(),
        season: this.settings.season,
        x: this.controller.transform.x,
        z: this.controller.transform.z,
        playerSpeed: this.controller.state.speed,
      });
      if (perfOn) perfAttribution.endPhase("ambience-update");
    }
    if (this.mode === "playing" && this.systems && rawDt > 0) {
      if (perfOn) perfAttribution.beginPhase("quality-update");
      const qualityChanged = this.qualityGovernor.update(rawDt * 1000, rawDt * 1000);
      if (perfOn) perfAttribution.endPhase("quality-update");
      if (qualityChanged) this.applyQualityToRenderer();
    }
    if (this.systems) {
      if (perfOn) perfAttribution.beginPhase("world-render-update");
      this.systems.render.update(elapsed, this.qualityGovernor.activeLevel, this.settings.season, {
        cameraX: this.camera.position.x,
        cameraZ: this.camera.position.z,
        resolutionScale: this.qualityGovernor.status.resolutionScale,
        // Canvas height is the actual drawing-buffer height after pixel-ratio/
        // adaptive-resolution changes, so LOTL screen-support compensation
        // tracks quality and resize without allocating a Vector2 per frame.
        cameraFocalPixels: this.renderer.domElement.height / (2 * Math.tan(this.camera.fov * Math.PI / 360)),
      });
      if (perfOn) perfAttribution.endPhase("world-render-update");
      if (this.systems.render.consumeShadowRefresh()) {
        if (perfOn) {
          perfAttribution.count("shadowMapRefreshApplied");
          perfAttribution.markShadowRenderIncluded();
        }
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    if (perfOn) perfAttribution.beginPhase("blob-shadow-commit");
    this.blobShadows?.commit();
    if (perfOn) perfAttribution.endPhase("blob-shadow-commit");
    if (perfOn) perfAttribution.beginPhase("webgl-render");
    this.renderer.render(this.scene, this.camera);
    if (perfOn) perfAttribution.endPhase("webgl-render");
    this.frameCount += 1;
    if (this.frameCount % 30 === 0 && dt > 0) {
      this.emit({ type: "fps-sample", fps: 1 / dt, frameMs: dt * 1000 });
    }
    } finally {
      perfAttribution.endFrame();
    }
    this.frameHandle = requestAnimationFrame(this.loop);
  };
}
