import {
  type FirstDayOfWeekPreference,
  parseFirstDayOfWeekPreference,
} from '../logic/shared/firstDayOfWeek';
import { asNonEmptyTrimmedString, type JsonRecord } from '../logic/shared/json';
import {
  parseTimeFormatPreference,
  type TimeFormatPreference,
} from '../logic/shared/timeFormat';
import type { ServerAccess } from './workspace-access';
import { RequestError, WorkspaceRequests } from './workspace-requests';

/** How the person wants dates and times, on every device. */
export interface DateSettings {
  /** An IANA name, or `auto`. */
  readonly timeZone: string;
  readonly firstDay: FirstDayOfWeekPreference;
  readonly timeFormat: TimeFormatPreference;
}

export interface Profile {
  /** What others see. */
  readonly displayName: string;
  readonly fullName: string;
  readonly avatarUrl: string | null;
}

export type ProfileNames = Pick<Profile, 'displayName' | 'fullName'>;

/** Every call stops with `stopped` once `signal` is aborted. */
export interface AccountSettingsService {
  dates(signal: AbortSignal): Promise<DateSettings>;
  /** Answers with what the server then holds. */
  saveDates(
    change: Partial<DateSettings>,
    signal: AbortSignal
  ): Promise<DateSettings>;
  profile(signal: AbortSignal): Promise<Profile>;
  saveName(
    name: keyof ProfileNames,
    value: string,
    signal: AbortSignal
  ): Promise<void>;
}

const DATES = '/api/v1/users/calendar-settings';
const PROFILE = '/api/v1/users/me/profile';
const FULL_NAME = '/api/v1/users/me/full-name';

/** Reads and changes what belongs to the account and not to a workspace. */
export class AccountSettingsApi implements AccountSettingsService {
  private readonly requests: WorkspaceRequests;

  constructor(server: ServerAccess) {
    this.requests = new WorkspaceRequests({ ...server, base: server.apiBase });
  }

  async dates(signal: AbortSignal) {
    const settings = datesOf(await this.requests.read(DATES, signal));
    if (!settings) throw new RequestError('malformed');
    return settings;
  }

  async saveDates(change: Partial<DateSettings>, signal: AbortSignal) {
    const { body } = await this.requests.write(
      'PATCH',
      DATES,
      {
        timezone: change.timeZone,
        first_day_of_week: change.firstDay,
        time_format: change.timeFormat,
      },
      signal
    );
    const settings = datesOf(body);
    if (!settings) throw new RequestError('unconfirmed');
    return settings;
  }

  async profile(signal: AbortSignal) {
    const row = await this.requests.read(PROFILE, signal);
    if (!asNonEmptyTrimmedString(row.id)) throw new RequestError('malformed');
    return {
      displayName: asNonEmptyTrimmedString(row.display_name) ?? '',
      fullName: asNonEmptyTrimmedString(row.full_name) ?? '',
      avatarUrl: asNonEmptyTrimmedString(row.avatar_url),
    };
  }

  async saveName(name: keyof ProfileNames, value: string, signal: AbortSignal) {
    await (name === 'displayName'
      ? this.requests.write('PATCH', PROFILE, { display_name: value }, signal)
      : this.requests.write('PATCH', FULL_NAME, { full_name: value }, signal));
  }
}

function datesOf(body: JsonRecord): DateSettings | null {
  const timeZone = asNonEmptyTrimmedString(body.timezone);
  if (!timeZone) return null;
  return {
    timeZone,
    firstDay: parseFirstDayOfWeekPreference(
      asNonEmptyTrimmedString(body.first_day_of_week)
    ),
    timeFormat: parseTimeFormatPreference(body.time_format),
  };
}
