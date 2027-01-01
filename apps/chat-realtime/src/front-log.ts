/**
 * Who is in front in a room, until when, and whether the others were told.
 * It is stored, so an end that falls due while the room sleeps, or a change
 * that had to wait for the broadcast budget, still reaches them.
 */
export class FrontLog {
  constructor(private readonly storage: DurableObjectStorage) {
    storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS chat_front (
        user_id TEXT PRIMARY KEY, until INTEGER NOT NULL, told INTEGER NOT NULL
      );
    `);
  }

  /**
   * Moves the moment a person stops being in front. Gains below `slackMs` are
   * not written. True when the room has something to say or to plan.
   */
  set(userId: string, until: number, now: number, slackMs: number) {
    const [row] = this.storage.sql
      .exec<{ until: number }>(
        'SELECT until FROM chat_front WHERE user_id = ?',
        userId
      )
      .toArray();
    if (!row && until <= now) return false;
    const inFront = row !== undefined && row.until > now;
    const gain = until - (row?.until ?? 0);
    if (gain === 0 || (inFront && gain > 0 && gain < slackMs)) return false;
    this.storage.sql.exec(
      `INSERT INTO chat_front (user_id, until, told) VALUES (?, ?, 0)
        ON CONFLICT(user_id) DO UPDATE SET until = excluded.until`,
      userId,
      until
    );
    return !inFront || gain < 0;
  }

  /** True while the others believe this person is in front. */
  isTold(userId: string) {
    return (
      this.storage.sql
        .exec('SELECT 1 FROM chat_front WHERE user_id = ? AND told = 1', userId)
        .toArray().length > 0
    );
  }

  /** Changes the others have not been told about yet. */
  pending(now: number, limit: number) {
    this.storage.sql.exec(
      'DELETE FROM chat_front WHERE told = 0 AND until <= ?',
      now
    );
    return this.storage.sql
      .exec<{ user_id: string; front: number }>(
        `SELECT user_id, until > ? AS front FROM chat_front
          WHERE (until > ?) != told ORDER BY until LIMIT ?`,
        now,
        now,
        limit
      )
      .toArray()
      .map((row) => ({ front: row.front === 1, userId: row.user_id }));
  }

  markTold(userId: string, front: boolean) {
    this.storage.sql.exec(
      front
        ? 'UPDATE chat_front SET told = 1 WHERE user_id = ?'
        : 'DELETE FROM chat_front WHERE user_id = ?',
      userId
    );
  }

  /** When the next person stops being in front. */
  nextEnd(now: number) {
    return this.storage.sql
      .exec<{ at: number | null }>(
        'SELECT MIN(until) AS at FROM chat_front WHERE until > ?',
        now
      )
      .one().at;
  }

  /** When the last person stops being in front. */
  lastEnd(now: number) {
    return this.storage.sql
      .exec<{ at: number | null }>(
        'SELECT MAX(until) AS at FROM chat_front WHERE until > ?',
        now
      )
      .one().at;
  }

  /** Everybody the others believe in front. */
  told(limit: number) {
    return this.storage.sql
      .exec<{ user_id: string }>(
        'SELECT user_id FROM chat_front WHERE told = 1 LIMIT ?',
        limit
      )
      .toArray()
      .map((row) => row.user_id);
  }

  /** Nobody is left to tell, so ends that already passed can go. */
  forgetEnded(now: number) {
    this.storage.sql.exec('DELETE FROM chat_front WHERE until <= ?', now);
  }

  forgetAll() {
    this.storage.sql.exec('DELETE FROM chat_front');
  }
}
