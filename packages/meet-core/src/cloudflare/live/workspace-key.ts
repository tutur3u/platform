import type {
  MeetAiProviderBrokerBinding,
  MeetLiveKeyInput,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { liveDatabase, type LiveEnvironment } from './storage';

export const WORKSPACE_KEY_LIVE_MAX_MS = 5 * 60_000;
export const WORKSPACE_KEY_STOP = 'workspace_key_unavailable';

export type LiveWorkspaceKey = {
  keyRef: string;
  expiresAt: number;
  started?: true;
};

export async function readLiveWorkspaceKeyRef(
  broker: MeetAiProviderBrokerBinding | undefined,
  wsId: string
) {
  try {
    const result = await broker?.resolveAiProvider({
      wsId,
      group: 'meet',
      provider: 'google',
      workspaceKeys: true,
    });
    if (result?.status !== 'ok') return;
    // The strict broker registry refuses every key, the workspace's
    // included, while the platform provider is unconfigured or unavailable.
    const platform = result.resolution.platform?.state;
    if (platform !== 'active' && platform !== 'unmanaged') return;
    const key = result.resolution.workspace;
    return key?.status === 'active' ? key.keyRef : undefined;
  } catch {
    return;
  }
}

export async function requireLiveWorkspaceKey(
  env: LiveEnvironment,
  meetingId: string,
  workspaceId: string,
  keyRef: string
) {
  const [current, selection] = await Promise.all([
    readLiveWorkspaceKeyRef(env.AI_PROVIDER_BROKER, workspaceId),
    liveDatabase<Array<{ credit_source: string }>>(
      env,
      `meet_ai_room_settings?meeting_id=eq.${encodeURIComponent(meetingId)}&payer_ws_id=eq.${encodeURIComponent(workspaceId)}&select=credit_source&limit=1`,
      { schema: 'private' }
    ),
  ]);
  if (current !== keyRef || selection[0]?.credit_source !== 'workspace_key')
    throw new Error(WORKSPACE_KEY_STOP);
}

export async function mintLiveWorkspaceToken(
  broker: MeetAiProviderBrokerBinding | undefined,
  input: MeetLiveKeyInput
) {
  const minted = await broker?.mintMeetLiveKeyToken(input);
  if (minted?.status !== 'ok') throw new Error(WORKSPACE_KEY_STOP);
  return minted.token;
}
