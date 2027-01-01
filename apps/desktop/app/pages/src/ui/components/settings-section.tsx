import { Undo2 } from '@tuturuuu/icons/lucide';
import { type ReactNode, type Ref, useRef } from 'react';
import { useI18n } from '../i18n';
import './settings-section.css';

/** Moves to one part of a settings page once what is above it has its final height. */
export const showPart = (id?: string) => {
  if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
};

/** A group of settings: its title above, and one quiet surface with a row for each. The title starts where the names of the rows do. */
export function SettingsSection({
  id,
  title,
  isTitleHidden = false,
  description,
  children,
  action,
  lead,
  list,
}: {
  /** A ref for the box around the rows, as `settles`. */ list?: Ref<HTMLDivElement>;
  id?: string;
  action?: ReactNode;
  /** Stands before the title. */ lead?: ReactNode;
  title: string;
  /** The page has this name already, so only a screen reader hears it. */
  isTitleHidden?: boolean;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={id ? `${id}-title` : undefined}
      className="settings-section"
    >
      <div className="settings-section-heading flex items-end justify-between gap-4">
        {lead}
        <div
          className={
            lead ? '-ml-3 min-w-0 flex-1 self-center' : 'min-w-0 space-y-0.5'
          }
        >
          <h3
            id={id ? `${id}-title` : undefined}
            className={
              isTitleHidden
                ? 'sr-only'
                : 'font-semibold text-base tracking-tight'
            }
          >
            {title}
          </h3>
          {description && (
            <p className="text-muted-foreground text-sm">{description}</p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div
        ref={list}
        data-slot="settings-card"
        className="divide-y rounded-xl border bg-card [&>form]:divide-y"
      >
        {children}
      </div>
    </section>
  );
}

/** Only while a setting is not as it comes. */
type Reset = {
  /** The name of the setting, for screen readers. */
  name: string;
  run: () => void;
};

function ResetOne({ name, run }: Reset) {
  const { t } = useI18n();
  const label = t('settings.resetOne', { name });
  /** The key that ran it is still down. */
  const isHeld = useRef(false);
  return (
    <button
      type="button"
      className="settings-row-reset"
      aria-label={label}
      title={label}
      onKeyDown={({ key }) => {
        isHeld.current = key === 'Enter';
      }}
      onKeyUp={() => {
        isHeld.current = false;
      }}
      onClick={({ currentTarget: arrow }) => {
        // The arrow goes away, so the keyboard moves on to the control.
        const control = arrow
          .closest('.settings-row')
          ?.querySelector<HTMLElement>(
            '.settings-row-control :is(button, input):not(:disabled, [tabindex="-1"])'
          );
        run();
        const move = () => control?.focus();
        // Enter repeats while it is held, and would press the control as well.
        if (isHeld.current)
          arrow.ownerDocument.addEventListener('keyup', move, { once: true });
        else move();
      }}
    >
      <Undo2 aria-hidden="true" />
    </button>
  );
}

/**
 * One setting: its name, at most one short line about it, and the control on
 * the right. With `wide` the control goes below, over the whole width, and
 * `action` stands beside the name.
 */
export function SettingsRow({
  label,
  children,
  hint,
  reset,
  wide = false,
  action,
}: {
  label?: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  /** Gives the setting an arrow back to how it comes. Left out while it is so. */
  reset?: Reset | null | false;
  wide?: boolean;
  action?: ReactNode;
}) {
  const words = (label || hint) && (
    <div className="min-w-0 space-y-0.5 sm:flex-1">
      {label && (
        <div data-slot="settings-row-title" className="font-medium text-sm">
          {reset ? (
            <span className="settings-row-changed">
              {label}
              <ResetOne {...reset} />
            </span>
          ) : (
            label
          )}
        </div>
      )}
      {hint && (
        <div
          data-slot="settings-row-description"
          className="text-muted-foreground text-sm"
        >
          {hint}
        </div>
      )}
    </div>
  );
  if (wide)
    return (
      <div className="settings-row settings-row-wide p-4 md:px-5">
        {(words || action) && (
          <div className="settings-row-head">
            {words}
            {action}
          </div>
        )}
        <div className="settings-row-control min-w-0">{children}</div>
      </div>
    );
  return (
    <div className="settings-row flex flex-col gap-2 p-4 md:px-5 has-[[role=switch],[data-slot=not-known]]:flex-row has-[[role=switch],[data-slot=not-known]]:items-center has-[[role=switch],[data-slot=not-known]]:justify-between has-[[role=switch],[data-slot=not-known]]:gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      {words || <div className="min-w-0 sm:flex-1" />}
      <div className="settings-row-control flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-2 sm:max-w-[65%] sm:shrink-0 sm:justify-end">
        {children}
      </div>
    </div>
  );
}
