/** How long a pause waits for an in-flight reply's usage frame. */
export const USAGE_TAIL_MS = 1_500;

type ProviderFrame = {
  serverContent?: { turnComplete?: boolean };
  usageMetadata?: unknown;
};

/**
 * Tracks whether Mira's provider is mid-reply so a pause can wait briefly
 * for that reply's usage frame before closing the provider, keeping the
 * reply's tokens billable instead of dropping them with the connection.
 */
export class ReplyUsageTail {
  private open = false;
  private waiter?: () => void;

  /** Call after the frame's usage has been accumulated. */
  observe(frame: ProviderFrame) {
    if (frame.serverContent) this.open = !frame.serverContent.turnComplete;
    if (frame.usageMetadata) {
      this.waiter?.();
      this.waiter = undefined;
    }
  }

  /**
   * Resolves `true` when no reply is open or awaited, or its usage frame
   * arrives, and `false` when the wait times out with usage unreported.
   * `awaiting` covers a turn that ended its input before any provider frame.
   */
  settle(awaiting = false, ms = USAGE_TAIL_MS): Promise<boolean> {
    if (!this.open && !awaiting) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = undefined;
        resolve(false);
      }, ms);
      this.waiter = () => {
        clearTimeout(timer);
        resolve(true);
      };
    });
  }

  reset() {
    this.open = false;
    this.waiter?.();
    this.waiter = undefined;
  }
}
