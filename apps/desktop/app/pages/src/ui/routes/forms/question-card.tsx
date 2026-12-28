import {
  ArrowDown,
  ArrowUp,
  Copy,
  ImageOff,
  Plus,
  Trash2,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useI18n } from '../../i18n';
import {
  type Kind,
  move,
  newOption,
  type Problem,
  type Question,
} from './draft';
import { Choice, NumberField, Toggle, useTooLong, WordsField } from './fields';
import { BLOCKS, ICONS, isOffered, QUESTIONS } from './kinds';
import { canCheck } from './pattern';
import { formText } from './text-limit';
import type { Gone } from './undo';
import {
  isAnswerableQuestionType,
  isOptionListQuestionType,
  isTextInputQuestionType,
} from './web/block-utils';
import { plain, typedIn } from './words';

/** Characters of one choice. */
const MOST = 2_000;
const CHECKS = ['none', 'integer', 'real', 'email', 'url', 'regex'] as const;

/** One question. Closed it is a line; open it shows everything that can be changed. */
export function QuestionCard({
  question,
  problems,
  isOpen,
  isFirst,
  isLast,
  onOpen,
  onEdit,
  onKind,
  onMove,
  onCopy,
  onRemove,
}: {
  question: Question;
  problems: Problem[];
  isOpen: boolean;
  isFirst: boolean;
  isLast: boolean;
  onOpen: () => void;
  onEdit: (change: Partial<Question>, gone?: Gone) => void;
  onKind: (kind: Kind) => void;
  onMove: (by: -1 | 1) => void;
  onCopy: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const { type, settings } = question;
  const offered = isOffered(type);
  const Icon = offered ? ICONS[type] : ImageOff;
  const kind = t(`forms.kind.${type}`);
  const title = plain(question.title);
  const set = (change: Partial<Question['settings']>) =>
    onEdit({ settings: { ...settings, ...change } });
  const trouble = problems.map(({ why }) => (
    <p key={why}>{t(`forms.problem.${why}`)}</p>
  ));
  if (!isOpen)
    return (
      <li>
        <button
          type="button"
          onClick={onOpen}
          className="flex w-full items-center gap-3 rounded-lg border bg-card px-3 py-2.5 text-left text-sm hover:bg-accent"
        >
          <Icon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                'block truncate',
                !title && 'text-muted-foreground'
              )}
            >
              {title || t('forms.untitledQuestion')}
              {question.required && (
                <span aria-hidden="true" className="text-destructive">
                  {' '}
                  *
                </span>
              )}
            </span>
            <span className="block text-muted-foreground text-xs">
              {kind}
              {question.required && (
                <span className="sr-only">, {t('forms.required')}</span>
              )}
            </span>
          </span>
          {trouble.length > 0 && (
            <span className="shrink-0 text-destructive text-xs">
              {t('forms.unfinished')}
            </span>
          )}
        </button>
      </li>
    );
  const isText = isTextInputQuestionType(type) || type === 'long_text';
  const mode =
    settings.validationMode === 'numeric'
      ? 'integer'
      : (settings.validationMode ?? 'none');
  // One that can't be read at all is named as a problem already.
  const isUnclear =
    !problems.some(({ why }) => why === 'pattern') &&
    !canCheck(settings.validationPattern ?? '');
  const hasRange = type === 'number' || mode === 'integer' || mode === 'real';
  return (
    <li
      id={`question-${question.id}`}
      className="@container space-y-4 rounded-lg border border-ring bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-1">
        <Icon
          aria-hidden="true"
          className="mr-1 size-4 text-muted-foreground"
        />
        <span className="mr-auto text-muted-foreground text-sm">{kind}</span>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          disabled={isFirst}
          aria-label={t('forms.up')}
          title={t('forms.up')}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden="true" className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          disabled={isLast}
          aria-label={t('forms.down')}
          title={t('forms.down')}
          onClick={() => onMove(1)}
        >
          <ArrowDown aria-hidden="true" className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t('forms.copy')}
          title={t('forms.copy')}
          onClick={onCopy}
        >
          <Copy aria-hidden="true" className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t('app.delete')}
          title={t('app.delete')}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" className="size-4" />
        </Button>
      </div>
      {trouble.length > 0 && (
        <div className="text-destructive text-sm">{trouble}</div>
      )}
      {!offered && (
        <p className="text-muted-foreground text-sm">{t('forms.onlyOnline')}</p>
      )}
      <WordsField
        label={t(
          isAnswerableQuestionType(type) ? 'forms.question' : 'forms.heading'
        )}
        value={question.title}
        max={4_000}
        onChange={(title) => onEdit({ title })}
      />
      {type !== 'divider' && (
        <WordsField
          long
          label={t(type === 'rich_text' ? 'forms.text' : 'forms.help')}
          value={question.description}
          max={16_000}
          onChange={(description) => onEdit({ description })}
        />
      )}
      {offered && (
        <Choice<Kind>
          label={t('forms.kind')}
          value={type}
          options={[...QUESTIONS, ...BLOCKS].map((value) => ({
            value,
            label: t(`forms.kind.${value}`),
          }))}
          onChange={onKind}
        />
      )}
      {isOptionListQuestionType(type) && (
        <Options
          options={question.options}
          onChange={(options, gone) => onEdit({ options }, gone)}
        />
      )}
      {isText && (
        <WordsField
          exact
          label={t('forms.placeholder')}
          value={settings.placeholder ?? ''}
          max={240}
          onChange={(placeholder) => set({ placeholder })}
        />
      )}
      {(type === 'short_text' || type === 'long_text') && (
        <Choice
          label={t('forms.check')}
          value={mode}
          options={CHECKS.map((value) => ({
            value,
            label: t(`forms.check.${value}`),
          }))}
          onChange={(validationMode) => set({ validationMode })}
        />
      )}
      {hasRange && isText && (
        <div className="grid gap-4 @md:grid-cols-3">
          <NumberField
            label={t('forms.lowest')}
            value={settings.validationMin}
            onChange={(validationMin) => set({ validationMin })}
          />
          <NumberField
            label={t('forms.highest')}
            value={settings.validationMax}
            onChange={(validationMax) => set({ validationMax })}
          />
          {type === 'number' && (
            <NumberField
              label={t('forms.step')}
              value={settings.numberStep}
              min={Number.MIN_VALUE}
              onChange={(numberStep) => set({ numberStep })}
            />
          )}
        </div>
      )}
      {mode === 'regex' && isText && (
        <WordsField
          exact
          label={t('forms.pattern')}
          value={settings.validationPattern ?? ''}
          max={500}
          onChange={(validationPattern) => set({ validationPattern })}
        />
      )}
      {mode === 'regex' && isText && isUnclear && (
        <p className="text-muted-foreground text-xs">{t('forms.unchecked')}</p>
      )}
      {isText &&
        (mode !== 'none' ||
          (type !== 'long_text' && type !== 'short_text')) && (
          <WordsField
            exact
            label={t('forms.message')}
            value={settings.validationMessage ?? ''}
            max={200}
            onChange={(validationMessage) => set({ validationMessage })}
          />
        )}
      {type === 'linear_scale' && (
        <div className="grid gap-4 @md:grid-cols-2">
          <NumberField
            whole
            label={t('forms.from')}
            min={0}
            max={9}
            value={settings.scaleMin ?? 1}
            onChange={(value) => {
              if (value !== null)
                onEdit({
                  options: [],
                  settings: { ...settings, scaleMin: value },
                });
            }}
          />
          <NumberField
            whole
            label={t('forms.to')}
            min={1}
            max={10}
            value={settings.scaleMax ?? 5}
            onChange={(value) => {
              if (value !== null)
                onEdit({
                  options: [],
                  settings: { ...settings, scaleMax: value },
                });
            }}
          />
        </div>
      )}
      {type === 'rating' && (
        <NumberField
          whole
          label={t('forms.stars')}
          min={2}
          max={10}
          value={settings.ratingMax ?? 5}
          onChange={(value) => {
            if (value !== null)
              onEdit({
                options: [],
                settings: { ...settings, ratingMax: value },
              });
          }}
        />
      )}
      {(type === 'linear_scale' || type === 'rating' || type === 'nps') && (
        <div className="grid gap-4 @md:grid-cols-2">
          <WordsField
            exact
            label={t('forms.lowLabel')}
            value={settings.minLabel ?? ''}
            max={80}
            onChange={(minLabel) => set({ minLabel })}
          />
          <WordsField
            exact
            label={t('forms.highLabel')}
            value={settings.maxLabel ?? ''}
            max={80}
            onChange={(maxLabel) => set({ maxLabel })}
          />
        </div>
      )}
      {isAnswerableQuestionType(type) && (
        <Toggle
          label={t('forms.required')}
          hint={t('forms.requiredHint')}
          checked={question.required}
          onChange={(required) => onEdit({ required })}
        />
      )}
    </li>
  );
}

function Options({
  options,
  onChange,
}: {
  options: Question['options'];
  onChange: (options: Question['options'], gone?: Gone) => void;
}) {
  const { t } = useI18n();
  const tooLong = useTooLong();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 font-medium text-sm">
        {t('forms.choices')}
      </legend>
      <ul className="space-y-2">
        {options.map((option, index) => {
          const name = `${t('forms.choice')} ${index + 1}`;
          return (
            <li key={option.id} className="flex items-center gap-1">
              <Input
                data-saves-itself=""
                aria-label={name}
                placeholder={name}
                autoComplete="off"
                value={typedIn(option.label) ?? plain(option.label)}
                onChange={(event) => {
                  const label = formText(event.target.value, MOST);
                  if (label !== null)
                    onChange(
                      options.map((one) =>
                        one === option ? { ...option, label } : one
                      )
                    );
                  else tooLong();
                }}
              />
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                disabled={!index}
                aria-label={`${name}: ${t('forms.up')}`}
                title={t('forms.up')}
                onClick={() => onChange(move(options, option.id, -1))}
              >
                <ArrowUp aria-hidden="true" className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                disabled={index === options.length - 1}
                aria-label={`${name}: ${t('forms.down')}`}
                title={t('forms.down')}
                onClick={() => onChange(move(options, option.id, 1))}
              >
                <ArrowDown aria-hidden="true" className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                disabled={options.length < 2}
                aria-label={`${name}: ${t('app.delete')}`}
                title={t('app.delete')}
                onClick={() =>
                  onChange(
                    options.filter((one) => one !== option),
                    'choice'
                  )
                }
              >
                <X aria-hidden="true" className="size-4" />
              </Button>
            </li>
          );
        })}
      </ul>
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          onChange([
            ...options,
            newOption(`${t('forms.choice')} ${options.length + 1}`),
          ])
        }
      >
        <Plus aria-hidden="true" />
        {t('forms.addChoice')}
      </Button>
    </fieldset>
  );
}
