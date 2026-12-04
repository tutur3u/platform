'use client';

import {
  documentPreview,
  documentSource,
  documentTitle,
  editedAt,
  meetingTime,
  relativeTime,
} from '@tuturuuu/docs-core/list';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { DocsListItem } from './queries';

export type DocumentMeta = {
  title: string;
  /**
   * The name someone chose, empty when the title is a stand-in such as a
   * heading, a meeting time or a stored default meeting name.
   */
  name: string;
  source: 'meeting' | 'doc';
  preview: string;
  edited: string;
  editedIso: string;
  ownerName: string | null;
  /** The owner's own name for initials, even when shown as "You". */
  ownerInitialsName: string | null;
};

/**
 * Reads one doc into the strings its row or card shows. Times use the
 * provider's zone so server and client render the same text.
 */
export function useDocumentMeta(now: number) {
  const t = useTranslations('docs-list');
  const locale = useLocale();
  const timeZone = useTimeZone();
  const titleOf = useCallback(
    (doc: DocsListItem) => {
      const title = documentTitle(doc);
      switch (title.kind) {
        case 'named':
        case 'heading':
          return title.text;
        case 'meeting':
          return t('meeting_title', {
            time: meetingTime(title.at, locale, timeZone),
          });
        case 'untitled':
          return t('untitled');
        default: {
          const unreachable: never = title;
          return unreachable;
        }
      }
    },
    [t, locale, timeZone]
  );
  const metaOf = useCallback(
    (doc: DocsListItem): DocumentMeta => {
      const editedIso = editedAt(doc);
      const named = documentTitle(doc);
      const ownName = doc.owner?.full_name?.trim() || null;
      return {
        title: titleOf(doc),
        name: named.kind === 'named' ? named.text : '',
        source: documentSource(doc),
        preview: documentPreview(doc.content),
        edited: t('edited', {
          time: relativeTime(editedIso, now, locale, timeZone),
        }),
        editedIso,
        ownerName: doc.owner_is_viewer ? t('owner_you') : ownName,
        ownerInitialsName:
          ownName ?? (doc.owner_is_viewer ? t('owner_you') : null),
      };
    },
    [t, titleOf, now, locale, timeZone]
  );
  return { titleOf, metaOf };
}
