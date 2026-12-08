/** Construction-time instrumentation seam. The production default is a
 * no-op; when explicitly enabled the same span ids are recorded by measurement
 * scripts without changing construction arithmetic or output ordering. */
export type WorldConstructionSpanId =
  | "terrain.base-ground"
  | "terrain.ground-detail"
  | "terrain.heightfield-initial"
  | "terrain.hardscape-emit"
  | "terrain.displace-tracked-sinks"
  | "terrain.stairs-crossings"
  | "landmarks.build"
  | "buildings.ordinary-and-districts"
  | "chunks.weld-build"
  | "vegetation.build"
  | "ground-objects.build"
  | "lotl.build"
  | "world.matrix-freeze"
  | "collision.build"
  | "worker.decode"
  | "worker.generate"
  | "worker.reduce"
  | "worker.transfer"
  | "main.assemble";

export interface WorldConstructionObserver {
  begin?(span: WorldConstructionSpanId): void;
  end?(span: WorldConstructionSpanId): void;
}

export const noopWorldConstructionObserver: WorldConstructionObserver = {};

export function withWorldConstructionSpan<T>(observer: WorldConstructionObserver | undefined, span: WorldConstructionSpanId, run: () => T): T {
  observer?.begin?.(span);
  try {
    return run();
  } finally {
    observer?.end?.(span);
  }
}

export interface WorldConstructionSpanMeasurement {
  span: WorldConstructionSpanId;
  startMs: number;
  endMs: number;
  durationMs: number;
  count: number;
}

export class WorldConstructionSpanRecorder implements WorldConstructionObserver {
  private readonly starts = new Map<WorldConstructionSpanId, number[]>();
  readonly measurements: WorldConstructionSpanMeasurement[] = [];

  begin(span: WorldConstructionSpanId): void {
    const stack = this.starts.get(span) ?? [];
    stack.push(performance.now());
    this.starts.set(span, stack);
  }

  end(span: WorldConstructionSpanId): void {
    const endMs = performance.now();
    const startMs = this.starts.get(span)?.pop() ?? endMs;
    const existing = this.measurements.find((measurement) => measurement.span === span);
    if (existing) {
      existing.endMs = endMs;
      existing.durationMs += endMs - startMs;
      existing.count += 1;
    } else {
      this.measurements.push({ span, startMs, endMs, durationMs: endMs - startMs, count: 1 });
    }
  }

  toJSON(): WorldConstructionSpanMeasurement[] {
    return this.measurements.map((measurement) => ({ ...measurement }));
  }
}
