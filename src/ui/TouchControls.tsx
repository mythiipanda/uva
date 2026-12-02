import { ChevronsUp, Hand } from "lucide-react";
import { useCallback, useRef } from "react";
import { computeJoystickVector } from "@/game/input";
import { useCoarsePointer } from "@/hooks/use-media";
import { useInterface } from "@/lib/context";
import { useInterfaceStore } from "@/lib/store";

const RADIUS = 40;

/**
 * On-screen controls for coarse pointers. The joystick emits `touch-move`
 * vectors and the action cluster emits `touch-button` presses; the engine
 * reads them exactly like WASD/Space. Rendered only when a coarse pointer
 * is the primary input and the game phase is live.
 */
export function TouchControls() {
  const coarse = useCoarsePointer();
  const { send } = useInterface();
  const phase = useInterfaceStore((s) => s.phase);
  const overlay = useInterfaceStore((s) => s.overlay);
  const prompt = useInterfaceStore((s) => s.prompt);

  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const stickId = useRef<number | null>(null);
  const stickVector = useRef({ x: 0, y: 0 });

  const moveKnob = useCallback((dx: number, dy: number) => {
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }, []);

  const onStickMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (stickId.current !== e.pointerId || !baseRef.current) return;
      const rect = baseRef.current.getBoundingClientRect();
      let dx = e.clientX - (rect.left + rect.width / 2);
      let dy = e.clientY - (rect.top + rect.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > RADIUS) {
        dx = (dx / len) * RADIUS;
        dy = (dy / len) * RADIUS;
      }
      moveKnob(dx, dy);
      computeJoystickVector(dx, dy, RADIUS, 0.12, stickVector.current);
      send({ type: "touch-move", x: stickVector.current.x, z: stickVector.current.y });
    },
    [send, moveKnob],
  );

  const releaseStick = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (stickId.current !== e.pointerId) return;
      stickId.current = null;
      moveKnob(0, 0);
      send({ type: "touch-move", x: 0, z: 0 });
    },
    [send, moveKnob],
  );

  if (!coarse || phase !== "game" || overlay !== null) return null;

  const hold = (button: "jump" | "interact" | "sprint", pressed: boolean) =>
    send({ type: "touch-button", button, pressed });

  return (
    <>
      {/* Movement stick, bottom-left */}
      <div
        ref={baseRef}
        role="application"
        aria-label="Movement joystick"
        className="pointer-events-auto absolute bottom-[calc(2rem+env(safe-area-inset-bottom,0px))] left-[calc(1.5rem+env(safe-area-inset-left,0px))] z-30 h-28 w-28 rounded-full border border-parchment/15 bg-uva-navy/40 backdrop-blur-sm"
        style={{ touchAction: "none" }}
        onPointerDown={(e) => {
          stickId.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          onStickMove(e);
        }}
        onPointerMove={onStickMove}
        onPointerUp={releaseStick}
        onPointerCancel={releaseStick}
      >
        <div className="absolute inset-0 grid place-items-center">
          <div
            ref={knobRef}
            className="h-12 w-12 rounded-full border border-parchment/30 bg-parchment/15 shadow-[0_4px_16px_rgb(0_0_0/0.4)]"
          />
        </div>
      </div>

      {/* Action cluster, bottom-right */}
      <div className="safe-pb safe-pr pointer-events-auto absolute bottom-8 right-5 z-30 flex items-end gap-3">
        {prompt ? (
          <button
            type="button"
            aria-label={prompt.label}
            onPointerDown={() => send({ type: "interact" })}
            className="touch-ctl chip grid h-14 w-14 place-items-center rounded-full border-uva-orange/60 text-uva-orange"
          >
            <Hand className="h-5 w-5" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Jump"
          onPointerDown={() => hold("jump", true)}
          onPointerUp={() => hold("jump", false)}
          onPointerCancel={() => hold("jump", false)}
          onPointerLeave={() => hold("jump", false)}
          className="touch-ctl chip grid h-16 w-16 place-items-center rounded-full text-parchment"
          style={{ touchAction: "none" }}
        >
          <ChevronsUp className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
