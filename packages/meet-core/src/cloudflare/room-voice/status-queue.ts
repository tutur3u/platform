export class RoomVoiceStatusQueue {
  private generation = 0;
  private pending: Promise<unknown> = Promise.resolve();

  invalidate() {
    this.generation += 1;
  }

  report(
    current: () => boolean,
    sameTicket: () => boolean,
    write: () => Promise<unknown>,
    abort: () => void
  ) {
    const generation = this.generation;
    const valid = () => generation === this.generation && sameTicket();
    this.pending = this.pending
      .then(async () => {
        if (current() && valid()) await write();
      })
      .catch((error) => {
        console.warn('Meet room voice activity update failed', {
          error: error instanceof Error ? error.message : String(error),
        });
        if (valid()) abort();
      });
    return this.pending;
  }
}
