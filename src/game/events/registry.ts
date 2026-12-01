import { WORLD_EVENT_DEFS } from "./catalog";
import type { EventContext, EventFrame, EventRegistry, GameplayWorld, WorldEventDef } from "./types";

/**
 * Tracks which world events are scheduled and which the player is inside,
 * emitting entered/exited transitions and repeating ambient moments.
 */
export function createEventRegistry(
  world: GameplayWorld,
  defs: readonly WorldEventDef[] = WORLD_EVENT_DEFS,
): EventRegistry {
  const previousActive = new Set<string>();
  const momentTimers = new Map<string, { elapsed: number; index: number }>();

  function update(dtSeconds: number, ctx: EventContext): EventFrame {
    const windows: string[] = [];
    const active: string[] = [];
    const entered: string[] = [];
    const exited: string[] = [];
    const moments: EventFrame["moments"] = [];

    for (const def of defs) {
      const inWindow = def.isWindow(ctx.clock, world);
      const isActive = inWindow && def.isActive(ctx, world);
      if (inWindow) windows.push(def.id);
      if (isActive) active.push(def.id);

      if (isActive && !previousActive.has(def.id)) entered.push(def.id);
      if (!isActive && previousActive.has(def.id)) exited.push(def.id);

      const timer = momentTimers.get(def.id) ?? { elapsed: 0, index: 0 };
      if (isActive && def.moment) {
        timer.elapsed += dtSeconds;
        while (timer.elapsed >= def.moment.everySeconds) {
          timer.elapsed -= def.moment.everySeconds;
          moments.push({ eventId: def.id, kind: def.moment.kind, index: timer.index });
          timer.index += 1;
        }
      } else {
        timer.elapsed = 0;
        if (!isActive) timer.index = 0;
      }
      momentTimers.set(def.id, timer);

      if (isActive) previousActive.add(def.id);
      else previousActive.delete(def.id);
    }

    return { windows, active, entered, exited, moments };
  }

  return { update, defs };
}
