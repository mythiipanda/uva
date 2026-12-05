import { ChevronsUp, Hand, Zap } from "lucide-react";
import { useCallback, useRef, type ComponentType } from "react";
import { computeJoystickVector } from "@/game/input";
import { useCoarsePointer } from "@/hooks/use-media";
import { useInterface } from "@/lib/context";
import { useInterfaceStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import {
  createTouchHoldHandlers,
  createTouchInteractHandler,
  createTouchJoystickOwner,
  type TouchHoldHandlers,
  type TouchJoystickOwner,
} from "@/ui/touch-control-utils";

const RADIUS = 40;

type TouchActionInteractions = Partial<TouchHoldHandlers> & { onPointerDown(): void };

function TouchActionButton({
  label,
  caption,
  icon: Icon,
  interactions,
  accent = false,
  large = false,
}: {
  label: string;
  caption: string;
  icon: ComponentType<{ className?: string }>;
  interactions: TouchActionInteractions;
  accent?: boolean;
  large?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      {...interactions}
      className={cn(
        "touch-ctl chip grid place-items-center rounded-full text-foreground",
        large ? "h-16 w-16" : "h-14 w-14",
        accent && "border-primary/60 text-primary",
      )}
      style={{ touchAction: "none" }}
    >
      <span className="flex flex-col items-center gap-0.5 leading-none">
        <Icon className="h-4 w-4" aria-hidden="true" />
        <span className="text-xs font-semibold leading-none">{caption}</span>
      </span>
    </button>
  );
}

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
  const stickOwnerRef = useRef<TouchJoystickOwner | null>(null);
  if (stickOwnerRef.current === null) {
    stickOwnerRef.current = createTouchJoystickOwner();
  }
  const stickOwner = stickOwnerRef.current;
  const stickVector = useRef({ x: 0, y: 0 });

  const moveKnob = useCallback((dx: number, dy: number, animate = false) => {
    if (knobRef.current) {
      knobRef.current.style.transition = animate ? "transform 160ms var(--ease-out)" : "none";
      knobRef.current.style.transform = `translate(${dx}px, ${dy}px)`;
    }
  }, []);

  const onStickMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!stickOwner.owns(e.pointerId) || !baseRef.current) return;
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
    [send, moveKnob, stickOwner],
  );

  const releaseStick = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!stickOwner.release(e.pointerId)) return;
      moveKnob(0, 0, true);
      send({ type: "touch-move", x: 0, z: 0 });
    },
    [send, moveKnob, stickOwner],
  );

  if (!coarse || phase !== "game" || overlay !== null) return null;

  const jumpHandlers = createTouchHoldHandlers(send, "jump");
  const sprintHandlers = createTouchHoldHandlers(send, "sprint");

  return (
    <>
      {/* Movement stick, bottom-left */}
      <div
        ref={baseRef}
        role="application"
        aria-label="Movement joystick"
        className="hud-panel pointer-events-auto absolute bottom-[calc(1.25rem+env(safe-area-inset-bottom,0px))] left-[calc(1rem+env(safe-area-inset-left,0px))] z-30 h-28 w-28 rounded-full"
        style={{ touchAction: "none" }}
        onPointerDown={(e) => {
          if (!stickOwner.claim(e.pointerId)) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          onStickMove(e);
        }}
        onPointerMove={onStickMove}
        onPointerUp={releaseStick}
        onPointerCancel={releaseStick}
      >
        <div className="pointer-events-none absolute inset-2 rounded-full border border-border/60" aria-hidden="true" />
        <div className="absolute inset-0 grid place-items-center">
          <div
            ref={knobRef}
            className="chip grid h-12 w-12 place-items-center rounded-full border-border-strong bg-foreground/10 shadow-hud will-change-transform"
          >
            <span className="h-1.5 w-1.5 rotate-45 bg-primary/80" aria-hidden="true" />
          </div>
        </div>
      </div>

      {/* Action cluster, bottom-right */}
      <div className="pointer-events-auto absolute bottom-[calc(1.25rem+env(safe-area-inset-bottom,0px))] right-[calc(1rem+env(safe-area-inset-right,0px))] z-30 flex items-end gap-3">
        {prompt ? (
          <TouchActionButton
            label={prompt.label}
            caption="Use"
            icon={Hand}
            interactions={{ onPointerDown: createTouchInteractHandler(send) }}
            accent
          />
        ) : null}
        <div className="flex flex-col items-center gap-3">
          <TouchActionButton
            label="Sprint"
            caption="Sprint"
            icon={Zap}
            interactions={sprintHandlers}
          />
          <TouchActionButton
            label="Jump"
            caption="Jump"
            icon={ChevronsUp}
            interactions={jumpHandlers}
            large
          />
        </div>
      </div>
    </>
  );
}
