'use client';

import { workspaceOffice } from '@tuturuuu/internal-api/office';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { OfficeAssistPanel } from '@/components/office/assist/office-assist-panel';
import type {
  SheetsFormulaSuggestionResult,
  SlidesDeckSuggestionResult,
} from '@/lib/office/assist';

export function OfficeAssistDialog({
  wsId,
  itemId,
  kind,
}: {
  wsId: string;
  itemId: string;
  kind: 'slides_deck' | 'sheets_formula';
}) {
  const t = useTranslations('office-workspace.assist');
  const office = workspaceOffice(wsId);
  const labels = {
    prompt: t(kind === 'slides_deck' ? 'slides_prompt' : 'sheets_prompt'),
    placeholder: t(
      kind === 'slides_deck' ? 'slides_placeholder' : 'sheets_placeholder'
    ),
    generate: t('generate'),
    generating: t('generating'),
    failed: t('failed'),
    empty: t('empty'),
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">{t('title')}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>
            {t(
              kind === 'slides_deck'
                ? 'slides_description'
                : 'sheets_description'
            )}
          </DialogDescription>
        </DialogHeader>
        {kind === 'slides_deck' ? (
          <OfficeAssistPanel
            kind={kind}
            labels={labels}
            suggest={(request, signal) =>
              office.suggest<SlidesDeckSuggestionResult>(
                itemId,
                request,
                signal
              )
            }
          />
        ) : (
          <OfficeAssistPanel
            kind={kind}
            labels={labels}
            suggest={(request, signal) =>
              office.suggest<SheetsFormulaSuggestionResult>(
                itemId,
                request,
                signal
              )
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
