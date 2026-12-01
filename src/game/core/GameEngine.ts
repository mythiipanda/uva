import * as THREE from "three";
import { createCameraRig, type CameraRig } from "@/game/camera";
import { createKeyboardMouseInput, createInputFrame, createVirtualJoystick, type KeyboardMouseInput, type VirtualJoystick } from "@/game/input";
import { createAvatar, createFlatCollision, createInteractionRegistry, createPlayerController, type AvatarHandle, type PlayerController } from "@/game/player";
import { createCollisionSystem, createWorldRenderer, type WorldRenderer } from "@/game/world";
import type { CollisionSystem, InputFrame } from "@/game/core/systems";
import type { GameEvent, GameSettings, GameSnapshot } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";

export type GameEventListener = (event: GameEvent) => void;

const UVA_BLUE = 0x232d4b;

interface RuntimeSystems {
  world: WorldSnapshot;
  render: WorldRenderer;
  collision: CollisionSystem;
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
  private readonly fallbackCollision = createFlatCollision();

  private settings: GameSettings = {
    quality: "high",
    season: "autumn",
    timeOfDay: "sunset",
    sound: true,
    reducedMotion: false,
    firstPerson: false,
  };

  constructor(container: HTMLElement, emit: GameEventListener) {
    this.container = container;
    this.emit = emit;
  }

  start(): void {
    if (this.renderer) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(UVA_BLUE);
    scene.fog = new THREE.Fog(UVA_BLUE, 80, 520);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(55, this.container.clientWidth / Math.max(1, this.container.clientHeight), 0.1, 900);
    camera.position.set(10, 5, 12);
    this.camera = camera;

    const interactionRegistry = createInteractionRegistry();
    this.controller = createPlayerController({
      spawn: { x: -40, z: -60, yaw: -2.55 },
      glideUnlocked: false,
      interactions: interactionRegistry,
      grapplePoints: [{ id: "rotunda-roof", x: -8.7, y: 19, z: 0.25, radius: 8 }],
      onEvent: (event) => {
        if (event.type === "interaction-available") this.emit({ type: "interaction-available", id: event.id, label: event.label });
        if (event.type === "interaction-cleared") this.emit({ type: "interaction-cleared" });
      },
    });
    this.avatar = createAvatar({ hat: "cavalier", shirtColor: "#e57200", pantsColor: "#232d4b" });
    scene.add(this.avatar.group);
    this.rig = createCameraRig(camera, { collideWithWorld: true });

    this.input = createKeyboardMouseInput(renderer.domElement);
    if (window.matchMedia("(pointer: coarse)").matches) {
      this.joystick = createVirtualJoystick(this.container);
    }

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.clock.start();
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
    return {
      mode: "menu",
      movementMode: transform.movementMode,
      player: { ...transform },
      settings: { ...this.settings },
      progress: {
        discoveredLandmarks: [],
        foundSevenMarks: [],
        unlockedGlide: false,
        unlockedFoamSaber: false,
        bestTimesMs: {},
        betaBridgePaintIndex: 0,
      },
      onlineCount: 0,
    };
  }

  updateSettings(patch: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.applySettings();
  }

  setGlideUnlocked(unlocked: boolean): void {
    this.controller?.setGlideUnlocked(unlocked);
  }

  teleport(x: number, z: number, yaw?: number): void {
    this.controller?.teleport(x, z, yaw);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameHandle);
    this.resizeObserver?.disconnect();
    this.input?.dispose();
    this.joystick?.dispose();
    this.controller?.dispose();
    this.avatar?.dispose();
    this.rig?.dispose();
    this.systems?.render.dispose();
    this.systems?.collision.dispose();
    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
    }
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.systems = null;
  }

  private async loadWorld(): Promise<void> {
    if (!this.scene) return;
    try {
      const response = await fetch("/data/world.json", { cache: "force-cache" });
      if (!response.ok) throw new Error(`world fetch failed: ${response.status}`);
      const world = (await response.json()) as WorldSnapshot;
      if (this.disposed || !this.scene) return;

      const render = createWorldRenderer(world, {
        scene: this.scene,
        shadows: this.settings.quality !== "low",
        quality: this.settings.quality,
        season: this.settings.season,
        timeOfDay: this.timeOfDayHours(),
        chunkSize: 256,
      });
      const collision = createCollisionSystem(world);
      this.scene.add(render.group);
      this.systems = { world, render, collision };
      this.controller?.teleport(-40, -60, -2.55);
    } catch (error) {
      console.error("Unable to load UVA world", error);
    }
  }

  private applySettings(): void {
    if (!this.systems) return;
    this.systems.render.setSeason(this.settings.season);
    this.systems.render.setTimeOfDay(this.timeOfDayHours());
    this.rig?.setFirstPerson(this.settings.firstPerson);
    this.avatar?.setFirstPerson(this.settings.firstPerson);
    if (this.renderer) {
      const cap = this.settings.quality === "high" ? 2 : this.settings.quality === "medium" ? 1.5 : 1;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cap));
      this.renderer.shadowMap.enabled = this.settings.quality !== "low";
    }
  }

  private timeOfDayHours(): number {
    if (this.settings.timeOfDay === "live") return new Date().getHours() + new Date().getMinutes() / 60;
    if (this.settings.timeOfDay === "dawn") return 6.5;
    if (this.settings.timeOfDay === "day") return 13;
    if (this.settings.timeOfDay === "night") return 22;
    return 18.2;
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private loop = (): void => {
    if (this.disposed || !this.renderer || !this.scene || !this.camera) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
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
      this.input.readFrame(this.inputFrame, joystickInput);
      this.controller.update(dt, this.inputFrame, collision);
    }
    if (this.avatar && this.controller) {
      this.avatar.update(dt, this.controller.transform, this.controller.state.facingYaw);
    }
    if (this.rig && this.controller) {
      this.rig.update(dt, this.controller.transform, collision);
    }
    if (this.systems) {
      this.systems.render.update(elapsed, this.settings.quality, this.settings.season);
    }

    this.renderer.render(this.scene, this.camera);
    this.frameCount += 1;
    if (this.frameCount % 30 === 0 && dt > 0) {
      this.emit({ type: "fps-sample", fps: 1 / dt, frameMs: dt * 1000 });
    }
    this.frameHandle = requestAnimationFrame(this.loop);
  };
}
