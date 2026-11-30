export function createAssistantTiming(audience: 'room' | 'private') {
  const started = performance.now();
  const phases: Record<string, number> = {};

  function record(phase: string, elapsedMs: number) {
    phases[phase] = Math.round((phases[phase] ?? 0) + elapsedMs);
  }

  return {
    record,
    async measure<T>(phase: string, work: () => Promise<T>) {
      const start = performance.now();
      try {
        return await work();
      } finally {
        record(phase, performance.now() - start);
      }
    },
    finish() {
      console.info('Meet Mira timings', {
        audience,
        timestamp: new Date().toISOString(),
        totalMs: Math.round(performance.now() - started),
        phases,
      });
    },
  };
}

export type AssistantTiming = ReturnType<typeof createAssistantTiming>;
