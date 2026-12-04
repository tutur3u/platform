'use client';

import {
  documentPreview,
  documentSource,
  documentTitle,
  editedAt,
  meetingTime,
  relativeTime,
} from '@tuturuuu/docs-core/list';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { DocsListItem } from './queries';

export type DocumentMeta = {
  title: string;
  /** The name someone chose, empty when the title is a stand-in. */
  name: string;
  source: 'meeting' | 'doc';
  preview: string;
  edited: string;
  editedIso: string;
  ownerName: string | null;
  /** The owner's own name for initials, even when shown as "You". */
  ownerInitialsName: string | null;
};

/** Reads one doc into the strings its row or card shows. */
export function useDocumentMeta(now: number) {
  const t = useTranslations('docs-list');
  const locale = useLocale();
  const titleOf = useCallback(
    (doc: DocsListItem) => {
      const title = documentTitle(doc);
      switch (title.kind) {
        case 'named':
        case 'heading':
          return title.text;
        case 'meeting':
          return t('meeting_title', { time: meetingTime(title.at, locale) });
        case 'untitled':
          return t('untitled');
        default: {
          const unreachable: never = title;
          return unreachable;
        }
      }
    },
    [t, locale]
  );
  const metaOf = useCallback(
    (doc: DocsListItem): DocumentMeta => {
      const editedIso = editedAt(doc);
      const ownName = doc.owner?.full_name?.trim() || null;
      return {
        title: titleOf(doc),
        name: doc.name?.trim() ?? '',
        source: documentSource(doc),
        preview: documentPreview(doc.content),
        edited: t('edited', { time: relativeTime(editedIso, now, locale) }),
        editedIso,
        ownerName: doc.owner_is_viewer ? t('owner_you') : ownName,
        ownerInitialsName:
          ownName ?? (doc.owner_is_viewer ? t('owner_you') : null),
      };
    },
    [t, titleOf, now, locale]
  );
  return { titleOf, metaOf };
}
