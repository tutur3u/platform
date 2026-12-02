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
 * Provider tools for a private Live session. It has no native Google Search:
 * Live picks its own search queries from everything in the session, including
 * room polls, shared notes and code it can read here, so no query could pass
 * the Meet web-search guard. Web search stays in Mira chat, where every query
 * is the requester's explicit question checked by that guard.
 */
export function liveProviderTools(
  claims: Pick<LiveSessionClaims, 'mode' | 'app'>,
  env: Pick<LiveEnvironment, 'MEET_UX_V2'>,
  memoryEnabled: boolean
) {
  return [
    {
      functionDeclarations: liveTools(
        claims.mode,
        memoryEnabled,
        claims.app === 'meet',
        { uxV2: claims.app === 'meet' && env.MEET_UX_V2 === 'true' }
      ),
    },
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
