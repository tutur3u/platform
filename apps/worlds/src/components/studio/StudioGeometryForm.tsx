import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import type { World, WorldObject } from '@tuturuuu/worlds';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useRestoreFocus } from '../shell/use-restore-focus.ts';
import {
  geometryFields,
  headings,
  isLocked,
  readGeometryForm,
  type StudioSaveState,
  validateGeometry,
} from './studio-state.ts';
import { StudioConflictBanner } from './StudioConflictBanner.tsx';
import { type StudioCopy, saveMessageKey } from './surface-copy.ts';

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50';

export function StudioGeometryForm({
  copy,
  world,
  revision,
  selectedId,
  saveState,
  onSelect,
  onEdit,
  onSave,
  onLoadLatest,
}: {
  copy: StudioCopy;
  world: World;
  revision: number;
  selectedId: string;
  saveState: StudioSaveState;
  onSelect: (objectId: string) => void;
  onEdit: () => void;
  onSave: (object: WorldObject) => void;
  onLoadLatest: () => void;
}) {
  const id = useId();
  const [status, setStatus] = useState<
    'idle' | 'invalid_numbers' | 'outside_bounds'
  >('idle');
  const selected = world.objects.find((object) => object.id === selectedId);
  const locked = isLocked(saveState);
  const saving = saveState.kind === 'saving';
  const objectSelect = useRef<HTMLSelectElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const loadButton = useRef<HTMLButtonElement>(null);
  // Saving disables Save; a conflict moves the next step to Load latest.
  const focusAfterSave = useRestoreFocus(saveState.kind, !saving, () =>
    saveState.kind === 'stale' ? loadButton.current : saveButton.current
  );
  // Loading the latest draft removes the banner and its button.
  const focusAfterLoad = useRestoreFocus(
    saveState.kind,
    saveState.kind !== 'stale',
    () => objectSelect.current
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || locked) return;
    const input = readGeometryForm(new FormData(event.currentTarget));
    const result = validateGeometry(input, selected, world.bounds);
    if (result.status !== 'valid') {
      setStatus(result.status);
      return;
    }
    setStatus('idle');
    focusAfterSave();
    onSave(result.object);
  }

  if (!selected) {
    return <p className="text-muted-foreground text-sm">{copy.empty}</p>;
  }

  const messageKey = saveMessageKey(saveState);
  const invalid = status !== 'idle';
  const problem = invalid || (messageKey !== null && messageKey !== 'saved');

  return (
    <div className="space-y-4">
      {saveState.kind === 'stale' && (
        <StudioConflictBanner
          copy={copy}
          revision={saveState.latest.revision}
          actionRef={loadButton}
          onLoadLatest={() => {
            focusAfterLoad();
            onLoadLatest();
          }}
        />
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-object`}>{copy.object}</Label>
        <select
          ref={objectSelect}
          id={`${id}-object`}
          className={selectClass}
          disabled={locked}
          value={selected.id}
          onChange={(event) => {
            setStatus('idle');
            onSelect(event.target.value);
          }}
        >
          {world.objects.map((object) => (
            <option key={object.id} value={object.id}>
              {object.id}
            </option>
          ))}
        </select>
      </div>
      <form
        key={`${revision}:${selected.id}`}
        className="space-y-4"
        onSubmit={submit}
        onChange={() => {
          setStatus('idle');
          onEdit();
        }}
        aria-busy={saving || undefined}
        noValidate
      >
        <fieldset
          disabled={locked}
          aria-describedby={invalid ? `${id}-status` : undefined}
          className="grid grid-cols-2 gap-4 sm:grid-cols-3"
        >
          <legend className="sr-only">{copy.geometry}</legend>
          {geometryFields.map((field) => (
            <div key={field} className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-${field}`}>{copy[field]}</Label>
              <Input
                id={`${id}-${field}`}
                name={field}
                type="number"
                step="any"
                inputMode="decimal"
                placeholder={copy[`${field}Placeholder`]}
                defaultValue={selected[field]}
              />
            </div>
          ))}
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`${id}-heading`}>{copy.heading}</Label>
            <select
              id={`${id}-heading`}
              name="heading"
              className={selectClass}
              defaultValue={selected.heading}
            >
              {headings.map((heading) => (
                <option key={heading} value={heading}>
                  {heading}°
                </option>
              ))}
            </select>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <Button ref={saveButton} type="submit" disabled={locked}>
            {saving ? copy.saving : copy.save}
          </Button>
          <p
            id={`${id}-status`}
            role={problem ? 'alert' : 'status'}
            className={
              problem
                ? 'text-destructive text-sm'
                : 'text-muted-foreground text-sm'
            }
          >
            {status === 'invalid_numbers'
              ? copy.invalidNumbers
              : status === 'outside_bounds'
                ? copy.outsideBounds
                : messageKey && copy[messageKey]}
          </p>
        </div>
      </form>
    </div>
  );
}
