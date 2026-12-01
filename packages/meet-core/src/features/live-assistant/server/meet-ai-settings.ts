import 'server-only';
import type {
  MeetAiSettings,
  MeetAiSelectedModels,
} from '@tuturuuu/internal-api/meet-ai-settings';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { MEETING_APP } from '../../../runtime';
import {
  meetAiGateEnv,
  passesMeetAiOperatorControls,
} from '../../meeting-ai/server/workspace-gate';
import {
  authorizeMeetAiCreditSource,
  canAuthorizeRoomAiSettings,
  creditSourceUnavailable,
  meetAiSourceAuthority,
} from './meet-ai-credit-source';
import {
  meetAiBillingWorkspaceId,
  type MeetBillingWorkspaceId,
} from './mira-billing';

const preferredModel = z.string().min(1).max(160).nullable().optional();
const selectedModelSchema = z.strictObject({
  chat: preferredModel,
  summary: preferredModel,
  transcription_notes: preferredModel,
});
export const meetAiSettingsSchema = z.strictObject({
  creditSource: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('host_workspace') }),
    z.strictObject({ kind: z.literal('workspace_key') }),
    z.strictObject({ kind: z.literal('personal') }),
    z.strictObject({ kind: z.literal('workspace'), workspaceId: z.uuid() }),
  ]),
  models: selectedModelSchema,
});

export const meetAiSettingsUpdateSchema = meetAiSettingsSchema.partial();

export const defaultMeetAiSettings = {
  creditSource: { kind: 'host_workspace' },
  models: { chat: null, summary: null, transcription_notes: null },
} satisfies MeetAiSettings;

type Meeting = { id: string; ws_id: string; creator_id?: string };
type Payer = {
  workspaceId: MeetBillingWorkspaceId;
  models: MeetAiSelectedModels;
  authorizedBy?: string;
  sourceKind?: MeetAiSettings['creditSource']['kind'];
};

function schemaAbsent(code: string) {
  return code === '42P01' || code === 'PGRST202' || code === 'PGRST205';
}

export async function readRoomAiSettings(meetingId: string) {
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .from('meet_ai_room_settings')
    .select('credit_source, payer_ws_id, models, authorized_by')
    .eq('meeting_id', meetingId)
    .maybeSingle();
  if (error) {
    if (schemaAbsent(error.code)) return null;
    throw new Error('Meet AI settings lookup failed');
  }
  if (!data) return null;
  const settings = meetAiSettingsSchema.safeParse({
    creditSource:
      data.credit_source === 'workspace'
        ? { kind: 'workspace', workspaceId: data.payer_ws_id }
        : { kind: data.credit_source },
    models: data.models,
  });
  if (!settings.success)
    throw new MeetCallAccessError(
      503,
      'Meeting AI settings are temporarily unavailable',
      'temporary_error_retry'
    );
  return {
    settings: settings.data,
    payerWorkspaceId: data.payer_ws_id,
    authorizedBy: data.authorized_by,
  };
}

export async function writeRoomAiSettings(
  meetingId: string,
  settings: MeetAiSettings,
  workspaceId: string,
  authorizerId: string
) {
  const db = await createAdminClient({ noCookie: true });
  const { error } = await db
    .schema('private')
    .from('meet_ai_room_settings')
    .upsert({
      meeting_id: meetingId,
      credit_source: settings.creditSource.kind,
      payer_ws_id:
        settings.creditSource.kind === 'host_workspace' ? null : workspaceId,
      models: settings.models,
      authorized_by: authorizerId,
    });
  if (error)
    throw new MeetCallAccessError(
      503,
      'Meeting AI settings are temporarily unavailable',
      'temporary_error_retry'
    );
}

/** Tenant and settings authorizer are checked before using any delegated payer. */
async function readResolvedRoomAiPayer(
  meeting: Meeting,
  preloaded?: Awaited<ReturnType<typeof readRoomAiSettings>>
): Promise<Payer> {
  const workspaceId = meetAiBillingWorkspaceId(meeting);
  const selected =
    MEETING_APP === 'meet'
      ? preloaded === undefined
        ? await readRoomAiSettings(meeting.id)
        : preloaded
      : null;
  if (!selected) return { workspaceId, models: {} };
  let creatorId = meeting.creator_id;
  if (!creatorId) {
    const db = await createAdminClient({ noCookie: true });
    const { data, error } = await db
      .from('workspace_meetings')
      .select('creator_id')
      .eq('id', meeting.id)
      .eq('ws_id', workspaceId)
      .maybeSingle();
    if (error) throw new Error('Meeting host lookup failed');
    creatorId = data?.creator_id;
  }
  if (
    !creatorId ||
    !(await canAuthorizeRoomAiSettings(
      { creator_id: creatorId, ws_id: workspaceId },
      selected.authorizedBy
    ))
  )
    throw creditSourceUnavailable();
  if (selected.settings.creditSource.kind === 'host_workspace')
    return {
      workspaceId,
      models: selected.settings.models,
      authorizedBy: selected.authorizedBy,
      sourceKind: selected.settings.creditSource.kind,
    };

  const payer = await authorizeMeetAiCreditSource(
    selected.settings.creditSource,
    selected.authorizedBy,
    workspaceId,
    meetAiSourceAuthority
  );
  if (
    payer !== selected.payerWorkspaceId ||
    !passesMeetAiOperatorControls(payer, await meetAiGateEnv())
  )
    throw creditSourceUnavailable();
  return {
    workspaceId: meetAiBillingWorkspaceId({ ws_id: payer }),
    models: selected.settings.models,
    authorizedBy: selected.authorizedBy,
    sourceKind: selected.settings.creditSource.kind,
  };
}

export async function resolveRoomAiPayer(
  meeting: Meeting,
  preloaded?: Awaited<ReturnType<typeof readRoomAiSettings>>
) {
  const payer = await readResolvedRoomAiPayer(meeting, preloaded);
  return {
    ...payer,
    async revalidate() {
      const current = await readResolvedRoomAiPayer({
        id: meeting.id,
        ws_id: meeting.ws_id,
      });
      if (
        current.workspaceId !== payer.workspaceId ||
        current.authorizedBy !== payer.authorizedBy ||
        current.sourceKind !== payer.sourceKind
      )
        throw creditSourceUnavailable();
    },
  };
}
