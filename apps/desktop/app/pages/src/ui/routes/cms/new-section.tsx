import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { NotDone, type Saved } from './calls';
import { maker } from './keeper';
import { LongText } from './long-text';
import { LONGEST, slugFrom } from './model';
import { Labelled } from './parts';
import { useReason } from './reason';
import { sectionFrom, TEMPLATES } from './templates';

const EMPTY = 'empty';

/** A name and a template are enough for a new section. */
export function NewSection({
  open,
  onOpenChange,
  onMade,
  onLate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMade: (section: Saved) => void;
  /** It may be there although somebody cancelled. */ onLate: () => void;
}) {
  const { t } = useI18n();
  const reason = useReason();
  const [chosen, setChosen] = useState<string>(TEMPLATES[0].id);
  const [typed, setTyped] = useState('');
  const [isLong, setIsLong] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [sections] = useState(maker);
  const template = TEMPLATES.find(({ id }) => id === chosen);
  const name =
    typed.trim() || (template ? t(`cms.template.${template.id}`) : '');
  function show(next: boolean) {
    if (!next) {
      sections.giveUp();
      setFailure(undefined);
      setSaving(false);
    }
    onOpenChange(next);
  }
  async function make() {
    if (!name || isLong || saving) return;
    setSaving(true);
    setFailure(undefined);
    try {
      const made = await sections.make(
        sectionFrom(
          template,
          name,
          typed.trim() ? slugFrom(typed) : (template?.id ?? ''),
          t
        )
      );
      if (!made) return onLate();
      setTyped('');
      show(false);
      onMade(made);
    } catch (error) {
      setFailure(error);
      setSaving(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={show}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void make();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('cms.newSection')}</DialogTitle>
            <DialogDescription>{t('cms.newSectionHint')}</DialogDescription>
          </DialogHeader>
          <Labelled
            label={t('cms.template')}
            hint={
              template
                ? t(`cms.template.${template.id}.hint`)
                : t('cms.template.empty.hint')
            }
          >
            {(id, hint) => (
              <Select
                value={chosen}
                onValueChange={setChosen}
                disabled={saving}
              >
                <SelectTrigger
                  id={id}
                  aria-describedby={hint}
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TEMPLATES.map((one) => (
                    <SelectItem key={one.id} value={one.id}>
                      {t(`cms.template.${one.id}`)}
                    </SelectItem>
                  ))}
                  <SelectItem value={EMPTY}>
                    {t('cms.template.empty')}
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
          </Labelled>
          <Labelled label={t('cms.sectionName')}>
            {(id) => (
              <LongText
                id={id}
                disabled={saving}
                most={LONGEST.title}
                autoComplete="off"
                placeholder={
                  template
                    ? t(`cms.template.${template.id}`)
                    : t('cms.sectionName')
                }
                value={typed}
                onChange={setTyped}
                onHold={setIsLong}
              />
            )}
          </Labelled>
          {failure !== undefined && (
            <p role="alert" className="text-destructive text-sm">
              {t(
                failure instanceof NotDone && failure.why === 'unknown'
                  ? 'cms.maybeSaved'
                  : 'cms.notSaved'
              )}{' '}
              {reason(failure)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => show(false)}>
              {t('app.cancel')}
            </Button>
            <Button type="submit" disabled={!name || isLong || saving}>
              {t('cms.make')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
