'use client';

import { Landmark, Plus, Upload } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';

/** The page before the first certificate: what it does, and one way to begin. */
export function FirstCertificate({
  canManage,
  onImport,
  onStart,
}: {
  canManage: boolean;
  /** Shows the button for it. Left out while nothing can be imported. */
  onImport?: () => void;
  /** Opens the next step that is still missing. */
  onStart: () => void;
}) {
  const t = useTranslations('finance-instruments');
  return (
    <Card>
      <Empty
        icon={Landmark}
        headingLevel={2}
        title={t('states.empty_title')}
        description={
          canManage
            ? t('states.empty_description')
            : `${t('states.empty_description')} ${t('states.empty_view_only_description')}`
        }
        action={
          canManage && (
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={onStart}>
                <Plus />
                {t('actions.add_first_lot')}
              </Button>
              {onImport && (
                <Button variant="outline" onClick={onImport}>
                  <Upload />
                  {t('actions.import')}
                </Button>
              )}
            </div>
          )
        }
      />
    </Card>
  );
}
