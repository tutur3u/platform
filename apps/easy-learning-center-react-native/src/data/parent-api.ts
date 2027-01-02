import {
  type ClassDay,
  parseClassDay,
  parseSaved,
  type SavedHomework,
} from './class-day';
import type { Answers, FileKind, HandedFile, PickedFile } from './hand-in';
import { type InvoiceDetails, parseInvoiceDetails } from './invoices';
import {
  type Child,
  type ChildDetail,
  FormatError,
  isRecord,
  parseChildDetail,
  parseChildren,
} from './models';
import { isFileLink, type Message, parseMessage } from './message';
import { type Notice, parseNotices } from './notices';
import {
  parseReport,
  parseReports,
  type Report,
  type ReportLists,
} from './reports';
import type { Language } from '../l10n/strings';
import { type Fetch, OfflineError, send } from './request';
import { parseUploadTarget, type Upload, uploadFile } from './upload';

/** Failure classes the contract asks clients to handle separately. */
export type ApiFailure =
  /** 401: missing or expired auth. */
  | 'unauthenticated'
  /** 403: platform refusal. */
  | 'forbidden'
  /** 404 on detail: missing, unlinked, revoked or foreign child. */
  | 'notFound'
  | 'rateLimited'
  | 'invalidRequest'
  /** 409: another phone or the teacher changed it first. */
  | 'changed'
  /** 5xx, including pending schema. */
  | 'unavailable'
  /** No connection or timeout. */
  | 'offline'
  /** A 2xx body that does not match the contract. */
  | 'malformed';

export class ApiError extends Error {
  constructor(readonly failure: ApiFailure) {
    super(`ApiError(${failure})`);
    this.name = 'ApiError';
  }
}

/** Status mapping that never reads error body text. */
export function failureForStatus(status: number): ApiFailure | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'notFound';
  if (status === 409) return 'changed';
  if (status === 429) return 'rateLimited';
  return status >= 500 ? 'unavailable' : 'invalidRequest';
}

/**
 * Staging is a second center with made-up families, behind the same address
 * and the same sign-in.
 */
export type Server = 'production' | 'staging';
/** Sent as a wish; in an answer it says which center answered. */
export const SERVER_HEADER = 'X-Easy-Server';

const PARENT_PATH = '/api/v1/partners/easy/parent';
export const CHILDREN_PATH = `${PARENT_PATH}/children`;
export const NOTICES_PATH = `${PARENT_PATH}/notifications`;
export const NOTICES_READ_PATH = `${NOTICES_PATH}/read`;
export const SERVERS_PATH = `${PARENT_PATH}/servers`;
export const DEVICES_PATH = `${PARENT_PATH}/devices`;
export const DEVICE_REMOVE_PATH = `${DEVICES_PATH}/remove`;

/** Where the phone receives alerts, and in which language. */
export type Device = {
  token: string;
  platform: 'ios' | 'android';
  language: Language;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dayPath(childId: string, dailyId: string): string {
  if (!uuid.test(childId) || !uuid.test(dailyId)) {
    throw new ApiError('invalidRequest');
  }
  return `${CHILDREN_PATH}/${childId}/daily/${dailyId}`;
}

/**
 * Client for EASY parent API v1.
 *
 * Sends the Bearer token and never cookies, a workspace or a query. It writes
 * homework, which notices were read and which phone receives alerts.
 */
export class ParentApi {
  constructor(
    private readonly options: {
      apiBase: string;
      /** Null when signed out; throws OfflineError if it can't refresh now. */
      token: () => Promise<string | null>;
      fetch: Fetch;
      /**
       * Production sends no wish, so requests are the same for every parent
       * and every server version.
       */
      server?: Server;
      upload?: Upload;
    }
  ) {}

  /** The centers this account may read. Asked without a wish. */
  async servers(): Promise<Server[]> {
    const { body } = await this.answer(SERVERS_PATH, { method: 'GET' });
    const known = (['production', 'staging'] as const).filter(
      (server) => Array.isArray(body.servers) && body.servers.includes(server)
    );
    if (known.length === 0) throw new ApiError('malformed');
    return known;
  }

  children(): Promise<Child[]> {
    return this.get(CHILDREN_PATH, parseChildren);
  }

  /** `childId` must be an ID the list returned. */
  async child(childId: string): Promise<ChildDetail> {
    if (!uuid.test(childId)) throw new ApiError('invalidRequest');
    const detail = await this.get(
      `${CHILDREN_PATH}/${childId}`,
      parseChildDetail
    );
    if (detail.child.id.toLowerCase() !== childId.toLowerCase()) {
      throw new ApiError('malformed');
    }
    return detail;
  }

  /** Monthly and daily reports of one child, newest first. */
  async reports(childId: string): Promise<ReportLists> {
    if (!uuid.test(childId)) throw new ApiError('invalidRequest');
    const { child, daily, reports } = await this.get(
      `${CHILDREN_PATH}/${childId}/reports`,
      parseReports
    );
    if (child.id.toLowerCase() !== childId.toLowerCase()) {
      throw new ApiError('malformed');
    }
    return { daily, reports };
  }

  /** One report with its class records. */
  async report(childId: string, reportId: string): Promise<Report> {
    if (!uuid.test(childId) || !uuid.test(reportId)) {
      throw new ApiError('invalidRequest');
    }
    const { child, report } = await this.get(
      `${CHILDREN_PATH}/${childId}/reports/${reportId}`,
      parseReport
    );
    if (
      child.id.toLowerCase() !== childId.toLowerCase() ||
      report.id.toLowerCase() !== reportId.toLowerCase()
    ) {
      throw new ApiError('malformed');
    }
    return report;
  }

  /** One class day with its formatting, and the child's homework. */
  async classDay(childId: string, dailyId: string): Promise<ClassDay> {
    const day = await this.get(dayPath(childId, dailyId), parseClassDay);
    if (day.id.toLowerCase() !== dailyId.toLowerCase()) {
      throw new ApiError('malformed');
    }
    return day;
  }

  /** Keeps a draft, or hands the work in. */
  saveHomework(
    childId: string,
    dailyId: string,
    body: { version: number; answers: Answers; submit: boolean }
  ): Promise<SavedHomework> {
    return this.send(`${dayPath(childId, dailyId)}/homework`, body, parseSaved);
  }

  /** Uploads one file, so an answer can name it. */
  async sendHomeworkFile(
    childId: string,
    dailyId: string,
    question: { itemId: string; kind: FileKind },
    { seconds, size, type, uri }: PickedFile,
    onProgress: (part: number) => void,
    signal: AbortSignal
  ): Promise<HandedFile> {
    const path = `${dayPath(childId, dailyId)}/files`;
    const target = await this.send(
      path,
      { ...question, type, size, seconds },
      parseUploadTarget
    );
    if (!uuid.test(target.id)) throw new ApiError('malformed');
    try {
      const { upload = uploadFile } = this.options;
      await upload(uri, target, onProgress, signal);
    } catch (error) {
      if (error instanceof OfflineError) throw new ApiError('offline');
      throw error;
    }
    return this.send(`${path}/${target.id}`, {}, ({ url }) => ({
      ...question,
      id: target.id,
      seconds,
      url: isFileLink(url) ? url : null,
    }));
  }

  /** What one invoice is for, and its receipt details once paid. */
  async invoice(childId: string, invoiceId: string): Promise<InvoiceDetails> {
    if (!uuid.test(childId) || !uuid.test(invoiceId)) {
      throw new ApiError('invalidRequest');
    }
    const { child, invoice } = await this.get(
      `${CHILDREN_PATH}/${childId}/invoices/${invoiceId}`,
      parseInvoiceDetails
    );
    if (
      child.id.toLowerCase() !== childId.toLowerCase() ||
      invoice.id.toLowerCase() !== invoiceId.toLowerCase()
    ) {
      throw new ApiError('malformed');
    }
    return invoice;
  }

  /** What the center shared or announced, newest first. */
  notices(): Promise<Notice[]> {
    return this.get(NOTICES_PATH, parseNotices);
  }

  /** One message with its formatting and links to its files. */
  async message(noticeId: string): Promise<Message> {
    if (!uuid.test(noticeId)) throw new ApiError('invalidRequest');
    const message = await this.get(`${NOTICES_PATH}/${noticeId}`, parseMessage);
    if (message.id.toLowerCase() !== noticeId.toLowerCase()) {
      throw new ApiError('malformed');
    }
    return message;
  }

  markNoticesRead(ids: string[]): Promise<void> {
    return this.post(NOTICES_READ_PATH, { ids });
  }

  saveDevice(device: Device): Promise<void> {
    return this.post(DEVICES_PATH, device);
  }

  removeDevice(token: string): Promise<void> {
    return this.post(DEVICE_REMOVE_PATH, { token });
  }

  private get<T>(
    path: string,
    parse: (json: Record<string, unknown>) => T
  ): Promise<T> {
    return this.request(path, { method: 'GET' }, parse);
  }

  private post(path: string, body: object): Promise<void> {
    return this.send(path, body, () => undefined);
  }

  private send<T>(
    path: string,
    body: object,
    parse: (json: Record<string, unknown>) => T
  ): Promise<T> {
    return this.request(
      path,
      { method: 'POST', body: JSON.stringify(body) },
      parse
    );
  }

  private async request<T>(
    path: string,
    init: { method: 'GET' | 'POST'; body?: string },
    parse: (json: Record<string, unknown>) => T
  ): Promise<T> {
    const { server = 'production' } = this.options;
    const { body, from } = await this.answer(
      path,
      init,
      server === 'staging' ? { [SERVER_HEADER]: server } : {}
    );
    // A server version without the choice names no center and reads production.
    if ((from ?? 'production') !== server) throw new ApiError('unavailable');
    try {
      return parse(body);
    } catch (error) {
      if (error instanceof FormatError) throw new ApiError('malformed');
      throw error;
    }
  }

  private async answer(
    path: string,
    init: { method: 'GET' | 'POST'; body?: string },
    wish: Record<string, string> = {}
  ): Promise<{ body: Record<string, unknown>; from: string | null }> {
    try {
      const token = await this.options.token();
      if (token === null) throw new ApiError('unauthenticated');
      const base = this.options.apiBase.replace(/\/+$/, '');
      const response = await send(this.options.fetch, base + path, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(init.body && { 'Content-Type': 'application/json' }),
          ...wish,
        },
      });
      const failure = failureForStatus(response.status);
      if (failure) throw new ApiError(failure);
      const body: unknown = JSON.parse(response.body);
      if (!isRecord(body)) throw new ApiError('malformed');
      return { body, from: response.headers.get(SERVER_HEADER) };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof OfflineError) throw new ApiError('offline');
      if (error instanceof SyntaxError) throw new ApiError('malformed');
      throw error;
    }
  }
}
