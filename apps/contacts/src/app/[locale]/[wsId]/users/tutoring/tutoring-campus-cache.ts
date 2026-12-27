const TTL = 5 * 60_000;

type Confirmation = { actorId: string; label: string | null; expires: number };

// URL changes can remount the schedule's query provider. Keep only the
// confirmed label in this tab, never a full learner preferences response.
export class CampusConfirmations {
  private entries = new Map<string, Confirmation>();
  private revision = 0;

  forSchedule(wsId: string, actorId: string) {
    const revision = this.revision;
    const now = Date.now();
    for (const [key, value] of this.entries) {
      if (value.expires <= now) this.entries.delete(key);
    }
    const key = (id: string) => JSON.stringify([wsId, id]);
    return {
      read: (id: string) => {
        const entry = this.entries.get(key(id));
        if (!entry || entry.actorId !== actorId || entry.expires <= Date.now())
          return undefined;
        return entry.label;
      },
      remember: (id: string, label: string | null) => {
        if (revision === this.revision) {
          this.entries.set(key(id), {
            actorId,
            label,
            expires: Date.now() + TTL,
          });
        }
      },
    };
  }

  forget(wsId: string, id: string) {
    // Replies started before the edit cannot restore the old campus.
    this.revision++;
    this.entries.delete(JSON.stringify([wsId, id]));
  }
}

export const campusConfirmations = new CampusConfirmations();
