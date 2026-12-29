// Matches apps/mobile/lib/features/dashboard/view/home_sections.dart

import { getZonedParts } from '../shared/zonedTime';
import type {
  DashboardGreetingKey,
  DashboardGreetingPeriod,
  DashboardProfileIdentity,
} from './types';

export interface GreetingNameInput {
  readonly actorId: string | null;
  readonly profile: DashboardProfileIdentity | null;
  readonly metadataDisplayName?: unknown;
  readonly metadataFullName?: unknown;
}

/**
 * Resolves the first whitespace-delimited word from the first non-blank name in
 * strict priority order:
 * 1. profile.displayName (only when `actorId !== null && profile.id === actorId`)
 * 2. profile.fullName (same actor guard)
 * 3. userMetadata['display_name']
 * 4. userMetadata['full_name']
 */
export function resolveGreetingFirstName(
  input: GreetingNameInput
): string | null {
  const profileMatchesActor =
    input.actorId !== null &&
    input.profile !== null &&
    input.profile.id === input.actorId;

  const candidates: readonly unknown[] = [
    profileMatchesActor ? input.profile.displayName : null,
    profileMatchesActor ? input.profile.fullName : null,
    input.metadataDisplayName ?? null,
    input.metadataFullName ?? null,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (trimmed.length === 0) continue;
    const firstWord = trimmed.split(/\s+/)[0];
    if (firstWord !== undefined && firstWord.length > 0) {
      return firstWord;
    }
  }

  return null;
}

export interface DashboardGreetingResult {
  readonly period: DashboardGreetingPeriod;
  readonly key: DashboardGreetingKey;
  readonly name: string | null;
}

/**
 * Resolves the time-of-day greeting translation key and optional first name
 * using the wall-clock hour of `now` in `timeZone`:
 * - 0..11: morning
 * - 12..17: afternoon
 * - 18..23: evening
 */
export function resolveDashboardGreeting(
  input: GreetingNameInput & {
    readonly now: Date;
    readonly timeZone: string;
  }
): DashboardGreetingResult {
  const { hour } = getZonedParts(input.now, input.timeZone);
  const name = resolveGreetingFirstName(input);

  if (hour < 12) {
    return {
      period: 'morning',
      key: name === null ? 'homeGreetingMorning' : 'homeGreetingMorningNamed',
      name,
    };
  }
  if (hour < 18) {
    return {
      period: 'afternoon',
      key:
        name === null ? 'homeGreetingAfternoon' : 'homeGreetingAfternoonNamed',
      name,
    };
  }
  return {
    period: 'evening',
    key: name === null ? 'homeGreetingEvening' : 'homeGreetingEveningNamed',
    name,
  };
}
