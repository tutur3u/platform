import { beforeEach, expect, it, vi } from 'vitest';
import type { LiveSessionClaims } from '../../features/live-assistant/contracts';
import { type LiveBillingState, settleLiveBilling } from './billing';
import type { LiveEnvironment } from './storage';
import { EMPTY_GEMINI_LIVE_USAGE } from './usage';

const database = vi.hoisted(() => vi.fn());
vi.mock('./storage', () => ({ liveDatabase: database }));

const env = {} as LiveEnvironment;
const claims = { ownerId: crypto.randomUUID() } as LiveSessionClaims;
const usage = { ...EMPTY_GEMINI_LIVE_USAGE, outputAudioTokens: 40 };
const state = (incomplete: boolean): LiveBillingState => ({
  id: crypto.randomUUID(),
  sequence: 2,
  usage,
  costUsd: 0,
  incomplete,
});
const sentUsage = () => database.mock.calls[0]?.[2]?.body?.p_usage;

beforeEach(() => {
  database.mockReset();
  database.mockResolvedValue([{ success: true, closed: true }]);
});

it('sends a usage coverage gap to the settlement that records usage', async () => {
  await settleLiveBilling(env, claims, state(true), true);
  expect(sentUsage()).toEqual({ ...usage, incomplete: true });
});

it('sends complete usage unchanged', async () => {
  await settleLiveBilling(env, claims, state(false), true);
  expect(sentUsage()).toEqual(usage);
  expect(sentUsage()).not.toHaveProperty('incomplete');
});
