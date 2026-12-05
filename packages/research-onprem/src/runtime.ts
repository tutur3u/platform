import type { Clock, Identity } from '@tuturuuu/research-core';

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}

/** Random UUIDs from the platform CSPRNG. */
export class RandomIdentity implements Identity {
  next(): string {
    return crypto.randomUUID();
  }
}
