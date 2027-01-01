import {
  NOTIFICATION_MAX_BATCH,
  type NotificationFilter,
  type NotificationsCall,
  type NotificationsState,
  type NotificationWorkspace,
} from '../../shared/notifications/calls.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import { APP_ORIGIN } from '../config.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { decideNavigation } from '../url-policy.ts';
import type { NotificationsStore } from './store.ts';
import { isUuid } from './website.ts';

const CALLS: Record<NotificationsCall, string> = {
  state: 'notifications.state',
  load: 'notifications.load',
  setRead: 'notifications.setRead',
  markAllRead: 'notifications.markAllRead',
  open: 'notifications.open',
};

const MAX_OFFSET = 10_000;
const REFUSED: OwnAnswer = { ok: false, why: 'not-allowed' };
const value = (answer: unknown): OwnAnswer => ({ ok: true, value: answer });

const isRecord = (input: unknown): input is Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input);

const isFilter = (input: unknown): input is NotificationFilter =>
  input === 'unread' || input === 'all';

export type NotificationsTableHost = {
  store: NotificationsStore;
  workspaces(): readonly NotificationWorkspace[];
  activeWorkspaceId(): string | null;
  openWeb(url: string): void;
  openSettings(): void;
};

/**
 * What the Notifications page may ask of main. Every action is named from a
 * fixed list; addresses, sign-in cookies and raw server data stay in main.
 */
export function notificationsTable(host: NotificationsTableHost): OwnTable {
  const { store } = host;

  return {
    names: Object.values(CALLS),
    afterClick: [CALLS.setRead, CALLS.markAllRead, CALLS.open],
    async run(name, given, isCurrent) {
      if (name === CALLS.state) {
        const reason = store.reason();
        const canRead = reason === 'ready';
        // Only these three. Where a picture is, for example, stays in main.
        const workspaces = (canRead ? host.workspaces() : []).map(
          ({ id, name, personal }) => ({ id, name, personal })
        );
        const active = canRead ? host.activeWorkspaceId() : null;
        const activeWsId =
          active && workspaces.some((ws) => ws.id === active) ? active : null;
        const answer: NotificationsState = {
          canRead,
          reason,
          workspaces,
          activeWsId,
          initial: canRead ? store.initialPage() : null,
          ...(canRead && { round: store.round }),
        };
        return value(answer);
      }

      if (!isRecord(given)) return REFUSED;

      if (name === CALLS.load) {
        const { filter, wsId = null, offset = 0 } = given;
        const { refresh = false, byClick = false } = given;
        if (!isFilter(filter)) return REFUSED;
        if (wsId !== null && !isUuid(wsId)) return REFUSED;
        if (
          typeof offset !== 'number' ||
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          offset > MAX_OFFSET
        )
          return REFUSED;
        if (typeof refresh !== 'boolean' || typeof byClick !== 'boolean')
          return REFUSED;
        const page = await store.load(
          { filter, wsId, offset, refresh, byClick },
          isCurrent
        );
        if (page === 'later') return value(null);
        return page ? value(page) : REFUSED;
      }

      if (name === CALLS.setRead) {
        const { ids, read } = given;
        if (
          !Array.isArray(ids) ||
          ids.length === 0 ||
          ids.length > NOTIFICATION_MAX_BATCH ||
          typeof read !== 'boolean' ||
          !ids.every(isUuid)
        )
          return REFUSED;
        const result = await store.setRead(ids, read, isCurrent);
        return result ? value(result) : REFUSED;
      }

      if (name === CALLS.markAllRead) {
        const { wsId = null } = given;
        if (wsId !== null && !isUuid(wsId)) return REFUSED;
        const result = await store.markAllRead(wsId, isCurrent);
        return result ? value(result) : REFUSED;
      }

      if (name === CALLS.open) {
        if (!isCurrent()) return REFUSED;
        if (given.target === 'settings' && !('id' in given)) {
          host.openSettings();
          return value({ opened: true });
        }
        if (given.target === 'web' && !('id' in given)) {
          const decision = decideNavigation(
            `${APP_ORIGIN}/personal/notifications`
          );
          if (decision.action !== 'allow') return REFUSED;
          host.openWeb(decision.url);
          return value({ opened: true });
        }
        if ('target' in given) return REFUSED;
        const { id } = given;
        if (!isUuid(id)) return REFUSED;
        const targetUrl = store.targetFor(id);
        if (!targetUrl) return REFUSED;
        const decision = decideNavigation(targetUrl);
        if (decision.action !== 'allow') return REFUSED;
        const unreadIds = store.stackUnreadIdsFor(id);
        host.openWeb(decision.url);
        if (unreadIds.length > 0)
          void store.setRead(unreadIds, true, isCurrent).catch(() => {});
        return value({ opened: true });
      }

      return REFUSED;
    },
  };
}
