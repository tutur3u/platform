import { useQueryErrorResetBoundary } from '@tanstack/react-query';
import { TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, startTransition } from 'react';
import { useI18n } from '../../i18n';
import { Boundary, Message } from '../boundary';

/** A page of Settings that fails says so in its place, and can be tried again. */
export function PageBoundary({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { reset } = useQueryErrorResetBoundary();
  return (
    <Boundary
      failed={(again) => (
        <Message
          icon={TriangleAlert}
          title={t('frame.failed')}
          hint={t('frame.failedHint')}
        >
          <Button
            className="mt-2"
            onClick={() => {
              // Else a question that failed is not asked again.
              reset();
              // The message stays until the page can be drawn as a whole.
              startTransition(again);
            }}
          >
            {t('frame.again')}
          </Button>
        </Message>
      )}
    >
      {children}
    </Boundary>
  );
}
