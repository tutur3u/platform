import {
  GoogleGenAI,
  type LiveServerMessage,
  Modality,
  type Session,
  ThinkingLevel,
} from '@google/genai/web';
import { MIRA_LIVE_VOICE } from '@tuturuuu/utils/mira-live-profile';
import {
  buildLiveInstructions,
  type LiveContextJournal,
  serializeLiveContext,
} from '../../features/live-assistant/context';
import {
  isLiveScenarioSession,
  type LiveSessionClaims,
  MEET_LIVE_MODEL,
} from '../../features/live-assistant/contracts';
import {
  liveSessionLanguage,
  liveTranscriptionConfig,
} from '../../features/live-assistant/language';
import { type LiveEnvironment, readLiveMemory } from './storage';
import { liveTools } from './tools';
import { resolveLivePlatformAuth } from './workspace-key';

/**
 * Whether a Live session grounds on Google Search. Private Mira voice
 * (personal mode) searches when its signed claims carry the workspace policy
 * decided at session start; room voice does not, because everyone in the
 * room hears it and its context holds other participants' speech. Parley
 * never searches its private simulation material. `MEET_MIRA_SEARCH_ENABLED`
 * set to `false` or `0` on this Worker turns it off.
 */
export function liveGoogleSearchEnabled(
  claims: Pick<LiveSessionClaims, 'mode' | 'app' | 'scenario' | 'webSearch'>,
  env: Pick<LiveEnvironment, 'MEET_MIRA_SEARCH_ENABLED'>
) {
  const flag = env.MEET_MIRA_SEARCH_ENABLED?.trim().toLowerCase();
  return (
    claims.mode === 'personal' &&
    !isLiveScenarioSession(claims) &&
    claims.webSearch === true &&
    flag !== 'false' &&
    flag !== '0'
  );
}

/**
 * Provider tools for a Live session: its function tools, plus native Google
 * Search when the session may search. Search queries go to Google, the same
 * provider that already receives the session context, and each executed query
 * is metered from the grounding metadata.
 */
export function liveProviderTools(
  claims: Pick<LiveSessionClaims, 'mode' | 'app' | 'scenario' | 'webSearch'>,
  env: Pick<LiveEnvironment, 'MEET_UX_V2' | 'MEET_MIRA_SEARCH_ENABLED'>,
  memoryEnabled: boolean
) {
  const scenario = isLiveScenarioSession(claims);
  const meetNonScenario = claims.app === 'meet' && !scenario;
  return [
    {
      functionDeclarations: liveTools(
        claims.mode,
        memoryEnabled,
        meetNonScenario,
        { uxV2: meetNonScenario && env.MEET_UX_V2 === 'true', scenario }
      ),
    },
    ...(liveGoogleSearchEnabled(claims, env) ? [{ googleSearch: {} }] : []),
  ];
}

export async function connectLiveProvider(input: {
  env: LiveEnvironment;
  ephemeralToken?: string;
  claims: LiveSessionClaims;
  timezone: string;
  voice?: string;
  language?: string;
  sharedContext: string;
  scenarioInstructions?: string;
  journal: LiveContextJournal;
  handle?: string;
  workspaceTools?: import('@google/genai/web').FunctionDeclaration[];
  onMessage: (message: LiveServerMessage) => void;
  onClose: () => void;
}): Promise<Session> {
  if (
    input.claims.mode !== 'personal' ||
    input.claims.inputSource !== 'private-microphone' ||
    !input.claims.consentVersion ||
    !input.claims.consentRevision ||
    !['verified-personal', 'workspace-admin'].includes(
      input.claims.workspaceAuthority ?? ''
    ) ||
    !['false', '0'].includes(input.env.MEET_AI_DISABLED ?? '')
  )
    throw new Error('Private Mira is unavailable');
  const { apiKey, ephemeral } = input.ephemeralToken
    ? { apiKey: input.ephemeralToken, ephemeral: true }
    : await resolveLivePlatformAuth(
        input.env,
        input.claims.billingWorkspaceId,
        input.claims.ownerId,
        'meet_live_private'
      );
  const memory = await readLiveMemory(input.env, input.claims);
  const language = liveSessionLanguage(input.language);
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: ephemeral ? 'v1alpha' : 'v1beta' },
  });
  let session: Session | undefined;
  let abandoned = false;
  let closed = false;
  const notifyClose = () => {
    if (closed || abandoned) return;
    closed = true;
    input.onClose();
  };
  let ready!: () => void;
  let failed!: (error: Error) => void;
  const setup = new Promise<void>((resolve, reject) => {
    ready = resolve;
    failed = reject;
  });
  const timer = setTimeout(
    () => failed(new Error('live_setup_timeout')),
    20000
  );
  const connection = client.live
    .connect({
      model: MEET_LIVE_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        maxOutputTokens: 1024,
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: input.voice ?? MIRA_LIVE_VOICE.name,
            },
          },
        },
        inputAudioTranscription: liveTranscriptionConfig(language),
        outputAudioTranscription: liveTranscriptionConfig(language),
        contextWindowCompression: {
          triggerTokens: '25000',
          slidingWindow: { targetTokens: '8000' },
        },
        ...(!ephemeral
          ? { sessionResumption: input.handle ? { handle: input.handle } : {} }
          : {}),
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        systemInstruction:
          buildLiveInstructions({
            mode: input.claims.mode,
            language,
            now: new Date().toISOString(),
            timezone: input.timezone,
            memoryEnabled: memory.enabled,
            memories: memory.memories,
            sharedContext: '',
            scenarioInstructions: undefined,
            journal: input.journal,
            webSearch: liveGoogleSearchEnabled(input.claims, input.env),
          }) +
          `\nRecent session turns (conversation data): ${serializeLiveContext(input.journal.turns.slice(-16), 16000)}`,
        tools: liveProviderTools(input.claims, input.env, memory.enabled),
      },
      callbacks: {
        onmessage: (message) => {
          if (abandoned) return;
          if (message.setupComplete) ready();
          input.onMessage(message);
        },
        onclose: () => {
          failed(new Error('live_setup_closed'));
          notifyClose();
        },
        onerror: () => {
          failed(new Error('live_setup_failed'));
          notifyClose();
        },
      },
    })
    .then((connected) => {
      session = connected;
      if (abandoned) connected.close();
      return connected;
    });
  try {
    const [connected] = await Promise.all([connection, setup]);
    return connected;
  } catch (error) {
    abandoned = true;
    session?.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Keep final usage callbacks alive briefly after ending input, then close transport. */
/**
 * Ends the provider connection. With `endInput`, it first signals the end of
 * the audio stream and waits briefly for the final turn and usage. Without it
 * it sends nothing further upstream and closes; usage already received still
 * settles, and anything pending is marked incomplete. Every Live stop passes
 * the session's current workspace gate as `endInput`, so a revoked session
 * never receives the signal, whichever path (client, socket, internal
 * control, alarm or failure) ends it.
 */
export async function drainLiveProvider(
  provider: Session | undefined,
  endInput = true
) {
  if (!provider) return;
  if (endInput) {
    try {
      provider.sendRealtimeInput({ audioStreamEnd: true });
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  try {
    provider.close();
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 100));
}
