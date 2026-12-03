import 'server-only';
import { resolveAiCredential } from '@tuturuuu/ai/routing';
import { meetAiCredentialContext } from './meet-ai-credential-context';

export async function meetWorkspaceKeyAvailable(workspaceId: string) {
  const { brokerPolicy, workspaceKeysEnabled, ...context } =
    await meetAiCredentialContext();
  if (!workspaceKeysEnabled) return false;
  const credential = await resolveAiCredential(
    {
      payerWsId: workspaceId,
      feature: 'meet_room_chat',
      provider: 'google',
      workspaceKeys: true,
    },
    brokerPolicy,
    context
  );
  return credential.ok && credential.source === 'workspace';
}
