import { withinDeadline } from './deadline';
import { postPrivateRpc } from './maintenance-rpc';
import {
  apnsSender,
  type Delivery,
  fcmSender,
  type PushMessage,
  type Sender,
} from './partner-parent-push-providers';
import type { ProcessorContext, ProcessorResult } from './types';

// Phone alerts for the partner parent apps. The database queues one alert per
// notice; each page claims at most 25 under a two-minute lease, sends them to
// the parent's phones, then settles the claim. An alert is tried at most three
// times within an hour, so a stopped or failing sender never builds a backlog.
//
// An alert says only what kind of update it is. The child, the mark, the
// amount and the text of a message stay behind sign-in, in the app.
//
// Stop fences, any of which leaves the queue alone: the job is not enabled,
// parent_portal_partners.push_enabled is false (the claim then finds nothing),
// or no provider key is configured (no claim is made).

export const PARENT_PUSH_JOB = 'partner-parent-push';
export const PARENT_PUSH_CLAIM_RPC = 'claim_parent_portal_pushes';
export const PARENT_PUSH_SETTLE_RPC = 'settle_parent_portal_pushes';
export const PARENT_PUSH_PAGE = 25;
export const PARENT_PUSH_MAX_PAGES = 4;
/** Fixed by save_partner_parent_device. */
const MAX_DEVICES = 5;
const CONCURRENT_SENDS = 5;
// Up to 125 devices with tokens of at most 1 KiB.
const CLAIM_RESPONSE_BYTES = 256 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const TOKEN = /^[A-Za-z0-9_:.-]{20,1024}$/u;

type Language = 'en' | 'vi';
type Kind =
  | 'report'
  | 'daily'
  | 'homework'
  | 'grade'
  | 'invoice'
  | 'announcement';
type Device = {
  token: string;
  platform: 'ios' | 'android';
  language: Language;
};
type Alert = {
  noticeId: string;
  kind: Kind;
  updated: boolean;
  count: number;
  devices: Device[];
};

/** The app each partner's alerts belong to. */
const PARTNERS = {
  easy: {
    appId: 'com.tuturuuu.partner.easylearningcenter',
    title: 'EASY Learning Center',
  },
} as const;
type Partner = keyof typeof PARTNERS;

const TEXT: Record<
  Language,
  Record<Kind, { new: string; many: string; updated: string }>
> = {
  en: {
    report: {
      new: 'A new report is ready.',
      many: 'New reports are ready.',
      updated: 'A report was updated.',
    },
    daily: {
      new: 'A new daily report is ready.',
      many: 'New daily reports are ready.',
      updated: 'A daily report was updated.',
    },
    homework: {
      new: 'Homework was returned.',
      many: 'Homework was returned.',
      updated: 'The marks of homework were updated.',
    },
    grade: {
      new: 'A new grade is ready.',
      many: 'New grades are ready.',
      updated: 'Grades were updated.',
    },
    invoice: {
      new: 'A new invoice is ready.',
      many: 'New invoices are ready.',
      updated: 'An invoice was updated.',
    },
    announcement: {
      new: 'A new message from the center.',
      many: 'New messages from the center.',
      updated: 'A new message from the center.',
    },
  },
  vi: {
    report: {
      new: 'Có báo cáo mới.',
      many: 'Có các báo cáo mới.',
      updated: 'Báo cáo vừa được cập nhật.',
    },
    daily: {
      new: 'Có báo cáo ngày mới.',
      many: 'Có các báo cáo ngày mới.',
      updated: 'Báo cáo ngày vừa được cập nhật.',
    },
    homework: {
      new: 'Giáo viên đã trả bài tập.',
      many: 'Giáo viên đã trả bài tập.',
      updated: 'Kết quả bài tập vừa được cập nhật.',
    },
    grade: {
      new: 'Có điểm mới.',
      many: 'Có các điểm mới.',
      updated: 'Điểm vừa được cập nhật.',
    },
    invoice: {
      new: 'Có hóa đơn mới.',
      many: 'Có các hóa đơn mới.',
      updated: 'Hóa đơn vừa được cập nhật.',
    },
    announcement: {
      new: 'Có tin nhắn mới từ trung tâm.',
      many: 'Có các tin nhắn mới từ trung tâm.',
      updated: 'Có tin nhắn mới từ trung tâm.',
    },
  },
};

export function pushText(
  { kind, updated, count }: Pick<Alert, 'count' | 'kind' | 'updated'>,
  language: Language
) {
  const text = TEXT[language][kind];
  return updated ? text.updated : count > 1 ? text.many : text.new;
}

const record = (value: unknown) =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
const oneOf = <T extends string>(value: unknown, options: readonly T[]) =>
  options.find((option) => option === value) ?? null;

function parseDevice(value: unknown): Device | null {
  const row = record(value);
  const platform = oneOf(row?.platform, ['ios', 'android']);
  const language = oneOf(row?.language, ['en', 'vi']);
  if (!row || !platform || !language) return null;
  return typeof row.token === 'string' && TOKEN.test(row.token)
    ? { token: row.token, platform, language }
    : null;
}

type Claimed = { partner: Partner; alert: Alert };

function parseAlert(value: unknown): Claimed | null {
  const row = record(value);
  const partner = oneOf(row?.partner, Object.keys(PARTNERS) as Partner[]);
  const kind = oneOf(row?.kind, [
    'report',
    'daily',
    'homework',
    'grade',
    'invoice',
    'announcement',
  ]);
  if (
    !row ||
    !partner ||
    !kind ||
    typeof row.noticeId !== 'string' ||
    !UUID.test(row.noticeId) ||
    typeof row.updated !== 'boolean' ||
    typeof row.count !== 'number' ||
    !Array.isArray(row.devices) ||
    row.devices.length > MAX_DEVICES
  )
    return null;
  const devices = row.devices.map(parseDevice);
  if (devices.some((device) => device === null)) return null;
  return {
    partner,
    alert: {
      noticeId: row.noticeId,
      kind,
      updated: row.updated,
      count: row.count,
      devices: devices as Device[],
    },
  };
}

function parseClaim(value: unknown) {
  const body = record(value);
  if (
    typeof body?.claim !== 'string' ||
    !UUID.test(body.claim) ||
    !Array.isArray(body.alerts) ||
    body.alerts.length > PARENT_PUSH_PAGE
  )
    return null;
  const alerts = body.alerts.map(parseAlert);
  return alerts.some((alert) => alert === null)
    ? null
    : { claim: body.claim, alerts: alerts as Claimed[] };
}

/** Runs `work` over `items`, a few at a time. */
async function inBatches<T>(items: T[], work: (item: T) => Promise<void>) {
  for (let from = 0; from < items.length; from += CONCURRENT_SENDS)
    await Promise.all(items.slice(from, from + CONCURRENT_SENDS).map(work));
}

export async function sendParentPushes(
  context: ProcessorContext
): Promise<ProcessorResult> {
  const senders: Record<Device['platform'], Sender | null> = {
    ios: apnsSender(context),
    android: fcmSender(context),
  };
  if (!senders.ios && !senders.android)
    return { detail: { off: 1 }, outcome: 'ok' };
  const detail = {
    claimed: 0,
    delivered: 0,
    dead: 0,
    refused: 0,
    retry: 0,
  };

  for (let page = 0; page < PARENT_PUSH_MAX_PAGES; page++) {
    if (!(await withinDeadline(context, context.fence)))
      return { detail, outcome: 'stopped' };
    const claimed = await postPrivateRpc(
      context,
      PARENT_PUSH_CLAIM_RPC,
      { p_limit: PARENT_PUSH_PAGE },
      CLAIM_RESPONSE_BYTES
    );
    if (claimed.kind === 'http') return { detail, outcome: 'failed' };
    const work = claimed.kind === 'ok' ? parseClaim(claimed.value) : null;
    if (!work) return { detail, outcome: 'unknown' };
    if (work.alerts.length === 0) break;
    detail.claimed += work.alerts.length;

    const dead: string[] = [];
    const outcomes = new Map<string, Delivery[]>(
      work.alerts.map(({ alert }) => [alert.noticeId, []])
    );
    // A stop between the claim and the sends leaves the lease to expire.
    if (!(await withinDeadline(context, context.fence)))
      return { detail, outcome: 'stopped' };
    await inBatches(
      work.alerts.flatMap(({ partner, alert }) =>
        alert.devices.map((device) => ({ partner, alert, device }))
      ),
      async ({ partner, alert, device }) => {
        const send = senders[device.platform];
        const message: PushMessage = {
          appId: PARTNERS[partner].appId,
          title: PARTNERS[partner].title,
          body: pushText(alert, device.language),
          // The same alert sent twice replaces itself on the phone.
          collapseId: alert.noticeId,
          token: device.token,
        };
        // Phones of a platform without a key are not retried.
        const delivery = send ? await send(message) : 'refused';
        detail[delivery] = (detail[delivery] ?? 0) + 1;
        outcomes.get(alert.noticeId)?.push(delivery);
        if (delivery === 'dead') dead.push(device.token);
      }
    );
    // One phone reached is enough: a retry would alert that phone again.
    const finished = [...outcomes]
      .filter(
        ([, results]) =>
          results.includes('delivered') || !results.includes('retry')
      )
      .map(([noticeId]) => noticeId);
    const settled = await postPrivateRpc(context, PARENT_PUSH_SETTLE_RPC, {
      p_claim: work.claim,
      p_finished: finished,
      p_dead_tokens: dead,
    });
    if (settled.kind === 'http') return { detail, outcome: 'failed' };
    if (settled.kind !== 'ok') return { detail, outcome: 'unknown' };
    if (work.alerts.length < PARENT_PUSH_PAGE) break;
  }
  return {
    detail,
    outcome: detail.retry || detail.refused ? 'degraded' : 'ok',
  };
}
