import { getAudioContext } from "@/lib/audio-context";

let seen = false;
let installed = false;

export function markAudioUserGesture(): void {
  seen = true;
}

export function hasAudioUserGesture(): boolean {
  return seen;
}

export function primeAudioUserGesture(): void {
  markAudioUserGesture();
  getAudioContext();
}

export function installAudioUserGestureTracking(): void {
  if (installed || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  installed = true;
  const mark = () => markAudioUserGesture();
  window.addEventListener("pointerdown", mark, { capture: true, passive: true });
  window.addEventListener("mousedown", mark, { capture: true, passive: true });
  window.addEventListener("touchstart", mark, { capture: true, passive: true });
  window.addEventListener("keydown", mark, { capture: true });
}
