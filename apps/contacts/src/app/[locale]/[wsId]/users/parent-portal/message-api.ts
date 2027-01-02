import {
  encodePathSegment,
  getInternalApiClient,
} from '@tuturuuu/internal-api/client';
import type { MessageContent } from '@tuturuuu/users-core/lib/message-content';
import type { Audience } from './message-model';

export type MessageDraft = Audience & {
  id: string;
  title: string;
  body: string;
  /** Absent for a message of plain text. */
  content?: MessageContent;
  /** The names of the chosen classes that still exist. */
  classNames: string[];
  /** Sent back on saving, so nobody overwrites a newer version. */
  revision: number;
  savedAt: string;
  savedBy: string | null;
};

export type SentMessage = {
  id: string;
  title: string;
  body: string;
  content?: MessageContent;
  sentAt: string;
  withdrawn: boolean;
  everyone: boolean;
  classNames: string[];
  /** Also went to parents picked one by one. */
  chosen: boolean;
  recipients: number;
  read: number;
};

/** One parent with one child. */
export type MessagePerson = {
  parentId: string;
  parentName: string | null;
  childName: string | null;
  classIds: string[];
  /** False until staff verify the parent for this child. */
  ready: boolean;
};

export type MessagePeople = {
  actorId: string;
  classes: { id: string; name: string }[];
  people: MessagePerson[];
  /** Who already has the message asked about. */
  received: { parentId: string; read: boolean }[];
};

const api = getInternalApiClient();

const messages = (wsId: string, path = '') =>
  `/api/v1/workspaces/${encodePathSegment(wsId)}/parent-portal/announcements${path}`;

const send = <T>(method: 'POST' | 'PUT', path: string, body: object) =>
  api.json<T>(path, {
    body: JSON.stringify(body),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method,
  });

/** Leaves out anything else the chosen audience is stored with. */
const audienceOf = ({ classIds, everyone, parentIds }: Audience) => ({
  everyone,
  classIds: [...classIds].sort(),
  parentIds: [...parentIds].sort(),
});

export const listMessages = (wsId: string) =>
  api.json<{ drafts: MessageDraft[]; announcements: SentMessage[] }>(
    messages(wsId, '?version=2'),
    { cache: 'no-store' }
  );

/** Whom a message can go to, and who has the sent one with this ID. */
export const listMessagePeople = (wsId: string, sentId?: string) =>
  api.json<MessagePeople>(
    messages(
      wsId,
      `/recipients${sentId ? `?announcementId=${encodePathSegment(sentId)}` : ''}`
    ),
    { cache: 'no-store' }
  );

export const saveMessageDraft = (
  wsId: string,
  draft: {
    id: string;
    revision: number;
    title: string;
    body: string;
    content?: MessageContent | null;
    audience: Audience;
  }
) =>
  send<{ id: string; revision: number; savedAt: string }>(
    'PUT',
    messages(wsId, `/drafts/${encodePathSegment(draft.id)}`),
    {
      revision: draft.revision,
      title: draft.title,
      body: draft.body,
      ...(draft.content && { content: draft.content }),
      ...audienceOf(draft.audience),
    }
  );

export const deleteMessageDraft = (
  wsId: string,
  id: string,
  revision: number
) =>
  api.json<{ deleted: true }>(
    messages(wsId, `/drafts/${encodePathSegment(id)}`),
    {
      cache: 'no-store',
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision }),
    }
  );

/** Repeating a request with the same draft ID sends the message once. */
export const sendMessage = (
  wsId: string,
  message: {
    id: string;
    revision: number;
    title: string;
    body: string;
    content?: MessageContent | null;
    audience: Audience;
  }
) =>
  send<{ id: string; recipients: number }>(
    'POST',
    messages(wsId, '?version=2'),
    {
      requestId: message.id,
      revision: message.revision,
      title: message.title,
      body: message.body,
      ...(message.content && { content: message.content }),
      ...audienceOf(message.audience),
    }
  );

/** Answers how many parents got it who did not have it before. */
export const sendMessageToMore = (
  wsId: string,
  id: string,
  audience: Audience,
  requestId: string
) =>
  send<{ id: string; recipients: number }>(
    'POST',
    messages(wsId, `/${encodePathSegment(id)}/send`),
    { ...audienceOf(audience), requestId }
  );

export const withdrawMessage = (wsId: string, id: string) =>
  send<{ withdrawn: true }>(
    'POST',
    messages(wsId, `/${encodePathSegment(id)}/withdraw`),
    {}
  );
