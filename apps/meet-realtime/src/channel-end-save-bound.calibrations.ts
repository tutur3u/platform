/**
 * Calibrations for the meeting document save oracle
 * (channel-end-save-bound.oracle.ts): each corrupts the trace of a
 * constructed history so that exactly one law must reject it.
 */
import type { Calibration } from '@tanstack/oracles';
import {
  ATTEMPTS,
  JOIN_SAVE_DELAY,
  MINUTE,
  END_SAVE_GAP,
  appended,
  observed,
  type Request,
  withRequests,
} from './channel-end-save-bound.contract';
import type { History, Plan } from './channel-end-save-bound.histories';

export const calibrations: Calibration<History, Plan>[] = [
  {
    name: 'a burst of requests at one moment',
    law: 'save bound',
    history: {
      constructed: 'three minutes of rejoins while the platform is down',
    },
    corrupt: (trace) => {
      const requests = observed<Request>(trace, 'request');
      const last = requests.at(-1);
      return last
        ? withRequests(trace, [...requests, ...Array(ATTEMPTS + 2).fill(last)])
        : undefined;
    },
  },
  {
    name: 'an editor back after a conflict left waiting',
    law: 'editor return',
    history: {
      constructed: 'editors rejoin after a conflict without new content',
    },
    corrupt: (trace) =>
      withRequests(trace, observed<Request>(trace, 'request').slice(0, 1)),
  },
  {
    name: 'a stale answer taken as saved',
    law: 'editor return',
    history: { constructed: 'an editor stays through a stale answer' },
    corrupt: (trace) =>
      withRequests(trace, observed<Request>(trace, 'request').slice(0, 1)),
  },
  {
    name: 'no end save after a conflict while editing',
    law: 'prompt end save',
    history: {
      constructed: 'an editor stays through a conflict, then leaves',
    },
    // The opening's last editor leaves at 150 s.
    corrupt: (trace) =>
      withRequests(
        trace,
        observed<Request>(trace, 'request').filter(
          (request) =>
            request.at < 150_000 || request.at > 150_000 + END_SAVE_GAP
        )
      ),
  },
  {
    name: 'no end save when the last ticket lapses',
    law: 'prompt end save',
    history: { constructed: 'a meeting ends when the last ticket lapses' },
    corrupt: (trace) => withRequests(trace, []),
  },
  {
    name: 'a join hurries the request after an end save',
    law: 'request spacing',
    history: { constructed: 'an editor stays while another rejoins' },
    corrupt: (trace) => {
      const requests = observed<Request>(trace, 'request');
      if (requests.length < 2) return undefined;
      return withRequests(trace, [
        requests[0]!,
        { ...requests[1]!, at: requests[0]!.at + 2 * JOIN_SAVE_DELAY },
        ...requests.slice(2),
      ]);
    },
  },
  {
    name: 'an editor left waiting after a failure',
    law: 'editor return',
    history: { constructed: 'an editor stays while another rejoins' },
    corrupt: (trace) =>
      withRequests(trace, observed<Request>(trace, 'request').slice(0, 1)),
  },
  {
    name: 'an end save after a refused end save',
    law: 'conflict stop',
    history: { constructed: 'an end save conflicts after outage retries' },
    // The opening's editor joins at 181 s, after the refusal at 150 s.
    corrupt: (trace) => {
      const requests = observed<Request>(trace, 'request');
      const refused = requests.findIndex((request) => request.status === 409);
      if (refused < 0) return undefined;
      return withRequests(trace, [
        ...requests.slice(0, refused + 1),
        { ...requests[refused]!, at: requests[refused]!.at + 20_000 },
        ...requests.slice(refused + 1),
      ]);
    },
  },
  {
    name: 'a join hurries the request after a conflict',
    law: 'conflict hold',
    history: { constructed: 'an end save conflicts after outage retries' },
    corrupt: (trace) => {
      const requests = observed<Request>(trace, 'request');
      const refused = requests.findIndex((request) => request.status === 409);
      const next = requests[refused + 1];
      if (refused < 0 || !next) return undefined;
      return withRequests(trace, [
        ...requests.slice(0, refused + 1),
        { ...next, at: requests[refused]!.at + MINUTE },
        ...requests.slice(refused + 2),
      ]);
    },
  },
  {
    name: 'a socket kept open after its ticket lapsed',
    law: 'lapsed tickets',
    history: { constructed: 'a meeting ends when the last ticket lapses' },
    corrupt: (trace) =>
      appended(trace, 'open', { step: 2, at: 61_000, ids: [0] }),
  },
  {
    name: 'an alarm moved later',
    law: 'alarm writes',
    history: { constructed: 'a plain channel room' },
    corrupt: (trace) =>
      appended(trace, 'alarm', { step: 0, at: 2_000, before: 1_000 }),
  },
  {
    name: 'a plain channel room saving',
    law: 'only meeting documents save',
    history: { constructed: 'a plain channel room' },
    corrupt: (trace) =>
      withRequests(trace, [{ step: 2, at: 0, status: 503, content: 0 }]),
  },
  {
    name: 'an alarm re-armed in a loop',
    law: 'alarms make progress',
    history: { constructed: 'a plain channel room' },
    corrupt: (trace) =>
      appended(trace, 'alarms', { step: 2, ms: 30_000, runs: 81 }),
  },
  {
    name: 'a step that throws',
    law: 'no step fails',
    history: { constructed: 'a plain channel room' },
    corrupt: (trace) =>
      appended(trace, 'error', { step: 0, message: 'broken' }),
  },
];
