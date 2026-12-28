import { CircleCheck, CircleDashed, Send } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { useI18n } from '../../i18n';
import {
  type CmsField,
  type Draft,
  type EntryContent,
  readiness,
} from './model';

/** Says that publishing needs a sign-in, and what is still missing. It sends nothing: there is no call for it. */
export function Publish({
  draft,
  fields,
}: {
  draft: Draft<EntryContent>;
  fields: CmsField[];
}) {
  const { t } = useI18n();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Send aria-hidden="true" />
          {t('cms.publish')}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('cms.publishTitle')}</DialogTitle>
          <DialogDescription>{t('cms.publishHint')}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">{t('cms.publishLater')}</p>
        <section aria-label={t('cms.ready')} className="space-y-2 text-sm">
          <h3 className="font-medium">{t('cms.ready')}</h3>
          <ul className="space-y-1">
            {readiness(draft, fields).map(({ id, done }) => (
              <li key={id} className="flex items-center gap-2">
                {done ? (
                  <CircleCheck
                    aria-hidden="true"
                    className="size-4 text-success"
                  />
                ) : (
                  <CircleDashed
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                )}
                {t(`cms.ready.${id}`)}
                <span className="ml-auto text-muted-foreground">
                  {t(done ? 'cms.ready.yes' : 'cms.ready.no')}
                </span>
              </li>
            ))}
          </ul>
        </section>
        <DialogFooter>
          <DialogClose asChild>
            <Button>{t('cms.keepWriting')}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
