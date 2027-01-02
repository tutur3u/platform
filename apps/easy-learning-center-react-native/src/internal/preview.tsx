import type { AuthResult, AuthService, ParentUser } from '../auth/auth-service';
import { disabledSecurityChallenge } from '../auth/security-check';
import { type ClassDay, parseClassDay } from '../data/class-day';
import { parseInvoiceDetails } from '../data/invoices';
import { parseChildDetail, parseChildren } from '../data/models';
import { parseMessage } from '../data/message';
import { parseNotices } from '../data/notices';
import { ApiError } from '../data/parent-api';
import { parseReport, parseReports } from '../data/reports';
import { AppSession } from '../state/app-session';
import type { AppServices } from '../ui/app';
import type { Language } from '../l10n/strings';
import {
  demoChildren,
  demoClassDay,
  demoDetail,
  demoInvoice,
  demoMessage,
  demoNotices,
  demoRecords,
  demoReports,
} from './demo';
import { handInDailyId, parent } from './family';

// This never constructs the online services or reads a stored account.
export function createPreview(
  /** Opens the family at once, written in this language. */
  opened?: Language
): AppServices {
  let change: (user: ParentUser | null) => void = () => {};
  const unavailable = async (): Promise<AuthResult> => ({
    status: 'failed',
    failure: 'invalidCredentials',
  });
  const auth: AuthService = {
    currentUser: opened ? parent : null,
    pendingSecondFactorEmail: null,
    start: async () => {},
    onUserChange: (listener) => {
      change = listener;
    },
    accessToken: async () => null,
    codeSignInAvailable: async () => false,
    beginSignIn: () => {},
    passwordLogin: unavailable,
    sendOtp: unavailable,
    verifyOtp: unavailable,
    verifySecondFactor: unavailable,
    cancelSecondFactor: async () => true,
    signOut: async () => {
      change(null);
      return true;
    },
  };
  let language: Language = opened ?? 'en';
  const read = new Set<string>();
  const reportsOf = (id: string) => demoReports(id, language);
  // What is handed in here stays on this phone until the app closes.
  let files = 0;
  const handedIn = new Map<string, ClassDay>();
  const classDay = (id: string): ClassDay => {
    const sample = parseClassDay(demoClassDay(language));
    const { answers, draft, files, submittedAt, version } =
      handedIn.get(id) ?? sample;
    return { ...sample, answers, draft, files, submittedAt, version };
  };
  const session = new AppSession(auth, {
    children: async () => parseChildren(demoChildren()),
    child: async (id) => parseChildDetail(demoDetail(id, language)),
    reports: async (id) => {
      const lists = parseReports(reportsOf(id));
      const { submittedAt } = classDay(id);
      return {
        ...lists,
        daily:
          lists.daily?.map((day) =>
            day.more ? { ...day, more: { ...day.more, submittedAt } } : day
          ) ?? null,
      };
    },
    classDay: async (id, key) =>
      key === handInDailyId
        ? classDay(id)
        : Promise.reject(new ApiError('notFound')),
    saveHomework: async (id, _, { answers, submit, version }) => {
      const before = classDay(id);
      const saved = {
        version: version + 1,
        submittedAt: submit ? new Date() : before.submittedAt,
      };
      handedIn.set(id, {
        ...before,
        ...saved,
        ...(submit ? { answers, draft: null } : { draft: answers }),
      });
      return saved;
    },
    sendHomeworkFile: async (id, _, question, { seconds, uri }) => {
      const file = { ...question, seconds, url: uri, id: `sample-${++files}` };
      const before = classDay(id);
      handedIn.set(id, { ...before, files: [...before.files, file] });
      return file;
    },
    report: async (id, key) => {
      const { child, reports } = reportsOf(id);
      const summary = reports.find((item) => item.id === key);
      if (!summary) throw new Error('Unknown sample report');
      return parseReport({
        child,
        report: {
          ...summary,
          records: summary === reports[0] ? demoRecords(id, language) : null,
        },
      }).report;
    },
    invoice: async (id) =>
      parseInvoiceDetails(demoInvoice(id, language)).invoice,
    notices: async () =>
      parseNotices(demoNotices(language)).map((item) => ({
        ...item,
        read: item.read || read.has(item.id),
      })),
    message: async () => parseMessage(demoMessage(language)),
    markNoticesRead: async (ids) => {
      for (const id of ids) read.add(id);
    },
    saveDevice: async () => {},
    removeDevice: async () => {},
  });
  void session.start();
  return {
    auth,
    session,
    missingConfig: [],
    challenge: disabledSecurityChallenge,
    preview: {
      marker: 'EASY_OFFLINE_FAMILY_V1',
      enter: () => change(parent),
      setLanguage: (value) => {
        const changed = value !== language;
        language = value;
        return changed;
      },
    },
  };
}
