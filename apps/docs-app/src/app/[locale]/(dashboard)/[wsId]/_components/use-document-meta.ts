'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import {
  documentPreview,
  documentSource,
  documentTitle,
} from '../_lib/document-display';
import { editedAt } from '../_lib/document-list-view';
import type { DocsListItem } from '../_lib/queries';
import { meetingTime, relativeTime } from '../_lib/relative-time';

export type DocumentMeta = {
  title: string;
  /** True when the title is a stand-in rather than a name someone chose. */
  derivedTitle: boolean;
  source: 'meeting' | 'doc';
  preview: string;
  edited: string;
  editedIso: string;
  ownerName: string | null;
  /** The owner's own name for initials, even when shown as "You". */
  ownerInitialsName: string | null;
  ownedByViewer: boolean;
};

type TitleSource = Parameters<typeof documentTitle>[0];

/** The title a doc shows in the list, also used by the editor's name field. */
export function useDocumentTitleText() {
  const t = useTranslations('docs-home');
  const locale = useLocale();
  return useCallback(
    (doc: TitleSource) => {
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
}

/** Reads one doc into the strings its row or card shows. */
export function useDocumentMeta(now: number) {
  const t = useTranslations('docs-home');
  const locale = useLocale();
  const titleOf = useDocumentTitleText();
  const metaOf = useCallback(
    (doc: DocsListItem): DocumentMeta => {
      const kind = documentTitle(doc).kind;
      const editedIso = editedAt(doc);
      return {
        title: titleOf(doc),
        derivedTitle: kind !== 'named',
        source: documentSource(doc),
        preview: documentPreview(doc.content),
        edited: t('edited', { time: relativeTime(editedIso, now, locale) }),
        editedIso,
        ownerName: doc.owner_is_viewer
          ? t('owner_you')
          : doc.owner?.full_name?.trim() || null,
        ownerInitialsName:
          doc.owner?.full_name?.trim() ||
          (doc.owner_is_viewer ? t('owner_you') : null),
        ownedByViewer: doc.owner_is_viewer === true,
      };
    },
    [t, titleOf, now, locale]
  );
  return { titleOf, metaOf };
}
