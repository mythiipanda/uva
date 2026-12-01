import * as THREE from "three";
import type { GameEvent, GameSnapshot } from "@/types/game";

export type GameEventListener = (event: GameEvent) => void;

const UVA_BLUE = 0x232d4b;
const UVA_ORANGE = 0xe57200;

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly emit: GameEventListener;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private clock = new THREE.Clock();
  private frameHandle = 0;
  private resizeObserver: ResizeObserver | null = null;
  private disposed = false;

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
    scene.fog = new THREE.Fog(UVA_BLUE, 80, 420);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(
      55,
      this.container.clientWidth / Math.max(1, this.container.clientHeight),
      0.1,
      900,
    );
    camera.position.set(24, 18, 42);
    camera.lookAt(0, 5, 0);
    this.camera = camera;

    this.buildPlaceholderScene(scene);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.clock.start();
    this.loop();
  }

  snapshot(): GameSnapshot {
    return {
      mode: "menu",
      movementMode: "grounded",
      player: {
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        pitch: 0,
        movementMode: "grounded",
        animation: "idle",
      },
      settings: {
        quality: "high",
        season: "autumn",
        timeOfDay: "sunset",
        sound: true,
        reducedMotion: false,
        firstPerson: false,
      },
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

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameHandle);
    this.resizeObserver?.disconnect();
    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
    }
    this.scene?.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const material = object.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material.dispose();
      }
    });
    this.renderer = null;
    this.scene = null;
    this.camera = null;
  }

  private buildPlaceholderScene(scene: THREE.Scene): void {
    const hemi = new THREE.HemisphereLight(0xfff6e8, 0x24351f, 1.5);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffd7a1, 2.2);
    sun.position.set(-40, 55, 30);
    sun.castShadow = true;
    scene.add(sun);

    const lawn = new THREE.Mesh(
      new THREE.BoxGeometry(18, 0.25, 110),
      new THREE.MeshStandardMaterial({ color: 0x527a3a, roughness: 0.95 }),
    );
    lawn.position.set(0, -0.12, -18);
    lawn.receiveShadow = true;
    scene.add(lawn);

    const brick = new THREE.MeshStandardMaterial({ color: 0x9b3f32, roughness: 0.72 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf4efe1, roughness: 0.55 });

    const rotundaBody = new THREE.Mesh(new THREE.CylinderGeometry(10, 10, 12, 48), brick);
    rotundaBody.position.set(0, 6, 28);
    rotundaBody.castShadow = true;
    rotundaBody.receiveShadow = true;
    scene.add(rotundaBody);

    const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), white);
    dome.position.set(0, 12, 28);
    dome.castShadow = true;
    scene.add(dome);

    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2;
      const column = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.42, 8, 12), white);
      column.position.set(Math.sin(angle) * 11, 4, 28 + Math.cos(angle) * 11);
      column.castShadow = true;
      scene.add(column);
    }

    for (const x of [-14, 14]) {
      const colonnade = new THREE.Mesh(new THREE.BoxGeometry(4, 5, 86), brick);
      colonnade.position.set(x, 2.5, -18);
      colonnade.castShadow = true;
      colonnade.receiveShadow = true;
      scene.add(colonnade);
    }

    const marker = new THREE.Mesh(
      new THREE.ConeGeometry(1.3, 3.5, 5),
      new THREE.MeshStandardMaterial({ color: UVA_ORANGE, roughness: 0.4 }),
    );
    marker.position.set(0, 1.75, 0);
    marker.castShadow = true;
    marker.name = "placeholder-player";
    scene.add(marker);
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
    const marker = this.scene.getObjectByName("placeholder-player");
    if (marker) {
      marker.rotation.y += dt * 0.8;
      marker.position.y = 1.75 + Math.sin(elapsed * 2.2) * 0.08;
    }
    this.renderer.render(this.scene, this.camera);
    if ((this.frameHandle & 31) === 0 && dt > 0) {
      this.emit({ type: "fps-sample", fps: 1 / dt, frameMs: dt * 1000 });
    }
    this.frameHandle = requestAnimationFrame(this.loop);
  };
}
