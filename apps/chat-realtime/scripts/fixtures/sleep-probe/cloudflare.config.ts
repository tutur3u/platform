import { bindings, defineConfig, exports } from 'cf/config';
import chat from '../../../cloudflare.config.ts';

// A Worker of its own for measurements: own name, own rooms, own secret, no
// domain. It takes only the runtime version and the CPU limit from Chat.
const worker = 'tuturuuu-chat-sleep-probe';
const DAY_MS = 24 * 60 * 60_000;

// From this moment it refuses everything and its rooms erase themselves.
const until = Date.parse(process.env.SLEEP_PROBE_UNTIL ?? '');
if (!(until > Date.now() && until <= Date.now() + DAY_MS))
  throw new Error('SLEEP_PROBE_UNTIL must be a time within the next 24 hours');

export default defineConfig({
  worker: {
    name: worker,
    compatibilityDate: chat.worker.compatibilityDate,
    limits: chat.worker.limits,
    entrypoint: 'worker.ts',
    workersDev: true,
    previewUrls: false,
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: true },
    },
    env: {
      CHAT_REALTIME_STOPPED: bindings.secret(),
      CHAT_REALTIME_TOKEN_SECRET: bindings.secret(),
      PROBE_UNTIL: bindings.text(new Date(until).toISOString()),
      INBOX: bindings.durableObject({ worker, exportName: 'ProbeInboxRoom' }),
      CONVERSATION: bindings.durableObject({
        worker,
        exportName: 'ProbeConversationRoom',
      }),
    },
    exports: {
      ProbeInboxRoom: exports.durableObject({ storage: 'sqlite' }),
      ProbeConversationRoom: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
