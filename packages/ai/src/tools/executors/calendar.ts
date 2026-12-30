import type { TablesUpdate } from '@tuturuuu/types';
import {
  createShownEventsFilter,
  readShownEvents,
} from '@tuturuuu/utils/calendar-shown-events';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { aiErrorName } from '../../request-error-metadata';
import type { MiraToolContext } from '../mira-tools';
import { getWorkspaceContextWorkspaceId } from '../workspace-context';
import { executeCalendarAutomation } from './calendar-automation';
import {
  decryptEventsForTools,
  ENCRYPTION_UNAVAILABLE_MESSAGE,
  encryptEventFieldsForTools,
  isWorkspaceEncryptionUnavailableError,
  resolveWorkspaceKeyForTools,
} from './helpers/encryption';
import { resolveToolAdminClient } from './helpers/tool-admin-client';

const ENCRYPTED_EVENTS_WITHHELD_NOTICE =
  'Some events are encrypted and encryption is unavailable on this server right now, so their title, description and location are withheld.';

const EVENT_NOT_READ_MESSAGE =
  'The event could not be read. No event changes were saved.';

/** The refusal when the workspace has or shows no such event, else null. */
async function refuseUnlessShown(
  eventId: string,
  workspaceId: string,
  ctx: MiraToolContext
) {
  const { data: event, error } = await ctx.supabase
    .from('workspace_calendar_events')
    .select(
      'id, provider, external_calendar_id, google_calendar_id, scheduling_metadata'
    )
    .eq('id', eventId)
    .eq('ws_id', workspaceId)
    .maybeSingle();
  if (error) return { error: EVENT_NOT_READ_MESSAGE };
  try {
    const filterShown = createShownEventsFilter(
      () => resolveToolAdminClient(ctx),
      workspaceId
    );
    const shown = await filterShown(event ? [event] : []);
    return shown.length ? null : { error: 'Event not found' };
  } catch {
    return { error: EVENT_NOT_READ_MESSAGE };
  }
}

/** Encrypt event fields, or return a tool error when encryption is unavailable. */
async function encryptOrRefuse(
  fields: { title: string; description: string; location: string | null },
  workspaceId: string
) {
  try {
    return {
      encrypted: await encryptEventFieldsForTools(fields, workspaceId),
    };
  } catch (error) {
    if (isWorkspaceEncryptionUnavailableError(error))
      return { error: ENCRYPTION_UNAVAILABLE_MESSAGE };
    throw error;
  }
}

dayjs.extend(utc);
dayjs.extend(timezone);

export async function executeGetUpcomingEvents(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  const days = (args.num_days as number) || (args.days as number) || 7;
  const tz = ctx.timezone;
  const workspaceId = getWorkspaceContextWorkspaceId(ctx);

  // Build the query window in the user's timezone so "today" means their
  // full calendar day, not "from this UTC instant forward".
  let rangeStart: dayjs.Dayjs;
  let rangeEnd: dayjs.Dayjs;

  if (tz) {
    try {
      rangeStart = dayjs().tz(tz).startOf('day');
      rangeEnd = rangeStart.add(days, 'day').endOf('day');
    } catch (error) {
      console.warn('Invalid timezone, falling back to UTC', {
        errorName: aiErrorName(error),
      });
      rangeStart = dayjs.utc().startOf('day');
      rangeEnd = rangeStart.add(days, 'day').endOf('day');
    }
  } else {
    rangeStart = dayjs.utc().startOf('day');
    rangeEnd = rangeStart.add(days, 'day').endOf('day');
  }

  const { data: events, error } = await readShownEvents(
    () => resolveToolAdminClient(ctx),
    { limit: 50, wsId: workspaceId },
    (from, to) =>
      ctx.supabase
        .from('workspace_calendar_events')
        .select(
          'id, title, description, start_at, end_at, location, is_encrypted, locked, provider, external_calendar_id, google_calendar_id, scheduling_metadata'
        )
        .eq('ws_id', workspaceId)
        .gte('start_at', rangeStart.toISOString())
        .lte('start_at', rangeEnd.toISOString())
        .order('start_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
  );

  if (error) return { error: error.message };
  if (!events?.length) return { count: 0, events: [] };

  const decrypted = await decryptEventsForTools(events, workspaceId);
  const withheld = decrypted.some((e) => e.encryption_unavailable);

  // Format dates in the user's timezone so the model presents local times
  const formatInTz = (iso: string) => {
    if (!tz) return iso;
    try {
      return dayjs(iso).tz(tz).format('YYYY-MM-DDTHH:mm:ssZ');
    } catch {
      return iso;
    }
  };

  return {
    count: decrypted.length,
    timezone: tz ?? 'UTC',
    ...(withheld ? { notice: ENCRYPTED_EVENTS_WITHHELD_NOTICE } : {}),
    events: decrypted.map(
      (e: {
        id: string;
        title: string;
        description?: string;
        start_at: string;
        end_at: string;
        location: string | null;
        locked?: boolean | null;
        encryption_unavailable?: true;
      }) => ({
        id: e.id,
        title: e.encryption_unavailable ? null : e.title,
        description: e.description || null,
        start: formatInTz(e.start_at),
        end: formatInTz(e.end_at),
        location: e.location,
        locked: e.locked === true,
        ...(e.encryption_unavailable ? { encryptionUnavailable: true } : {}),
      })
    ),
  };
}

export async function executeCreateEvent(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  if (ctx.requestHeaders)
    return executeCalendarAutomation('create_event', args, ctx);
  if (
    args.source !== undefined ||
    args.locked !== undefined ||
    args.color !== undefined
  )
    return {
      error:
        'Provider destinations, colors and locks require an authenticated Chat or Calendar session. No event changes were saved.',
    };
  const workspaceId = getWorkspaceContextWorkspaceId(ctx);
  const title = args.title as string;
  const description = (args.description as string) ?? '';
  const location = (args.location as string) ?? null;

  // Convert standard ISO strings or casual strings into proper UTC timestamps
  // based on the provided timezone, assuming the LLM provides dates in the local timezone context.
  let startAt = args.startAt as string;
  let endAt = args.endAt as string;

  if (ctx.timezone) {
    try {
      // If the model gave an ISO string without Z, treat it as local to the timezone
      const startDayjs = startAt.includes('Z')
        ? dayjs(startAt)
        : dayjs.tz(startAt, ctx.timezone);
      const endDayjs = endAt.includes('Z')
        ? dayjs(endAt)
        : dayjs.tz(endAt, ctx.timezone);

      startAt = startDayjs.toISOString();
      endAt = endDayjs.toISOString();
    } catch (err) {
      console.warn(
        'Failed to parse timezone dates, falling back to basic parsing',
        { errorName: aiErrorName(err) }
      );
      // Fallback to basic Date parsing if timezone plugin fails
      startAt = new Date(args.startAt as string).toISOString();
      endAt = new Date(args.endAt as string).toISOString();
    }
  } else {
    startAt = new Date(args.startAt as string).toISOString();
    endAt = new Date(args.endAt as string).toISOString();
  }

  const prepared = await encryptOrRefuse(
    { title, description, location },
    workspaceId
  );
  if ('error' in prepared) return { error: prepared.error };
  const { encrypted } = prepared;

  const { data: event, error } = await ctx.supabase
    .from('workspace_calendar_events')
    .insert({
      title: encrypted.title,
      start_at: startAt,
      end_at: endAt,
      description: encrypted.description,
      location: encrypted.location,
      ws_id: workspaceId,
      is_encrypted: encrypted.is_encrypted,
    })
    .select('id, title, start_at, end_at')
    .single();

  if (error) return { error: error.message };

  return {
    success: true,
    message: `Event "${title}" created`,
    event: encrypted.is_encrypted
      ? { ...event, title, description, location }
      : event,
  };
}

export async function executeUpdateEvent(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  if (ctx.requestHeaders)
    return executeCalendarAutomation('update_event', args, ctx);
  if (
    args.source !== undefined ||
    args.locked !== undefined ||
    args.color !== undefined
  )
    return {
      error:
        'Provider destinations, colors and locks require an authenticated Chat or Calendar session. No event changes were saved.',
    };
  const workspaceId = getWorkspaceContextWorkspaceId(ctx);
  const eventId = args.eventId as string;
  const title = args.title as string | undefined;
  const description = args.description as string | undefined;
  const location = args.location as string | undefined;
  let startAt = args.startAt as string | undefined;
  let endAt = args.endAt as string | undefined;

  // Convert dates if provided
  if (startAt || endAt) {
    if (ctx.timezone) {
      try {
        if (startAt) {
          const startDayjs = startAt.includes('Z')
            ? dayjs(startAt)
            : dayjs.tz(startAt, ctx.timezone);
          startAt = startDayjs.toISOString();
        }
        if (endAt) {
          const endDayjs = endAt.includes('Z')
            ? dayjs(endAt)
            : dayjs.tz(endAt, ctx.timezone);
          endAt = endDayjs.toISOString();
        }
      } catch (err) {
        console.warn(
          'Failed to parse timezone dates for update, falling back',
          { errorName: aiErrorName(err) }
        );
        if (startAt) startAt = new Date(startAt).toISOString();
        if (endAt) endAt = new Date(endAt).toISOString();
      }
    } else {
      if (startAt) startAt = new Date(startAt).toISOString();
      if (endAt) endAt = new Date(endAt).toISOString();
    }
  }

  const refusal = await refuseUnlessShown(eventId, workspaceId, ctx);
  if (refusal) return refusal;

  const updates: TablesUpdate<'workspace_calendar_events'> = {};
  if (startAt) updates.start_at = startAt;
  if (endAt) updates.end_at = endAt;

  if (
    title !== undefined ||
    description !== undefined ||
    location !== undefined
  ) {
    const fieldsToEncrypt = {
      title: title ?? '', // Ensure fallback if undefined but we need to encrypt
      description: description ?? '',
      location: location ?? null,
    };

    // We only encrypt the fields that were actually provided to be updated,
    // but the helper expects the full object. We will merge carefully.
    const prepared = await encryptOrRefuse(fieldsToEncrypt, workspaceId);
    if ('error' in prepared) return { error: prepared.error };
    const { encrypted } = prepared;

    if (title !== undefined) updates.title = encrypted.title;
    if (description !== undefined) updates.description = encrypted.description;
    if (location !== undefined) updates.location = encrypted.location;
    updates.is_encrypted = encrypted.is_encrypted;
  }

  const { error } = await ctx.supabase
    .from('workspace_calendar_events')
    .update(updates)
    .eq('id', eventId)
    .eq('ws_id', workspaceId);

  if (error) return { error: error.message };

  return {
    success: true,
    message: `Event updated successfully`,
  };
}

export async function executeDeleteEvent(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  if (ctx.requestHeaders)
    return executeCalendarAutomation('delete_event', args, ctx);
  const workspaceId = getWorkspaceContextWorkspaceId(ctx);
  const eventId = args.eventId as string;

  const refusal = await refuseUnlessShown(eventId, workspaceId, ctx);
  if (refusal) return refusal;

  const { error } = await ctx.supabase
    .from('workspace_calendar_events')
    .delete()
    .eq('id', eventId)
    .eq('ws_id', workspaceId);

  if (error) return { error: error.message };

  return {
    success: true,
    message: `Event deleted successfully`,
  };
}

// ── E2EE Management ──

export async function executeCheckE2EEStatus(
  _args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  const workspaceId = getWorkspaceContextWorkspaceId(ctx);
  const keyState = await resolveWorkspaceKeyForTools(workspaceId);

  if (keyState.status === 'none') {
    return {
      enabled: false,
      hasKey: false,
      message:
        'Encryption is not enabled for this workspace. Calendar events are stored in plaintext.',
    };
  }

  if (keyState.status === 'unavailable') {
    return {
      enabled: true,
      hasKey: true,
      available: false,
      message:
        'Encryption is enabled for this workspace, but encryption is unavailable on this server right now. Encrypted events cannot be read or changed until it is restored.',
    };
  }

  const { count, error } = await ctx.supabase
    .from('workspace_calendar_events')
    .select('id', { count: 'exact', head: true })
    .eq('ws_id', workspaceId)
    .eq('is_encrypted', false);

  return {
    enabled: true,
    hasKey: true,
    unencryptedCount: error ? -1 : (count ?? 0),
    message:
      count && count > 0
        ? `Encryption is enabled but ${count} event(s) are still unencrypted.`
        : 'Encryption is enabled. All calendar events are encrypted.',
  };
}

export async function executeEnableE2EE(
  _args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  const workspaceId = getWorkspaceContextWorkspaceId(ctx);
  try {
    const {
      isEncryptionEnabled,
      getMasterKey,
      encryptWorkspaceKey,
      generateWorkspaceKey,
    } = await import('@tuturuuu/utils/encryption');

    if (!isEncryptionEnabled()) {
      return {
        success: false,
        error:
          'Encryption is not configured on this server. Please contact an administrator.',
      };
    }

    // Check if key already exists
    const keyState = await resolveWorkspaceKeyForTools(workspaceId);
    if (keyState.status === 'unavailable') {
      return {
        success: false,
        error:
          'Encryption could not be verified for this workspace right now. No changes were made.',
      };
    }
    if (keyState.status === 'available') {
      return {
        success: true,
        message: 'Encryption is already enabled for this workspace.',
        alreadyEnabled: true,
      };
    }

    const masterKey = getMasterKey();
    const newKey = generateWorkspaceKey();
    const encryptedKey = await encryptWorkspaceKey(newKey, masterKey);

    const { createAdminClient } =
      await import('@tuturuuu/supabase/next/server');
    const sbAdmin = await createAdminClient();

    const { error } = await sbAdmin.from('workspace_encryption_keys').insert({
      ws_id: workspaceId,
      encrypted_key: encryptedKey,
    } as never);

    if (error) return { success: false, error: error.message };

    return {
      success: true,
      message:
        'Encryption has been enabled. New calendar events will be encrypted automatically.',
    };
  } catch (err) {
    return {
      success: false,
      error: `Failed to enable encryption: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}
