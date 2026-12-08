import type {
  ConstructionWorkerRequest,
  ConstructionWorkerResponse,
  WorldInputFingerprint,
} from "./protocol";

interface PendingJob {
  resolve(response: ConstructionWorkerResponse): void;
  reject(error: Error): void;
}

interface PoolWorker {
  worker: Worker;
  busy: boolean;
  input: WorldInputFingerprint | null;
}

interface QueuedJob {
  request: ConstructionWorkerRequest;
  transferables: Transferable[];
  resolve(response: ConstructionWorkerResponse): void;
  reject(error: Error): void;
}

function omitJobId<T extends ConstructionWorkerRequest>(request: T): Omit<T, "jobId"> {
  const copy = { ...request } as Record<string, unknown>;
  delete copy.jobId;
  return copy as Omit<T, "jobId">;
}

/** Small ordered-job worker pool. Job results are always tagged and consumed
 * by canonical stage/shard/order metadata in the orchestrator; this pool never
 * uses completion order as geometry ordering evidence. */
export class WorldConstructionWorkerPool {
  private readonly workers: PoolWorker[] = [];
  private readonly pending = new Map<number, PendingJob>();
  private readonly queue: QueuedJob[] = [];
  private nextJobId = 1;
  private disposed = false;

  constructor(size: number) {
    const count = Math.max(1, Math.min(4, Math.floor(size)));
    for (let index = 0; index < count; index += 1) {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      const entry: PoolWorker = { worker, busy: false, input: null };
      worker.addEventListener("message", (event: MessageEvent<ConstructionWorkerResponse>) => {
        const response = event.data;
        const pending = this.pending.get(response.jobId);
        this.pending.delete(response.jobId);
        entry.busy = false;
        if (response.type === "ready") entry.input = response.input;
        if (pending) {
          if (response.type === "error") pending.reject(new Error(response.message));
          else pending.resolve(response);
        }
        this.pump();
      });
      worker.addEventListener("error", (event) => {
        entry.busy = false;
        for (const [jobId, pending] of this.pending) {
          this.pending.delete(jobId);
          pending.reject(new Error(event.message || "construction worker failed"));
        }
        this.pump();
      });
      this.workers.push(entry);
    }
  }

  get size(): number {
    return this.workers.length;
  }

  static recommendedSize(): number {
    if (typeof navigator === "undefined" || typeof Worker === "undefined") return 0;
    const cores = navigator.hardwareConcurrency || 2;
    return cores >= 8 ? 4 : cores >= 4 ? 2 : 1;
  }

  async prepare(bytes: ArrayBuffer, expectedInput?: WorldInputFingerprint): Promise<WorldInputFingerprint[]> {
    const preparations = this.workers.map(async (entry) => {
      const copy = bytes.slice(0);
      const response = await this.submit({
        type: "prepare",
        jobId: 0,
        bytes: copy,
      }, [copy]);
      if (response.type !== "ready") throw new Error("unexpected construction worker prepare response");
      if (expectedInput && (response.input.byteLength !== expectedInput.byteLength || response.input.sha256 !== expectedInput.sha256)) {
        throw new Error("construction worker decoded input fingerprint mismatch");
      }
      return response.input;
    });
    return Promise.all(preparations);
  }

  submit<T extends ConstructionWorkerRequest>(request: T, transferables: Transferable[] = []): Promise<ConstructionWorkerResponse> {
    if (this.disposed) return Promise.reject(new Error("construction worker pool disposed"));
    return new Promise((resolve, reject) => {
      const jobId = this.nextJobId;
      this.nextJobId += 1;
      const withId = { ...omitJobId(request), jobId } as unknown as ConstructionWorkerRequest;
      this.queue.push({ request: withId, transferables, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    if (this.disposed) return;
    for (const entry of this.workers) {
      if (entry.busy) continue;
      const job = this.queue.shift();
      if (!job) return;
      entry.busy = true;
      this.pending.set(job.request.jobId, { resolve: job.resolve, reject: job.reject });
      entry.worker.postMessage(job.request, job.transferables);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.queue.length = 0;
    for (const [, pending] of this.pending) pending.reject(new Error("construction worker pool disposed"));
    this.pending.clear();
    for (const entry of this.workers) entry.worker.terminate();
    this.workers.length = 0;
  }
}
