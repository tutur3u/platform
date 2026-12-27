import {
  CHOICES,
  type Choice,
  type Choices,
} from '../../shared/notices/calls.ts';
import { putAccountAt, readAccountAt, type Web } from '../account-web.ts';

/** The one address that this part of the app asks. */
const PATH = '/api/v1/notifications/account-preferences';

/** Only yes and no for the choices of the list come out of an answer. */
export async function readAccount(web: Web): Promise<Choices> {
  const answer = await readAccountAt(web, PATH);
  const { preferences } = (answer ?? {}) as { preferences?: unknown };
  if (!Array.isArray(preferences)) throw new Error('Not an answer');
  const stored = new Map<string, boolean>();
  for (const row of preferences as (Record<string, unknown> | null)[])
    if (typeof row?.enabled === 'boolean')
      stored.set(`${row.event_type}/${row.channel}`, row.enabled);
  // Everything comes until the person says no.
  return Object.fromEntries(
    CHOICES.map((choice) => [choice, stored.get(choice) ?? true])
  ) as Choices;
}

export async function writeAccount(
  web: Web,
  choice: Choice,
  enabled: boolean
): Promise<void> {
  const [eventType, channel] = choice.split('/');
  await putAccountAt(web, PATH, {
    preferences: [{ eventType, channel, enabled }],
  });
}
