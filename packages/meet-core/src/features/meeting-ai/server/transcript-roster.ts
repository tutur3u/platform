import 'server-only';
import {
  hasTranscriptSpeech,
  readTranscriptSegments,
  readTranscriptSpeaker,
  transcriptSpeakerIdentity,
  transcriptSpeakers,
} from '@tuturuuu/ai/meetings/transcript';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { MeetAiError } from './access';

/** The accounts attributed in saved chunks; erased sources carry none. */
export function transcriptSourceAccounts(
  chunks: ReadonlyArray<{ usage: unknown }>
) {
  return [
    ...new Set(
      chunks.flatMap((chunk) =>
        transcriptSpeakers(chunk.usage).flatMap((speaker) => {
          const identity = transcriptSpeakerIdentity(speaker);
          return 'accountId' in identity ? [identity.accountId] : [];
        })
      )
    ),
  ];
}

/** Prompt line for notes that leave out speech with no checkable speaker. */
export const OMITTED_SPEECH_LINE =
  '[Some speech is left out because its speaker could not be confirmed.]\n';

type SavedChunk = {
  transcript: string | null;
  usage: unknown;
};

const accountAttributed = (speaker: unknown) =>
  !!speaker && typeof speaker === 'object' && 'accountId' in speaker;

/**
 * The saved chunks reduced to what notes may send: speech attributed to an
 * account, plus non-speech markers. A segment or chunk whose speaker is only a
 * device selector, or historical mixed speech with no speaker, is left out,
 * because no consent can be checked for it. `sources` are exactly the accounts
 * of what is kept, so the room check and the prompt cover the same speech;
 * `omitted` says whether any speech was left out.
 */
export function consentCheckedTranscript<T extends SavedChunk>(
  chunks: readonly T[]
) {
  let omitted = false;
  const kept = chunks.flatMap((chunk): T[] => {
    // A fully erased chunk reads as one erased segment and sends nothing.
    const segments = readTranscriptSegments(chunk.usage);
    if (segments.length) {
      const attributed = segments.filter(
        (segment) => 'erased' in segment || accountAttributed(segment.speaker)
      );
      if (
        segments.some(
          (segment) =>
            !attributed.includes(segment) &&
            hasTranscriptSpeech({
              transcript: 'erased' in segment ? null : segment.transcript,
              usage: null,
            })
        )
      )
        omitted = true;
      if (!attributed.some((segment) => !('erased' in segment))) return [];
      return [
        {
          ...chunk,
          usage: { ...(chunk.usage as object), segments: attributed },
        },
      ];
    }
    if (!hasTranscriptSpeech(chunk)) return [chunk];
    if (accountAttributed(readTranscriptSpeaker(chunk.usage))) return [chunk];
    omitted = true;
    return [];
  });
  return {
    chunks: kept,
    sources: transcriptSourceAccounts(kept),
    speech: kept.some(hasTranscriptSpeech),
    omitted,
  };
}

/** Resolve only surviving source identities against current profiles, never stored names. */
export async function readTranscriptRoster(
  db: TypedSupabaseClient,
  chunks: ReadonlyArray<{ usage: unknown }>
): Promise<Map<string, string>> {
  const ids = transcriptSourceAccounts(chunks);
  const roster = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const profiles = await db
      .from('users')
      .select('id, display_name')
      .in('id', ids.slice(offset, offset + 100));
    if (profiles.error)
      throw new MeetAiError(503, 'Transcript roster unavailable');
    for (const profile of profiles.data) {
      const name = profile.display_name?.trim();
      roster.set(
        profile.id,
        name && !/\S+@\S+/.test(name) ? name : 'Participant'
      );
    }
  }
  return roster;
}
