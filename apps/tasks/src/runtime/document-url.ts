import { createRequestLocal } from '@tuturuuu/start-bridge/request-context/reader';

/** The browser's URL as passed to Start after the locale middleware runs. */
export const tasksDocumentUrl = createRequestLocal<{
  normalized: URL;
  search: string;
}>('Tasks document URL');
