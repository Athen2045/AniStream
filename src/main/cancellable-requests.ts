/**
 * Work the window can cancel by the ID it chose (`request:cancel`): a manga title's data, or a
 * search that newer typing replaced.
 */
export class CancellableRequests {
  private readonly controllers = new Map<string, AbortController>();

  /** Runs `work` with a signal that `cancel(id)` aborts; reusing an ID cancels its earlier work. */
  public async run<T>(id: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.cancel(id);
    const controller = new AbortController();
    this.controllers.set(id, controller);
    try {
      return await work(controller.signal);
    } finally {
      if (this.controllers.get(id) === controller) this.controllers.delete(id);
    }
  }

  public cancel(id: string): void {
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
  }
}

/** One set for every domain, so the single cancel channel reaches them all. */
export const cancellableRequests = new CancellableRequests();
