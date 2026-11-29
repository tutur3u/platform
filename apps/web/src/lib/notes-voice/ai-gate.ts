import 'server-only';

import {
  readStoredMeetAiWorkspaceAcceptance,
  meetAiWorkerEnv,
} from '@tuturuuu/meet-core/features/meeting-ai/server/workspace-gate';
import { passesMeetAiOperatorControls } from '@tuturuuu/realtime/meet';
import { NotesVoiceError } from './schema';

export async function assertNotesVoiceAiEnabled(wsId: string) {
  const controls = (await meetAiWorkerEnv()) ?? process.env;
  if (
    !passesMeetAiOperatorControls(wsId, controls) ||
    (await readStoredMeetAiWorkspaceAcceptance(wsId)) !== 'accepted'
  )
    throw new NotesVoiceError(403, 'notes_voice_ai_disabled');
}
