import type { SupabaseClient } from '@tuturuuu/supabase';
import type { PermissionId } from '@tuturuuu/types';
import { readShownEvents } from '@tuturuuu/utils/calendar-shown-events';
import { hideWalletBalances } from '@tuturuuu/utils/finance/hidden-balances';
import { canReadWorkspaceTasks } from '@tuturuuu/utils/workspace-task-read-access';
import type { MiraSoulConfig } from '../chat/mira-system-instruction';
import { buildAiMemoryContext, resolveAiMemoryScope } from '../memory';
import { aiErrorName } from '../request-error-metadata';
import { resolveMiraContextNeeds } from './context-builder-policy';
import { decryptEventsForTools } from './executors/helpers/encryption';
import { resolveToolAdminClient } from './executors/helpers/tool-admin-client';

export {
  type MiraContextNeeds,
  type MiraOptionalContextSection,
  resolveMiraContextNeeds,
} from './context-builder-policy';

/**
 * Token budget for context injection (~4K tokens ≈ 16K chars).
 * Each section is capped individually so one large section can't starve others.
 */
const MAX_CONTEXT_CHARS = 16_000;
const SECTION_CHAR_LIMITS = {
  soul: 2000,
  tasks: 4000,
  calendar: 3000,
  finance: 2000,
  memories: 3000,
  meta: 500,
} as const;

type ContextOptions = {
  userId: string;
  wsId: string;
  supabase: SupabaseClient;
  timezone?: string;
  withoutPermission?: (permission: PermissionId) => boolean;
  /**
   * Text of the user's latest message. When present, task, calendar, finance
   * and memory context load only when the turn plausibly needs them (see
   * `resolveMiraContextNeeds`). When absent, as for a Live session prompt that
   * serves many turns, every authorized section loads.
   */
  latestUserMessage?: string | null;
};

/** Wall-clock duration of one context stage, for Server-Timing. */
export type MiraContextStageTiming = { name: string; ms: number };

export type MiraContextResult = {
  /** Combined context string for injection into the prompt. */
  contextString: string;
  /** Raw soul data for use in buildMiraSystemInstruction. */
  soul: MiraSoulConfig | null;
  /** True when no soul config row exists (brand-new user). */
  isFirstInteraction: boolean;
  /** Durations of the stages that ran, ending with `total`. */
  timings: MiraContextStageTiming[];
};

async function timeStage<T>(
  timings: MiraContextStageTiming[],
  name: string,
  run: () => PromiseLike<T>
): Promise<T> {
  const startedAt = performance.now();
  const result = await run();
  timings.push({ name, ms: elapsedMs(startedAt) });
  return result;
}

function elapsedMs(startedAt: number): number {
  return Math.round((performance.now() - startedAt) * 10) / 10;
}

const SKIPPED = Promise.resolve({ data: null, error: null });

/**
 * Builds a dynamic context string injected into Mira's system prompt.
 * Every needed source is fetched concurrently; sections the turn does not
 * need are skipped without any query, embedding or metering.
 *
 * Returns the context string alongside the raw soul config so the
 * caller can pass it to `buildMiraSystemInstruction()`.
 */
export async function buildMiraContext(
  opts: ContextOptions
): Promise<MiraContextResult> {
  const builderStartedAt = performance.now();
  const {
    userId,
    wsId,
    supabase,
    timezone = 'UTC',
    withoutPermission,
    latestUserMessage,
  } = opts;
  const canReadCalendar = !withoutPermission?.('manage_calendar');
  const canReadFinance = !withoutPermission?.('manage_finance');
  const needs = resolveMiraContextNeeds(latestUserMessage);
  const loadCalendar = canReadCalendar && needs.calendar;
  const loadFinance = canReadFinance && needs.finance;
  let now = new Date();
  try {
    // If a valid timezone is provided, try to shift our "now" perspective
    // to match the local calendar day for better "today" logic
    const tzDateStr = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(now);

    // Parse the output back (MM/DD/YYYY, HH:mm:ss) to create a local-time equivalent Date
    const [datePart, timePart] = tzDateStr.split(', ');
    const [month, day, year] = datePart!.split('/');
    const [hour, min, sec] = timePart!.split(':');
    if (year && month && day && hour && min && sec) {
      now = new Date(
        parseInt(year, 10),
        parseInt(month, 10) - 1,
        parseInt(day, 10),
        parseInt(hour, 10),
        parseInt(min, 10),
        parseInt(sec, 10)
      );
    }
  } catch (err) {
    console.warn(
      'Failed to parse timezone for context builder, falling back to UTC',
      { errorName: aiErrorName(err) }
    );
  }

  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(now);
  todayEnd.setHours(23, 59, 59, 999);
  const weekAhead = new Date(now);
  weekAhead.setDate(weekAhead.getDate() + 7);

  const timings: MiraContextStageTiming[] = [];

  // Fetch every needed context source concurrently
  const [
    soulResult,
    tasksResult,
    calendarResult,
    walletsResult,
    memoriesResult,
  ] = await Promise.all([
    // Soul config: identity and explicit boundaries load on every turn
    timeStage(timings, 'soul', () =>
      supabase
        .from('mira_soul')
        .select('name, tone, personality, boundaries, vibe, chat_tone')
        .eq('user_id', userId)
        .maybeSingle()
    ),

    // Tasks: overdue + due today (via RPC). The caller's client may be the
    // service role, which skips the RPC's own workspace check, so the
    // workspace task-read rule is checked first.
    needs.tasks
      ? timeStage(timings, 'tasks', async () =>
          (await canReadWorkspaceTasks(supabase, userId, wsId))
            ? supabase.rpc('get_user_accessible_tasks', {
                p_user_id: userId,
                p_ws_id: wsId,
                p_include_deleted: false,
                p_list_statuses: ['not_started', 'active'],
              })
            : { data: null, error: null }
        )
      : SKIPPED,

    // Calendar: next 7 days
    loadCalendar
      ? timeStage(timings, 'calendar', async () => {
          const { data } = await readShownEvents(
            () => resolveToolAdminClient({}),
            { limit: 15, wsId },
            (from, to) =>
              supabase
                .from('workspace_calendar_events')
                .select(
                  'id, title, start_at, end_at, location, is_encrypted, provider, external_calendar_id, google_calendar_id, scheduling_metadata'
                )
                .eq('ws_id', wsId)
                .gte('start_at', now.toISOString())
                .lte('start_at', weekAhead.toISOString())
                .order('start_at', { ascending: true })
                .order('id', { ascending: true })
                .range(from, to)
          );
          return { data: await decryptEventsForTools(data ?? [], wsId) };
        })
      : SKIPPED,

    // Wallets with balances
    loadFinance
      ? timeStage(timings, 'finance', async () => {
          const { data } = await supabase
            .schema('private')
            .from('workspace_wallets')
            .select('id, name, currency, balance')
            .eq('ws_id', wsId)
            .limit(10);
          const permissions = withoutPermission && { withoutPermission };
          return {
            // Without knowing which balances are hidden, there are no wallets.
            data: await hideWalletBalances(
              { permissions, sbAdmin: supabase },
              data ?? []
            ).catch(() => null),
          };
        })
      : SKIPPED,

    // Mira AI memories, scoped to the current user + workspace. The memory
    // service applies consent settings and embedding metering when it runs.
    needs.memories
      ? timeStage(timings, 'memories', () =>
          buildAiMemoryContext({
            limit: 15,
            scope: resolveAiMemoryScope({
              customId: `mira-context-${wsId}`,
              product: 'mira',
              source: 'mira_context',
              surface: 'mira_context',
              userId,
              wsId,
            }),
          }).then((context) => ({ data: context, error: null }))
        )
      : SKIPPED,
  ]);

  const sections: string[] = [];

  // ── Soul / Personality ──
  const soul = soulResult.data;
  if (soul) {
    const soulLines = [`Your name is ${soul.name || 'Mira'}.`];
    if (soul.tone) soulLines.push(`Tone: ${soul.tone}.`);
    if (soul.personality) soulLines.push(`Personality: ${soul.personality}`);
    if (soul.boundaries) soulLines.push(`Boundaries: ${soul.boundaries}`);
    if (soul.vibe) soulLines.push(`Vibe: ${soul.vibe}`);
    if (soul.chat_tone) soulLines.push(`Chat tone: ${soul.chat_tone}.`);

    sections.push(
      truncateSection(
        `## Your Identity\n${soulLines.join('\n')}`,
        SECTION_CHAR_LIMITS.soul
      )
    );
  }

  // ── Meta ──
  const formatterOptions: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
    timeZoneName: 'short',
  };

  let timeStr = now.toISOString();
  let dateStr = now.toLocaleDateString('en-US');

  try {
    // Re-use real current time for the literal string output so it shows actual timezone
    const realNow = new Date();
    timeStr = realNow.toLocaleString('en-US', formatterOptions);
    dateStr = realNow.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: timezone,
    });
  } catch (_) {
    // Ignore formatting errors
  }

  const metaLines = [
    `Current time: ${timeStr} (${timezone})`,
    `Today: ${dateStr}`,
  ];
  sections.push(
    truncateSection(
      `## Context\n${metaLines.join('\n')}`,
      SECTION_CHAR_LIMITS.meta
    )
  );

  // ── Tasks ──
  type RpcTask = {
    task_id: string;
    task_name: string;
    task_priority: string | null;
    task_end_date: string | null;
    task_completed_at: string | null;
    task_closed_at: string | null;
  };

  const allTasks = (tasksResult.data || []) as RpcTask[];
  const activeTasks = allTasks.filter(
    (t) => !t.task_completed_at && !t.task_closed_at
  );

  const overdueTasks = activeTasks
    .filter((t) => t.task_end_date && t.task_end_date < now.toISOString())
    .slice(0, 10);

  const todayTasks = activeTasks
    .filter(
      (t) =>
        t.task_end_date &&
        t.task_end_date >= todayStart.toISOString() &&
        t.task_end_date <= todayEnd.toISOString()
    )
    .slice(0, 10);

  const upcomingTasks = activeTasks
    .filter(
      (t) =>
        t.task_end_date &&
        t.task_end_date > todayEnd.toISOString() &&
        t.task_end_date <= weekAhead.toISOString()
    )
    .slice(0, 5);

  if (overdueTasks.length || todayTasks.length || upcomingTasks.length) {
    const taskLines: string[] = [`Total active tasks: ${activeTasks.length}`];

    if (overdueTasks.length) {
      taskLines.push(`\nOverdue (${overdueTasks.length}):`);
      for (const t of overdueTasks) {
        taskLines.push(
          `- ${t.task_name}${t.task_priority ? ` [${t.task_priority}]` : ''} (due ${t.task_end_date})`
        );
      }
    }

    if (todayTasks.length) {
      taskLines.push(`\nDue today (${todayTasks.length}):`);
      for (const t of todayTasks) {
        taskLines.push(
          `- ${t.task_name}${t.task_priority ? ` [${t.task_priority}]` : ''}`
        );
      }
    }

    if (upcomingTasks.length) {
      taskLines.push(`\nUpcoming this week (${upcomingTasks.length}):`);
      for (const t of upcomingTasks) {
        taskLines.push(`- ${t.task_name} (due ${t.task_end_date})`);
      }
    }

    sections.push(
      truncateSection(
        `## Tasks\n${taskLines.join('\n')}`,
        SECTION_CHAR_LIMITS.tasks
      )
    );
  }

  // ── Calendar ──
  const events = calendarResult.data;
  if (events?.length) {
    const eventLines: string[] = [];
    for (const e of events) {
      const start = new Date(e.start_at);
      const end = new Date(e.end_at);

      let dateStr: string, timeStr: string;
      try {
        dateStr = start.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          timeZone: timezone,
        });
        timeStr = `${start.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: timezone })}–${end.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: timezone })}`;
      } catch (_) {
        dateStr = start.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        });
        timeStr = `${start.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}–${end.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;
      }
      // An event whose text cannot be read still blocks its time.
      if (e.encryption_unavailable) {
        eventLines.push(`- ${dateStr} ${timeStr}: busy`);
        continue;
      }
      const loc = e.location ? ` @ ${e.location}` : '';
      eventLines.push(`- ${dateStr} ${timeStr}: ${e.title}${loc}`);
    }

    sections.push(
      truncateSection(
        `## Calendar (next 7 days)\n${eventLines.join('\n')}`,
        SECTION_CHAR_LIMITS.calendar
      )
    );
  }

  // ── Finance ──
  const wallets = walletsResult.data;
  if (wallets?.length) {
    const walletLines = wallets.map((w) =>
      w.is_balance_hidden
        ? `- ${w.name || 'Wallet'}: balance hidden from this user, ${w.currency}`
        : `- ${w.name || 'Wallet'}: ${w.balance ?? 0} ${w.currency}`
    );

    sections.push(
      truncateSection(
        `## Wallets\n${walletLines.join('\n')}`,
        SECTION_CHAR_LIMITS.finance
      )
    );
  }

  // ── Memories ──
  const memories = memoriesResult.data?.trim();
  if (memories) {
    sections.push(truncateSection(memories, SECTION_CHAR_LIMITS.memories));
  }

  // ── Deferred ── so an absent section never reads as "nothing exists"
  const deferred = [
    !needs.tasks && 'tasks',
    canReadCalendar && !needs.calendar && 'calendar events',
    canReadFinance && !needs.finance && 'wallets',
    !needs.memories && 'saved memories (use recall)',
  ].filter(Boolean);
  if (deferred.length) {
    sections.push(
      `## Not Preloaded\n${deferred.join(', ')}. Fetch with tools when the request needs them.`
    );
  }

  // Combine all sections, respecting total budget
  let combined = sections.join('\n\n');
  if (combined.length > MAX_CONTEXT_CHARS) {
    combined = `${combined.slice(0, MAX_CONTEXT_CHARS)}\n[context truncated]`;
  }

  return {
    contextString: combined,
    soul: soul
      ? {
          name: soul.name ?? undefined,
          tone: soul.tone,
          personality: soul.personality,
          boundaries: soul.boundaries,
          vibe: soul.vibe,
          chat_tone: soul.chat_tone,
        }
      : null,
    isFirstInteraction: !soul,
    timings: [...timings, { name: 'total', ms: elapsedMs(builderStartedAt) }],
  };
}

/** Truncate a section to a char limit, adding an ellipsis marker */
function truncateSection(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 20)}\n[...truncated]`;
}
