/**
 * A small priority queue for expensive PDF.js work. Jobs are collected for one
 * microtask before draining so the dominant page can outrank earlier DOM pages.
 */
export function pdfRenderGenerationIsCurrent(controller, generation, cancelled = false) {
  return !cancelled && !controller.suspended && controller.generation === generation;
}

/** Ask PDF.js to discard an idle page's operator list and page-local objects.
 * Cleanup may be refused while another render is using the same page.
 * The bitmap already displayed is independent of these cached PDF objects.
 * @param {{cleanup?: () => boolean} | null | undefined} page
 */
export function releasePdfPageResources(page) {
  try {
    return page?.cleanup?.() === true;
  } catch {
    // The owning document may already have been destroyed.
    return false;
  }
}

export class PdfRenderQueue {
  constructor({ concurrency = 1 } = {}) {
    this.concurrency = Math.max(1, Number(concurrency) || 1);
    this.pending = [];
    this.jobs = new Map();
    this.activeCount = 0;
    this.sequence = 0;
    this.drainScheduled = false;
    this.destroyed = false;
  }

  enqueue({ key, priority = 0, run }) {
    if (this.destroyed || typeof run !== "function") return () => {};
    const previous = this.jobs.get(key);
    if (previous) this.cancelJob(previous);
    const job = {
      key,
      priority: Number(priority) || 0,
      run,
      sequence: this.sequence++,
      active: false,
      cancelled: false,
      cancelActive: null
    };
    this.jobs.set(key, job);
    this.pending.push(job);
    this.scheduleDrain();
    return () => this.cancelJob(job);
  }

  reprioritize(key, priority) {
    if (this.destroyed) return;
    const job = this.jobs.get(key);
    if (!job || job.cancelled || job.active) return;
    const nextPriority = Number(priority) || 0;
    if (job.priority === nextPriority) return;
    job.priority = nextPriority;
    this.scheduleDrain();
  }

  cancel(key) {
    const job = this.jobs.get(key);
    if (job) this.cancelJob(job);
  }

  cancelJob(job) {
    if (!job || job.cancelled) return;
    job.cancelled = true;
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
    // Pending jobs can hold large PDF proxies and render closures. Drop
    // them immediately even while the only render lane is busy.
    if (!job.active) {
      const index = this.pending.indexOf(job);
      if (index !== -1) this.pending.splice(index, 1);
    }
    job.cancelActive?.();
    this.scheduleDrain();
  }

  clear() {
    this.pending = [];
    [...this.jobs.values()].forEach((job) => this.cancelJob(job));
  }

  destroy() {
    this.destroyed = true;
    this.clear();
  }

  scheduleDrain({ yieldFrame = false } = {}) {
    if (this.destroyed || this.drainScheduled) return;
    this.drainScheduled = true;
    const run = () => {
      this.drainScheduled = false;
      this.drain();
    };
    if (yieldFrame && typeof globalThis.requestAnimationFrame === "function") {
      globalThis.requestAnimationFrame(run);
      return;
    }
    globalThis.queueMicrotask(run);
  }

  drain() {
    if (this.destroyed || this.activeCount >= this.concurrency) return;
    this.pending.sort((first, second) => first.priority - second.priority || first.sequence - second.sequence);
    while (this.activeCount < this.concurrency && this.pending.length) {
      const job = this.pending.shift();
      if (job.cancelled || this.jobs.get(job.key) !== job) continue;
      this.start(job);
    }
  }

  start(job) {
    job.active = true;
    this.activeCount += 1;
    const controls = {
      isCancelled: () => job.cancelled,
      registerCancel: (cancel) => {
        job.cancelActive = typeof cancel === "function" ? cancel : null;
        if (job.cancelled) job.cancelActive?.();
      }
    };
    Promise.resolve()
      .then(() => job.run(controls))
      .catch((error) => {
        if (!job.cancelled) console.error("Queued PDF render failed", error);
      })
      .finally(() => {
        job.active = false;
        job.cancelActive = null;
        this.activeCount -= 1;
        if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
        // Yield a browser paint/input slice between consecutive heavy PDF page
        // rasterizations so first paint commits immediately and mobile TBT stays low.
        this.scheduleDrain({ yieldFrame: this.pending.length > 0 });
      });
  }
}
