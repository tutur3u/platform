'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { useConnectedByDefault } from './mail-source';
import {
  applyMailSelection,
  mailHistoryHref,
  type MailSelection,
  resolveSelectionPathname,
} from './mail-source-selection';

/**
 * Switches the open mailbox or connected account in place. The URL keeps the
 * selection, so a copied link opens the same mailbox.
 */
export function useMailSelectSource() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const connectedByDefault = useConnectedByDefault();

  return useCallback(
    (selection: MailSelection) => {
      const params = applyMailSelection(
        searchParams.toString(),
        selection,
        connectedByDefault
      );
      const nextPath = resolveSelectionPathname(pathname, selection);
      window.history.replaceState(
        null,
        '',
        mailHistoryHref(nextPath, params.toString())
      );
    },
    [connectedByDefault, pathname, searchParams]
  );
}
