import { Ban, Plus } from '@tuturuuu/icons/lucide';
import { useI18n } from '../../i18n';
import { Choices } from '../look/choices';

export const MAINS = {
  '#26212b': 'ink',
  '#2f55c4': 'blue',
  '#0b6f7d': 'teal',
  '#2f6b3a': 'green',
  '#b86a00': 'orange',
  '#c42f2f': 'red',
  '#d6246e': 'pink',
  '#6236b0': 'purple',
} as const;
export const GROUNDS = {
  '#ffd9cf': 'peach',
  '#ffe6b0': 'yellow',
  '#d9f2b8': 'green',
  '#c9f0e6': 'mint',
  '#cfe0ff': 'blue',
  '#e2d3fd': 'purple',
  '#f0dfbd': 'sand',
} as const;
export const MAIN_IDS = Object.keys(MAINS) as (keyof typeof MAINS)[];
export const GROUND_IDS = Object.keys(GROUNDS) as (keyof typeof GROUNDS)[];
const NONE = 'none';

/** Ready colours, and any other one from the system's own window. */
export function Colours<Hex extends string>({
  label,
  ready,
  value,
  none,
  other = true,
  onChange,
  nameOf,
}: {
  label: string;
  ready: readonly Hex[];
  value: string | null;
  none?: string;
  /** Whether any other colour can be taken too. */ other?: boolean;
  onChange: (value: string | null) => void;
  nameOf: (value: Hex) => string;
}) {
  const { t } = useI18n();
  const isOther = value !== null && !ready.some((hex) => hex === value);
  const mark = (on: boolean) =>
    `block size-7.5 rounded-full border border-foreground/20 ${on ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background' : ''}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Choices<Hex | typeof NONE>
        label={label}
        ids={none ? [NONE, ...ready] : ready}
        chosen={value === null ? NONE : (value as Hex)}
        onChoose={(id) => onChange(id === NONE ? null : id)}
        className="flex flex-wrap gap-2 [&_button]:rounded-full"
      >
        {(id, on) => (
          <>
            {id === NONE ? (
              <span
                className={`${mark(on)} grid place-items-center text-muted-foreground`}
              >
                <Ban className="size-5" aria-hidden="true" />
              </span>
            ) : (
              <span className={mark(on)} style={{ background: id }} />
            )}
            <span className="sr-only">
              {id === NONE ? none : nameOf(id as Hex)}
            </span>
          </>
        )}
      </Choices>
      {other && (
        <label
          className={`${mark(isOther)} relative grid place-items-center`}
          data-focus-frame=""
          style={isOther ? { backgroundColor: value } : undefined}
        >
          {!isOther && <Plus className="size-4" aria-hidden="true" />}
          <input
            type="color"
            value={value ?? '#ffffff'}
            aria-label={t('appearance.anyColour', { what: label })}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={(event) => onChange(event.target.value.toLowerCase())}
          />
        </label>
      )}
    </div>
  );
}
