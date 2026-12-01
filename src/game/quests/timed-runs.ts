import { distance2D } from "@/game/events/world";
import { medalFor, type TimedRunDef } from "./catalog";
import type { GameplayEvent } from "./types";

export interface ResolvedRun extends TimedRunDef {
  startPosition: readonly [number, number];
  finishPosition: readonly [number, number];
  routeDistance: number;
}

export interface RunTracker {
  readonly activeRunId: string | null;
  readonly bestTimes: ReadonlyMap<string, number>;
  readonly completed: ReadonlySet<string>;
  runById(id: string): ResolvedRun | undefined;
  /** Start (or restart) a run the player is standing inside. */
  start(id: string, nowMs: number, x: number, z: number): GameplayEvent[];
  /** Advance the clock; emits finish or abandon transitions. */
  tick(nowMs: number, x: number, z: number): GameplayEvent[];
  cancel(): GameplayEvent[];
  restoreTimes(times: Readonly<Record<string, number>>, completedIds: readonly string[]): void;
}

export const START_RADIUS = 8;
export const FINISH_RADIUS = 8;

export function resolveRuns(
  defs: readonly TimedRunDef[],
  resolve: (anchor: TimedRunDef["start"]) => readonly [number, number],
): ResolvedRun[] {
  return defs.map((def) => {
    const startPosition = resolve(def.start);
    const finishPosition = resolve(def.finish);
    return {
      ...def,
      startPosition,
      finishPosition,
      routeDistance: distance2D(startPosition[0], startPosition[1], finishPosition[0], finishPosition[1]),
    };
  });
}

export function createRunTracker(runs: readonly ResolvedRun[]): RunTracker {
  let active: { run: ResolvedRun; startedAtMs: number } | null = null;
  const bestTimes = new Map<string, number>();
  const completed = new Set<string>();

  function finishEvent(run: ResolvedRun, elapsedMs: number): GameplayEvent {
    const previousBest = bestTimes.get(run.id);
    const best = previousBest === undefined || elapsedMs < previousBest;
    if (best) bestTimes.set(run.id, elapsedMs);
    completed.add(run.id);
    const medal = medalFor(run.routeDistance, run, elapsedMs);
    return { type: "run-finished", runId: run.id, name: run.name, elapsedMs, medal, best };
  }

  return {
    get activeRunId() {
      return active?.run.id ?? null;
    },
    bestTimes,
    completed,
    runById(id) {
      return runs.find((run) => run.id === id);
    },
    start(id, nowMs, x, z) {
      const run = runs.find((candidate) => candidate.id === id);
      if (!run) return [{ type: "toast", text: "Unknown run.", tone: "warn" }];
      if (distance2D(x, z, run.startPosition[0], run.startPosition[1]) > START_RADIUS) {
        return [{ type: "toast", text: `Step to the ${run.name} start line first.`, tone: "warn" }];
      }
      const events: GameplayEvent[] = [];
      if (active && active.run.id !== run.id) {
        events.push({ type: "run-abandoned", runId: active.run.id, name: active.run.name });
      }
      active = { run, startedAtMs: nowMs };
      events.push({ type: "run-started", runId: run.id, name: run.name });
      return events;
    },
    tick(nowMs, x, z) {
      if (!active) return [];
      const { run } = active;
      const finishDistance = distance2D(x, z, run.finishPosition[0], run.finishPosition[1]);
      if (finishDistance <= FINISH_RADIUS) {
        const elapsedMs = Math.max(0, Math.round(nowMs - active.startedAtMs));
        active = null;
        return [finishEvent(run, elapsedMs)];
      }
      if (finishDistance > run.abandonDistance) {
        active = null;
        return [{ type: "run-abandoned", runId: run.id, name: run.name }];
      }
      return [];
    },
    cancel() {
      if (!active) return [];
      const run = active.run;
      active = null;
      return [{ type: "run-abandoned", runId: run.id, name: run.name }];
    },
    restoreTimes(times, completedIds) {
      for (const [id, ms] of Object.entries(times)) bestTimes.set(id, ms);
      for (const id of completedIds) completed.add(id);
    },
  };
}
