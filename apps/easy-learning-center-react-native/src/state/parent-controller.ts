import { hasReceipt, type InvoiceDetails } from '../data/invoices';
import type { Child, ChildDetail, Invoice } from '../data/models';
import type { ItemNotice } from '../data/notices';
import { type ClassDay, needsRedo } from '../data/class-day';
import type { HandInStanding } from '../data/hand-in';
import { ApiError, type ApiFailure, type ParentApi } from '../data/parent-api';
import {
  type DailyReport,
  findHomework,
  findPlace,
  type Homework,
  type Lesson,
  type Place,
  type Report,
  type ReportSummary,
} from '../data/reports';
import { type HomeworkWrites, HomeworkWork } from './homework-work';
import { Store } from './store';

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'failed';

export type ParentState = {
  children: Child[];
  selectedChildId: string | null;
  detail: ChildDetail | null;
  childrenStatus: LoadStatus;
  detailStatus: LoadStatus;
  failure: ApiFailure | null;
  /** Loaded beside the detail, so a failure here leaves the other tabs. */
  reports: ReportSummary[];
  /** Null when only the daily reports could not be read. */
  daily: DailyReport[] | null;
  reportsStatus: LoadStatus;
  reportsFailure: ApiFailure | null;
  opened: OpenedReport | null;
  openedDaily: OpenedDaily | null;
  openedInvoice: OpenedInvoice | null;
};

export type OpenedReport = {
  summary: ReportSummary;
  status: 'loading' | 'ready' | 'failed';
  report: Report | null;
  failure: ApiFailure | null;
  /** The lesson shown over the report, if any. */
  place: Place | null;
};

/**
 * The list already holds a daily report as plain text. Formatting, files and
 * the child's own work are read when it opens.
 */
export type OpenedDaily = {
  report: DailyReport;
  /** What is shown over it: one plain item, or the homework as a whole. */
  homework: Homework | 'whole' | null;
  /** Null when the list already said everything. */
  day: OpenedDay | null;
};

export type OpenedDay =
  | { status: 'loading' }
  | { status: 'failed'; failure: ApiFailure }
  | {
      status: 'ready';
      day: ClassDay;
      /** Null when nothing is handed in. */
      work: HomeworkWork | null;
    };

export type OpenedInvoice = {
  summary: Invoice;
  status: 'loading' | 'ready' | 'failed';
  details: InvoiceDetails | null;
  failure: ApiFailure | null;
  /** The receipt is shown over the details. */
  receipt: boolean;
};

const nothingOpen = {
  opened: null,
  openedDaily: null,
  openedInvoice: null,
} satisfies Partial<ParentState>;

const noReports = {
  reports: [],
  daily: [],
  reportsStatus: 'idle',
  reportsFailure: null,
} satisfies Partial<ParentState>;

const empty: ParentState = {
  children: [],
  selectedChildId: null,
  detail: null,
  childrenStatus: 'idle',
  detailStatus: 'idle',
  failure: null,
  ...noReports,
  ...nothingOpen,
};

/** The reads one parent's data comes from. */
export type ParentReads = Pick<
  ParentApi,
  'children' | 'child' | 'reports' | 'report' | 'invoice' | 'classDay'
> &
  HomeworkWrites;

const failureOf = (error: unknown): ApiFailure =>
  error instanceof ApiError ? error.failure : 'malformed';

/**
 * Linked children and the selected child's detail for one signed-in parent.
 *
 * One instance belongs to one account: a new controller is built whenever the
 * signed-in user changes, so nothing crosses accounts. Data is held in memory
 * only and is cleared on child switch, authorization loss and any failed
 * refresh, as the parent API contract requires.
 */
export class ParentController extends Store<ParentState> {
  /** Bumped by every load, so a late answer never replaces a newer one. */
  private generation = 0;
  private reportRequest = 0;
  private disposed = false;
  /** The place to return to once a refresh has read the report again. */
  private kept: { report: Report; place: Place } | null = null;
  /** Work that may still be saving or sending after its page was left. */
  private readonly works = new Map<string, HomeworkWork>();

  constructor(
    private readonly api: ParentReads,
    /** Called on 401 so the app can sign the parent out. */
    private readonly onSessionLost: () => Promise<void>
  ) {
    super(empty);
  }

  readonly refresh = async (): Promise<void> => {
    if (this.disposed) return;
    const generation = ++this.generation;
    const { opened, openedInvoice, openedDaily } = this.getSnapshot();
    if (opened?.report && opened.place) {
      this.kept = { report: opened.report, place: opened.place };
    }
    this.patch({
      childrenStatus: 'loading',
      detailStatus: 'idle',
      failure: null,
      ...noReports,
      openedDaily: null,
      // The parent keeps their place; the text itself is read again.
      opened: opened && {
        summary: opened.summary,
        status: 'loading',
        report: null,
        failure: null,
        place: null,
      },
      openedInvoice: openedInvoice && {
        ...openedInvoice,
        status: 'loading',
        details: null,
        failure: null,
      },
    });
    try {
      const children = await this.api.children();
      if (generation !== this.generation) return;
      const { selectedChildId: current } = this.getSnapshot();
      const keep = children.some((child) => child.id === current);
      if (!keep) this.kept = null;
      this.patch({
        children,
        childrenStatus: 'ready',
        selectedChildId: keep ? current : (children[0]?.id ?? null),
        detail: null,
        ...(!keep && nothingOpen),
      });
      const { opened: reading, openedInvoice: invoice } = this.getSnapshot();
      await Promise.all([
        this.loadDetail(generation, keep ? openedDaily : null),
        reading && this.loadReport(reading.summary),
        invoice && this.openInvoice(invoice.summary, invoice.receipt),
      ]);
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = failureOf(error);
      this.kept = null;
      this.set({ ...empty, childrenStatus: 'failed', failure });
      if (failure === 'unauthenticated') await this.onSessionLost();
    }
  };

  /**
   * After the camera or another app. Homework stays as it is on the page; it
   * is read again when the parent pulls down.
   */
  readonly refreshOnReturn = async (): Promise<void> => {
    const { openedDaily } = this.getSnapshot();
    if (openedDaily?.homework !== 'whole') await this.refresh();
  };

  readonly selectChild = async (childId: string): Promise<void> => {
    const { children, selectedChildId, detail } = this.getSnapshot();
    if (!children.some((child) => child.id === childId)) return;
    if (childId === selectedChildId && detail) return;
    this.kept = null;
    // This load replaces a running refresh, whose list is still good.
    this.patch({
      childrenStatus: 'ready',
      selectedChildId: childId,
      detail: null,
      ...nothingOpen,
    });
    await this.loadDetail(++this.generation);
  };

  readonly retryDetail = async (): Promise<void> => {
    if (this.getSnapshot().selectedChildId === null) return this.refresh();
    await this.loadDetail(++this.generation);
  };

  readonly retryReports = (): Promise<void> =>
    this.loadReports(this.generation);

  readonly openReport = (summary: ReportSummary): Promise<void> => {
    this.kept = null;
    return this.loadReport(summary);
  };

  private async loadReport(summary: ReportSummary): Promise<void> {
    const childId = this.getSnapshot().selectedChildId;
    if (childId === null) return;
    const opened: OpenedReport = {
      summary,
      status: 'loading',
      report: null,
      failure: null,
      place: null,
    };
    this.patch({ opened });
    // Closing, reopening or any reload replaces `opened`, which drops this.
    const current = () => this.getSnapshot().opened === opened;
    try {
      const report = await this.api.report(childId, summary.id);
      if (!current()) return;
      const { kept } = this;
      this.kept = null;
      const place = kept && findPlace(kept.report, kept.place, report);
      this.patch({ opened: { ...opened, status: 'ready', report, place } });
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      if (failure === 'unauthenticated') return this.loseSession();
      this.kept = null;
      this.patch({ opened: { ...opened, status: 'failed', failure } });
    }
  }

  readonly openLesson = (lesson: Lesson): void =>
    this.showPlace({ lesson, homework: null });

  readonly openHomework = (homework: Homework): void => {
    const place = this.getSnapshot().opened?.place;
    if (place) this.showPlace({ ...place, homework });
  };

  private showPlace(place: Place | null): void {
    const { opened } = this.getSnapshot();
    if (opened?.report) this.patch({ opened: { ...opened, place } });
  }

  readonly openDaily = (report: DailyReport): void => {
    if (!this.getSnapshot().daily?.includes(report)) return;
    this.showDaily(report, null);
  };

  private showDaily(
    report: DailyReport,
    homework: OpenedDaily['homework']
  ): void {
    this.patch({ openedDaily: { report, homework, day: null } });
    if (report.more) void this.loadDay();
  }

  readonly openDailyHomework = (homework: Homework): void => {
    const { openedDaily } = this.getSnapshot();
    if (!openedDaily?.report.lesson.homework.includes(homework)) return;
    const { day, report } = openedDaily;
    const whole = report.more?.handIn || day?.status === 'ready';
    this.patch({
      openedDaily: { ...openedDaily, homework: whole ? 'whole' : homework },
    });
  };

  private async loadDay(): Promise<void> {
    const { openedDaily, selectedChildId: childId } = this.getSnapshot();
    if (!openedDaily || childId === null) return;
    const { id } = openedDaily.report;
    const key = `${childId}/${id}`;
    const show = (day: OpenedDay) => {
      const { openedDaily: now } = this.getSnapshot();
      if (now) this.patch({ openedDaily: { ...now, day } });
    };
    const before = this.works.get(key);
    if (before?.busy) {
      return show({ status: 'ready', day: before.day, work: before });
    }
    // A page that is read again stays until the newer one is here.
    if (openedDaily.day?.status !== 'ready') show({ status: 'loading' });
    const shown = this.getSnapshot().openedDaily?.day;
    const current = () => this.getSnapshot().openedDaily?.day === shown;
    try {
      const day = await this.api.classDay(childId, id);
      // Something was typed or sent while the answer was on its way.
      if (!current() || this.works.get(key)?.busy) return;
      const work = day.homework.some(({ handIn }) => handIn)
        ? new HomeworkWork(day, this.api, childId, {
            handedIn: (submittedAt) => this.updateStanding(id, { submittedAt }),
            sessionLost: () => void this.loseSession(),
          })
        : null;
      this.works.delete(key);
      if (work) this.works.set(key, work);
      show({ status: 'ready', day, work });
      this.updateStanding(id, {
        submittedAt: day.submittedAt,
        returnedAt: day.returnedAt,
        redo: day.returnedAt !== null && needsRedo(day),
      });
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      if (failure === 'unauthenticated') return this.loseSession();
      if (shown?.status !== 'ready') show({ status: 'failed', failure });
    }
  }

  /** Reads the homework again, after saving what was typed. */
  readonly reloadDay = async (): Promise<void> => {
    const day = this.getSnapshot().openedDaily?.day;
    if (day?.status === 'ready' && day.work) {
      const { work } = day;
      if (work.getSnapshot().failure === 'changed') {
        // The other phone's answers are the newer ones.
        work.dispose();
      } else {
        await work.flush();
      }
    }
    await this.loadDay();
  };

  /** The list and the lesson say the same as the homework. */
  private updateStanding(id: string, change: Partial<HandInStanding>): void {
    const mark = (report: DailyReport): DailyReport =>
      report.id === id && report.more
        ? { ...report, more: { ...report.more, ...change } }
        : report;
    const { daily: before, openedDaily } = this.getSnapshot();
    const daily = before?.map(mark) ?? null;
    this.patch({
      daily,
      openedDaily: openedDaily && {
        ...openedDaily,
        report:
          daily?.find((report) => report.id === openedDaily.report.id) ??
          openedDaily.report,
      },
    });
  }

  private stopWork(): void {
    for (const work of this.works.values()) work.dispose();
    this.works.clear();
  }

  /** One step back: homework, the daily report, then the list. */
  readonly closeDaily = (): void => {
    const { openedDaily } = this.getSnapshot();
    this.patch({
      openedDaily: openedDaily?.homework
        ? { ...openedDaily, homework: null }
        : null,
    });
  };

  /** One step back: homework, its lesson, the report, then the list. */
  readonly closeReport = (): void => {
    const place = this.getSnapshot().opened?.place;
    if (!place) return this.closeAll();
    this.showPlace(place.homework ? { ...place, homework: null } : null);
  };

  readonly openInvoice = async (
    summary: Invoice,
    receipt = false
  ): Promise<void> => {
    const childId = this.getSnapshot().selectedChildId;
    if (childId === null) return;
    const openedInvoice: OpenedInvoice = {
      summary,
      status: 'loading',
      details: null,
      failure: null,
      receipt,
    };
    this.patch({ openedInvoice });
    const current = () => this.getSnapshot().openedInvoice === openedInvoice;
    try {
      const details = await this.api.invoice(childId, summary.id);
      if (!current()) return;
      this.patch({
        openedInvoice: {
          ...openedInvoice,
          status: 'ready',
          details,
          // A refund since the last look leaves no receipt to show.
          receipt: receipt && hasReceipt(details),
        },
      });
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      if (failure === 'unauthenticated') return this.loseSession();
      this.patch({
        openedInvoice: { ...openedInvoice, status: 'failed', failure },
      });
    }
  };

  readonly showReceipt = (): void => {
    const { openedInvoice } = this.getSnapshot();
    if (!openedInvoice?.details || !hasReceipt(openedInvoice.details)) return;
    this.patch({ openedInvoice: { ...openedInvoice, receipt: true } });
  };

  /** One step back: from the receipt to the details, then to the list. */
  readonly closeInvoice = (): void => {
    const { openedInvoice } = this.getSnapshot();
    this.patch({
      openedInvoice: openedInvoice?.receipt
        ? { ...openedInvoice, receipt: false }
        : null,
    });
  };

  /** Leaves whatever is open, for a tab that was tapped. */
  readonly closeAll = (): void => {
    this.kept = null;
    this.patch(nothingOpen);
  };

  /**
   * Shows what a notice is about. Everything is read again first, because the
   * notice can be newer than the data on screen.
   */
  readonly showItem = async (
    kind: ItemNotice['kind'],
    childId: string,
    itemId: string | null
  ): Promise<void> => {
    this.closeAll();
    const known = () =>
      this.getSnapshot().children.some((child) => child.id === childId);
    if (!known()) await this.refresh();
    if (!known()) return;
    const generation = ++this.generation;
    this.patch({
      childrenStatus: 'ready',
      selectedChildId: childId,
      detail: null,
    });
    await this.loadDetail(generation);
    if (generation !== this.generation) return;
    const { reports, daily, detail } = this.getSnapshot();
    const report = reports.find(({ id }) => id === itemId);
    const invoice = detail?.invoices.find(({ id }) => id === itemId);
    const day = daily?.find(({ id }) => id === itemId);
    if (kind === 'report' && report) await this.openReport(report);
    if (kind === 'daily' && day) this.openDaily(day);
    if (kind === 'homework' && day) {
      this.showDaily(day, day.more?.handIn ? 'whole' : null);
    }
    if (kind === 'invoice' && invoice) await this.openInvoice(invoice);
  };

  private async loseSession(): Promise<void> {
    this.generation++;
    this.kept = null;
    this.stopWork();
    this.set({
      ...empty,
      childrenStatus: 'ready',
      detailStatus: 'failed',
      failure: 'unauthenticated',
    });
    await this.onSessionLost();
  }

  private async loadReports(
    generation: number,
    before: OpenedDaily | null = null
  ): Promise<void> {
    const childId = this.getSnapshot().selectedChildId;
    if (childId === null) return;
    const request = ++this.reportRequest;
    const current = () =>
      generation === this.generation &&
      request === this.reportRequest &&
      childId === this.getSnapshot().selectedChildId;
    this.patch({ ...noReports, reportsStatus: 'loading', openedDaily: null });
    try {
      const { daily, reports } = await this.api.reports(childId);
      if (!current()) return;
      // An open daily report shows the newer copy, or closes once it is gone.
      const report = daily?.find(({ id }) => id === before?.report.id);
      this.patch({
        reports,
        daily,
        reportsStatus: 'ready',
        openedDaily: null,
      });
      if (before && report) {
        const { homework } = before;
        this.showDaily(
          report,
          homework === 'whole'
            ? report.more && homework
            : homework &&
                findHomework(before.report.lesson, homework, report.lesson)
        );
      }
    } catch (error) {
      if (!current()) return;
      const failure = failureOf(error);
      if (failure === 'unauthenticated') return this.loseSession();
      this.patch({
        reportsStatus: 'failed',
        reportsFailure: failure,
        openedDaily: null,
      });
    }
  }

  private async loadDetail(
    generation: number,
    before: OpenedDaily | null = null
  ): Promise<void> {
    await Promise.all([
      this.loadChild(generation),
      this.loadReports(generation, before),
    ]);
  }

  private async loadChild(generation: number): Promise<void> {
    const childId = this.getSnapshot().selectedChildId;
    if (childId === null) return;
    this.patch({ detailStatus: 'loading', failure: null, detail: null });
    try {
      const detail = await this.api.child(childId);
      if (generation !== this.generation) return;
      this.patch({ detail, detailStatus: 'ready' });
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = failureOf(error);
      if (failure === 'unauthenticated') return this.loseSession();
      if (failure === 'notFound') {
        this.kept = null;
        this.stopWork();
      }
      this.patch({
        detailStatus: 'failed',
        failure,
        // The link was revoked or the child is no longer visible: drop it.
        ...(failure === 'notFound' && {
          children: this.getSnapshot().children.filter((c) => c.id !== childId),
          selectedChildId: null,
          ...noReports,
          ...nothingOpen,
        }),
      });
    }
  }

  private patch(change: Partial<ParentState>): void {
    if (!this.disposed) this.set({ ...this.getSnapshot(), ...change });
  }

  dispose(): void {
    this.generation++;
    this.kept = null;
    this.stopWork();
    this.set(empty);
    this.disposed = true;
  }
}
