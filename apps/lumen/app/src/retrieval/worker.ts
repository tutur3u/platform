import { evaluate, parseSuite } from './benchmark';
import { metadata } from './report';
import { methods } from './types';

// This worker receives a self-contained corpus. It has no project, server token or model client.
self.onmessage = async (event: MessageEvent) => {
  try {
    const { suite, k } = event.data;
    if (![1, 3, 5, 10].includes(k)) throw new Error('Invalid cutoff');
    const input = parseSuite(suite);
    for (const method of methods) {
      self.postMessage({ method, result: evaluate(input, method, k) });
    }
    self.postMessage({ done: true, metadata: await metadata(input) });
  } catch {
    self.postMessage({ failed: true });
  }
};
