import {
  meetAiTaskClasses,
  type MeetAiSettings,
  type MeetAiSettingsResponse,
  type MeetAiTaskClass,
} from '@tuturuuu/internal-api/meet-ai-settings';
import { MeetCallAccessError } from '../../../../../features/call/lib/call-access';
import { roomRoute } from '../../../../../features/call/server/room-service';
import {
  authorizeMeetAiCreditSource,
  canAuthorizeRoomAiSettings,
  creditSourceUnavailable,
  listMeetAiCreditWorkspaces,
  meetAiSourceAuthority,
} from '../../../../../features/live-assistant/server/meet-ai-credit-source';
import {
  eligibleMeetAiModels,
  readMeetAiPlanModels,
} from '../../../../../features/live-assistant/server/meet-ai-model-choice';
import {
  defaultMeetAiSettings,
  meetAiSettingsUpdateSchema,
  readRoomAiSettings,
  resolveRoomAiPayer,
  writeRoomAiSettings,
} from '../../../../../features/live-assistant/server/meet-ai-settings';
import { meetWorkspaceKeyAvailable } from '../../../../../features/live-assistant/server/meet-workspace-key';
import {
  meetAiGateEnv,
  passesMeetAiOperatorControls,
} from '../../../../../features/meeting-ai/server/workspace-gate';

type Params = { params: Promise<{ meetingId: string }> };

function settingsResponse(
  settings: MeetAiSettings = defaultMeetAiSettings
): MeetAiSettingsResponse {
  return {
    canManage: false,
    creditSource: settings.creditSource,
    creditWorkspaces: [],
    models: { ...defaultMeetAiSettings.models, ...settings.models },
    eligibleModels: { chat: [], summary: [], transcription_notes: [] },
  };
}

async function eligibleModels(workspaceId: string) {
  const models = await readMeetAiPlanModels(workspaceId);
  const options = (task: MeetAiTaskClass) =>
    eligibleMeetAiModels(models, task).map(({ id, name }) => ({
      id,
      label: name,
    }));
  return {
    chat: options('chat'),
    summary: options('summary'),
    transcription_notes: options('transcription_notes'),
  };
}

async function manageSettings(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return roomRoute(
    request,
    meetingId,
    async (access) => {
      const { meeting, user } = access;
      const update = request.method === 'PATCH';
      const canManage = await canAuthorizeRoomAiSettings(meeting, user.id);
      if (!canManage) {
        if (update)
          throw new MeetCallAccessError(
            403,
            'Meeting AI settings are unavailable'
          );
        return settingsResponse();
      }
      const env = await meetAiGateEnv();
      if (!passesMeetAiOperatorControls(meeting.ws_id, env))
        throw new MeetCallAccessError(
          403,
          'Meeting AI is disabled',
          'operator_disabled'
        );

      const current = await readRoomAiSettings(meetingId);
      const settings = current?.settings ?? defaultMeetAiSettings;
      const creditWorkspaces = await listMeetAiCreditWorkspaces(
        user.id,
        meeting.ws_id
      );
      const workspaceKeyAvailable = await meetWorkspaceKeyAvailable(
        meeting.ws_id
      );
      if (!update) {
        const response = {
          ...settingsResponse(settings),
          canManage,
          workspaceKeyAvailable,
          creditWorkspaces,
        };
        try {
          const payer = await resolveRoomAiPayer(meeting, current);
          const viewerPayer = await authorizeMeetAiCreditSource(
            settings.creditSource,
            user.id,
            meeting.ws_id,
            meetAiSourceAuthority
          );
          if (viewerPayer !== payer.workspaceId)
            throw creditSourceUnavailable();
          return {
            ...response,
            eligibleModels: await eligibleModels(payer.workspaceId),
          };
        } catch (cause) {
          if (
            !(cause instanceof MeetCallAccessError) ||
            cause.code !== 'credit_source_revoked'
          )
            throw cause;
          return {
            ...settingsResponse(),
            canManage,
            creditWorkspaces,
            refusal: {
              code: 'credit_source_revoked',
              fix: 'switch_credit_source',
            },
          } satisfies MeetAiSettingsResponse;
        }
      }

      const changes = meetAiSettingsUpdateSchema.parse(await request.json());
      const next = {
        creditSource: changes.creditSource ?? settings.creditSource,
        models: {
          ...(changes.creditSource ? {} : settings.models),
          ...changes.models,
        },
      };
      if (next.creditSource.kind === 'workspace_key' && !workspaceKeyAvailable)
        throw creditSourceUnavailable();
      const payer = await authorizeMeetAiCreditSource(
        next.creditSource,
        user.id,
        meeting.ws_id,
        meetAiSourceAuthority
      );
      if (
        !passesMeetAiOperatorControls(payer, env) ||
        (!changes.creditSource &&
          current?.payerWorkspaceId &&
          current.payerWorkspaceId !== payer)
      )
        throw creditSourceUnavailable();
      const models = await eligibleModels(payer);
      for (const task of meetAiTaskClasses) {
        const model = next.models[task];
        if (model && !models[task].some(({ id }) => id === model)) {
          const error = new MeetCallAccessError(
            402,
            'The selected model is not available for this task and plan',
            'model_not_on_plan'
          );
          error.meetAiPayerWorkspaceId = payer;
          throw error;
        }
      }
      await writeRoomAiSettings(meetingId, next, payer, user.id);
      return {
        ...settingsResponse(next),
        canManage,
        workspaceKeyAvailable,
        creditWorkspaces,
        eligibleModels: models,
      } satisfies MeetAiSettingsResponse;
    },
    { aiRefusals: true }
  );
}

export const GET = manageSettings;
export const PATCH = manageSettings;
