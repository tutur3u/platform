import { keepPreviousData, useQueries } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import type { PeriodicReport } from '@tuturuuu/internal-api/reports';
import { useState } from 'react';
import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import {
  type AppItem,
  type AppTarget,
  itemOf,
  REPORTS_PER_REQUEST,
  readAppTargets,
} from './parent-app-api';

/** A row of a reports list that can also go to the parent app. */
export type AppReport = AppItem & {
  name: string | null;
  title: string | null;
  /** Changes when approval does, so the app status is read again. */
  version: string;
};

/** A periodic report as the parent app knows it. */
export const monthlyAppReport = (report: PeriodicReport): AppReport => ({
  kind: 'report',
  id: report.id,
  contactId: report.user_id,
  name: report.user_name ?? null,
  title: report.title,
  version: `${report.report_approval_status}/${report.generation_status}`,
});

export type ParentApp = {
  wsId: string;
  /**
   * The rows being confirmed, as they were when asked. They live beside the
   * list, so a list that reloads neither changes nor closes the dialog.
   */
  asking: AppReport[] | null;
  ask: (reports: AppReport[] | null) => void;
  /** Whether this workspace has a parent app this person sends to. */
  on: boolean;
  /** The app status could not be read. */
  failed: boolean;
  refresh: () => Promise<unknown>;
  /** Undefined until the status of the report is known. */
  targetOf: (item: AppItem) => AppTarget | undefined;
};

const keyOf = ({ contactId, id, kind }: AppItem) =>
  `${kind}/${id}/${contactId}`.toLowerCase();

const refused = (error: unknown) =>
  error instanceof InternalApiError && [401, 403, 404].includes(error.status);

/** Reads where each listed report stands in the parent app. */
export function useParentApp(
  wsId: string,
  reports: AppReport[],
  canSend: boolean
): ParentApp {
  const [asking, ask] = useState<AppReport[] | null>(null);
  const enabled = CONTACTS_EDUCATION_EXTRAS && canSend;
  const pages = Array.from(
    { length: Math.ceil(reports.length / REPORTS_PER_REQUEST) },
    (_, index) =>
      reports.slice(
        index * REPORTS_PER_REQUEST,
        (index + 1) * REPORTS_PER_REQUEST
      )
  );
  const queries = useQueries({
    queries: pages.map((page) => ({
      enabled,
      placeholderData: keepPreviousData,
      queryFn: () => readAppTargets(wsId, page.map(itemOf)),
      queryKey: [
        'parent-app',
        wsId,
        page.map((report) => `${keyOf(report)}/${report.version}`),
      ],
      retry: (count: number, error: unknown) => !refused(error) && count < 2,
      staleTime: 30_000,
    })),
  });
  const targets = new Map(
    queries
      .flatMap((query) => (query.isError ? [] : (query.data ?? [])))
      .map((target) => [keyOf(target), target])
  );
  const failed = queries.some(
    (query) => query.isError && !refused(query.error)
  );
  return {
    ask,
    asking,
    wsId,
    failed,
    on: enabled && (failed || targets.size > 0),
    refresh: () => Promise.all(queries.map((query) => query.refetch())),
    targetOf: (item) => targets.get(keyOf(item)),
  };
}
