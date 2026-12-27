import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useId } from 'react';
import { useI18n } from '../../i18n';
import type { NotDone } from './calls';
import { LongText } from './long-text';
import { LONGEST, slugTyped } from './model';
import { useReason } from './reason';

export function Labelled({
  label,
  hint,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  wide?: boolean;
  children: (id: string, hint?: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={`min-w-0 space-y-1.5 ${wide ? '@2xl:col-span-2' : ''}`}>
      <label htmlFor={id} className="font-medium text-sm">
        {label}
      </label>
      {children(id, hint && `${id}-hint`)}
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

export function SlugInput({
  value,
  onChange,
  onHold,
}: {
  value: string;
  onChange: (slug: string) => void;
  onHold: (on: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <Labelled label={t('cms.slug')} hint={t('cms.slugHint')}>
      {(id, hint) => (
        <LongText
          id={id}
          data-saves-itself=""
          aria-describedby={hint}
          most={LONGEST.slug}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('cms.slugExample')}
          value={value}
          clean={slugTyped}
          onChange={onChange}
          onHold={onHold}
          onBlur={() => {
            if (value.endsWith('-')) onChange(value.replace(/-+$/, ''));
          }}
        />
      )}
    </Labelled>
  );
}

/** What could not be saved, and the ways on. After a change elsewhere, the person decides which text stays. */
export function Failure({
  failure,
  onRetry,
  onDiscard,
  onOther,
  onCopy,
  onBring,
}: {
  failure: NotDone;
  onRetry: () => void;
  onDiscard: () => void;
  onOther: () => void;
  /** Only for content. */ onCopy?: () => void;
  /** Only when the section is in the trash: a copy would have no place there either. */ onBring?: () => void;
}) {
  const { t } = useI18n();
  const reason = useReason();
  const isAway = failure.why === 'gone' && onBring !== undefined;
  return (
    <div
      role="alert"
      className="mb-4 space-y-2 rounded-lg border border-destructive/50 p-3 text-sm"
    >
      <p>
        <strong>
          {t(failure.why === 'unknown' ? 'cms.maybeSaved' : 'cms.notSaved')}
        </strong>{' '}
        {isAway ? t('cms.sectionGone') : reason(failure)}
      </p>
      <div className="flex flex-wrap gap-2">
        {failure.why === 'changed' ? (
          <>
            {onCopy && (
              <Button size="sm" onClick={onCopy}>
                {t('cms.keepCopy')}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onOther}>
              {t('cms.takeOther')}
            </Button>
          </>
        ) : (
          <>
            {isAway ? (
              <Button size="sm" onClick={onBring}>
                {t('cms.bringSection')}
              </Button>
            ) : failure.why === 'gone' ? (
              onCopy && (
                <Button size="sm" onClick={onCopy}>
                  {t('cms.keepCopy')}
                </Button>
              )
            ) : (
              <Button size="sm" onClick={onRetry}>
                {t('app.retry')}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onDiscard}>
              {t('cms.discard')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
