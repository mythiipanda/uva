export interface JoystickVector {
  x: number;
  y: number;
}

export function computeJoystickVector(
  dx: number,
  dy: number,
  radius: number,
  deadzone: number,
  out: JoystickVector,
): JoystickVector {
  const magnitude = Math.hypot(dx, dy);
  if (magnitude <= deadzone * radius) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const clamped = Math.min(magnitude, radius);
  const rescaled = (clamped - deadzone * radius) / (radius - deadzone * radius);
  const scale = rescaled / magnitude;
  out.x = dx * scale;
  out.y = -dy * scale;
  return out;
}

export interface VirtualJoystickOptions {
  radius?: number;
  deadzone?: number;
  knobRadius?: number;
  onChange?: (vector: JoystickVector, active: boolean) => void;
}

const BASE_SIZE = 124;

export class VirtualJoystick {
  readonly base: HTMLDivElement;
  readonly vector: JoystickVector = { x: 0, y: 0 };
  active = false;

  private readonly knob: HTMLDivElement;
  private readonly radius: number;
  private readonly deadzone: number;
  private readonly knobTravel: number;
  private readonly onChange: ((vector: JoystickVector, active: boolean) => void) | undefined;
  private pointerId: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private disposed = false;

  constructor(container: HTMLElement, options: VirtualJoystickOptions = {}) {
    this.radius = options.radius ?? BASE_SIZE / 2;
    this.deadzone = options.deadzone ?? 0.16;
    this.knobTravel = this.radius * 0.55;
    this.onChange = options.onChange;

    const base = document.createElement("div");
    base.className = "uva-joystick";
    base.style.cssText =
      "position:relative;width:" +
      this.radius * 2 +
      "px;height:" +
      this.radius * 2 +
      "px;border-radius:50%;background:rgba(255,255,255,0.10);" +
      "border:1px solid rgba(255,255,255,0.28);touch-action:none;user-select:none;-webkit-user-select:none;";

    const knob = document.createElement("div");
    knob.className = "uva-joystick-knob";
    const knobSize = this.knobTravel * 1.15;
    knob.style.cssText =
      "position:absolute;left:50%;top:50%;width:" +
      knobSize +
      "px;height:" +
      knobSize +
      "px;border-radius:50%;background:rgba(255,255,255,0.38);" +
      "transform:translate(-50%,-50%);pointer-events:none;";
    base.appendChild(knob);
    container.appendChild(base);

    this.base = base;
    this.knob = knob;

    base.addEventListener("pointerdown", this.handleDown);
    base.addEventListener("pointermove", this.handleMove);
    base.addEventListener("pointerup", this.handleUp);
    base.addEventListener("pointercancel", this.handleUp);
    base.addEventListener("lostpointercapture", this.handleUp);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.base.removeEventListener("pointerdown", this.handleDown);
    this.base.removeEventListener("pointermove", this.handleMove);
    this.base.removeEventListener("pointerup", this.handleUp);
    this.base.removeEventListener("pointercancel", this.handleUp);
    this.base.removeEventListener("lostpointercapture", this.handleUp);
    this.base.remove();
  }

  private handleDown = (event: PointerEvent): void => {
    if (this.pointerId !== null) return;
    this.pointerId = event.pointerId;
    this.base.setPointerCapture(event.pointerId);
    const rect = this.base.getBoundingClientRect();
    this.centerX = rect.left + rect.width / 2;
    this.centerY = rect.top + rect.height / 2;
    this.active = true;
    this.updateFromPointer(event.clientX, event.clientY);
  };

  private handleMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    this.updateFromPointer(event.clientX, event.clientY);
  };

  private handleUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.active = false;
    this.vector.x = 0;
    this.vector.y = 0;
    this.knob.style.transform = "translate(-50%,-50%)";
    this.onChange?.(this.vector, false);
  };

  private updateFromPointer(clientX: number, clientY: number): void {
    computeJoystickVector(clientX - this.centerX, clientY - this.centerY, this.radius, this.deadzone, this.vector);
    const magnitude = Math.hypot(this.vector.x, this.vector.y);
    const travel = Math.min(magnitude, 1) * this.knobTravel;
    let kx = 0;
    let ky = 0;
    if (magnitude > 1e-4) {
      const angle = Math.atan2(-this.vector.y, this.vector.x);
      kx = Math.cos(angle) * travel;
      ky = -Math.sin(angle) * travel;
    }
    this.knob.style.transform = "translate(calc(-50% + " + kx.toFixed(1) + "px), calc(-50% + " + ky.toFixed(1) + "px))";
    this.onChange?.(this.vector, true);
  }
}

export function createVirtualJoystick(container: HTMLElement, options?: VirtualJoystickOptions): VirtualJoystick {
  return new VirtualJoystick(container, options);
}
