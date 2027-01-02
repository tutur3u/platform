import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { addList, type List, NotDone, type Place, renameList } from './calls';
import { reasonOf } from './words';

const COLOURS = ['BLUE', 'GREEN', 'PURPLE', 'ORANGE', 'RED', 'GRAY'];
const LONGEST = 255;

/** The field for the name of a list, new or not. */
export function ListName({
  place,
  list,
  count,
  onSaved,
  onCancel,
  onDirty,
}: {
  place: Place;
  /** Without it, a new list is made. */
  list?: List;
  /** How many lists there are. Each new one gets the next colour. */
  count: number;
  onSaved: (id: string) => void;
  onCancel: () => void;
  /** Whether a name stands there that is not saved yet. */
  onDirty: (is: boolean) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(list?.name ?? '');
  const [isSaving, setSaving] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  /** The same for every try, so a lost answer makes no second list. */
  const [id] = useState<string>(() => list?.id ?? crypto.randomUUID());
  const field = useRef<HTMLInputElement>(null);
  const over = name.trim().length - LONGEST;
  useEffect(() => field.current?.select(), []);
  useEffect(() => {
    onDirty(isSaving || name !== (list?.name ?? ''));
    return () => onDirty(false);
  }, [name, isSaving, list?.name, onDirty]);
  async function save() {
    const next = name.trim();
    if (isSaving || !next || over > 0) return;
    if (next === list?.name) return onCancel();
    setSaving(true);
    setFailure(undefined);
    try {
      if (list) await renameList(place, id, next);
      else {
        const colour = COLOURS[count % COLOURS.length] ?? 'BLUE';
        const kept = await addList(place, id, { name: next, colour });
        // An earlier try had arrived with another name.
        if (kept.name !== next) await renameList(place, id, next);
      }
      onSaved(id);
    } catch (error) {
      setFailure(error ?? new Error('not saved'));
      setSaving(false);
      field.current?.focus();
    }
  }
  const isTaken = failure instanceof NotDone && failure.why === 'not-allowed';
  return (
    <form
      className="mb-6 space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center gap-2">
        <Input
          ref={field}
          autoFocus
          value={name}
          readOnly={isSaving}
          aria-label={t('ownTasks.listName')}
          placeholder={t('ownTasks.listName')}
          onChange={({ target }) => {
            setName(target.value);
            setFailure(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' && !isSaving) onCancel();
          }}
        />
        <Button type="submit" disabled={isSaving || !name.trim() || over > 0}>
          {t(list ? 'ownTasks.rename' : 'ownTasks.add')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={isSaving}
          onClick={onCancel}
        >
          {t('ownTasks.cancel')}
        </Button>
      </div>
      {(over > 0 || failure !== undefined) && (
        <p role="alert" className="text-destructive text-sm">
          {over > 0
            ? t('ownTasks.tooLong', { n: over })
            : isTaken
              ? t('ownTasks.nameTaken')
              : reasonOf(failure, t)}
        </p>
      )}
    </form>
  );
}
