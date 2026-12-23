'use client';

import { useSyncExternalStore } from 'react';
import {
  formatInvoiceTime,
  getChosenTimezone,
} from './format-invoice-template-date';

const subscribe = () => () => {};

/**
 * When the invoice was created, in the workspace's time zone. Without a chosen
 * one it is the viewer's, which the server does not know, so the time appears
 * once the page runs in the browser.
 */
export function InvoiceCreatedAt({
  timezone,
  value,
}: {
  timezone?: string | null;
  value: string | null;
}) {
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
  if (!inBrowser && !getChosenTimezone(timezone)) {
    return <span aria-hidden="true">…</span>;
  }
  return <span>{formatInvoiceTime(value, timezone) ?? '-'}</span>;
}
