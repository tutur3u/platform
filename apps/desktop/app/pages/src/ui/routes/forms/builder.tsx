import { ArrowDown, ArrowUp, Plus, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import {
  addQuestion,
  changeKind,
  copyOfQuestion,
  type Draft,
  editQuestion,
  editSection,
  type Kind,
  move,
  moveQuestion,
  newQuestion,
  newSection,
  type Problem,
  removeQuestion,
  removeSection,
  type Words,
} from './draft';
import { Choice, Toggle, WordsField } from './fields';
import { BLOCKS, ICONS, QUESTIONS } from './kinds';
import { QuestionCard } from './question-card';
import { Rules } from './rules';
import { type Gone, losesMore } from './undo';

/** The whole form, section by section. Every change goes up at once; the page saves it. */
export function Builder({
  draft,
  problems,
  words,
  onChange,
}: {
  draft: Draft;
  problems: Problem[];
  words: Words;
  /** `gone` names what one press took away, so that it can be undone. */
  onChange: (draft: Draft, gone?: Gone) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string>();
  /** The section whose menu for a new question is open. */
  const [adding, setAdding] = useState<string>();
  const added = useRef<string>(undefined);
  const at = (id: string) => problems.filter((problem) => problem.at === id);
  const add = (section: string, kind: Kind) => {
    const question = newQuestion(kind, words);
    onChange(
      addQuestion(
        draft,
        section,
        question,
        draft.sections
          .find(({ id }) => id === section)
          ?.questions.some(({ id }) => id === open)
          ? open
          : undefined
      )
    );
    setOpen(question.id);
    added.current = question.id;
    // The shared menu stays open after a choice, so it is closed here.
    setAdding(undefined);
  };
  /** After the menu has closed, the person can type the question at once. */
  const goToAdded = (event: Event) => {
    const field = document
      .getElementById(`question-${added.current}`)
      ?.querySelector('input');
    added.current = undefined;
    if (!field) return;
    event.preventDefault();
    field.focus();
  };
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <WordsField
          label={t('forms.name')}
          value={draft.title}
          max={4_000}
          placeholder={t('forms.untitled')}
          onChange={(title) => onChange({ ...draft, title })}
        />
        <WordsField
          long
          label={t('forms.about')}
          value={draft.description}
          max={16_000}
          onChange={(description) => onChange({ ...draft, description })}
        />
      </div>
      {draft.sections.map((section, index) => {
        const isOnly = draft.sections.length === 1;
        const place = `${t('forms.section')} ${index + 1}`;
        return (
          <section key={section.id} aria-label={place} className="space-y-3">
            <div className="flex items-center gap-1">
              <h2 className="mr-auto font-semibold text-sm">{place}</h2>
              {!isOnly && (
                <>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    disabled={!index}
                    aria-label={`${place}: ${t('forms.up')}`}
                    title={t('forms.up')}
                    onClick={() =>
                      onChange({
                        ...draft,
                        sections: move(draft.sections, section.id, -1),
                      })
                    }
                  >
                    <ArrowUp aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    disabled={index === draft.sections.length - 1}
                    aria-label={`${place}: ${t('forms.down')}`}
                    title={t('forms.down')}
                    onClick={() =>
                      onChange({
                        ...draft,
                        sections: move(draft.sections, section.id, 1),
                      })
                    }
                  >
                    <ArrowDown aria-hidden="true" className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`${place}: ${t('app.delete')}`}
                    title={t('app.delete')}
                    onClick={() =>
                      onChange(removeSection(draft, section.id), 'section')
                    }
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </>
              )}
            </div>
            <WordsField
              label={t('forms.sectionTitle')}
              value={section.title}
              max={2_000}
              onChange={(title) =>
                onChange(editSection(draft, section.id, { title }))
              }
            />
            <WordsField
              long
              label={t('forms.help')}
              value={section.description}
              max={8_000}
              onChange={(description) =>
                onChange(editSection(draft, section.id, { description }))
              }
            />
            {at(section.id).map(({ why }, n) => (
              <p key={n} className="text-destructive text-sm">
                {t(`forms.problem.${why}`)}
              </p>
            ))}
            <ul className="space-y-2">
              {section.questions.map((question, position) => (
                <QuestionCard
                  key={question.id}
                  question={question}
                  problems={at(question.id)}
                  isOpen={open === question.id}
                  onOpen={() => setOpen(question.id)}
                  isFirst={!index && !position}
                  isLast={
                    index === draft.sections.length - 1 &&
                    position === section.questions.length - 1
                  }
                  onEdit={(change, gone) =>
                    onChange(editQuestion(draft, question.id, change), gone)
                  }
                  onKind={(kind) => {
                    const next = changeKind(draft, question, kind, words);
                    const gone = losesMore(question, draft, next)
                      ? 'kind'
                      : undefined;
                    onChange(next, gone);
                  }}
                  onMove={(by) =>
                    onChange(moveQuestion(draft, section.id, question.id, by))
                  }
                  onRemove={() =>
                    onChange(
                      removeQuestion(draft, section.id, question.id),
                      'question'
                    )
                  }
                  onCopy={() => {
                    const copy = copyOfQuestion(question);
                    onChange(addQuestion(draft, section.id, copy, question.id));
                    setOpen(copy.id);
                  }}
                />
              ))}
            </ul>
            <DropdownMenu
              open={adding === section.id}
              onOpenChange={(isOpen) =>
                setAdding(isOpen ? section.id : undefined)
              }
            >
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <Plus aria-hidden="true" />
                  {t('forms.add')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-96 overflow-y-auto"
                onCloseAutoFocus={goToAdded}
              >
                <DropdownMenuLabel>{t('forms.questions')}</DropdownMenuLabel>
                {QUESTIONS.map((kind) => {
                  const Icon = ICONS[kind];
                  return (
                    <DropdownMenuItem
                      key={kind}
                      onSelect={() => add(section.id, kind)}
                    >
                      <Icon aria-hidden="true" />
                      {t(`forms.kind.${kind}`)}
                    </DropdownMenuItem>
                  );
                })}
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t('forms.blocks')}</DropdownMenuLabel>
                {BLOCKS.map((kind) => {
                  const Icon = ICONS[kind];
                  return (
                    <DropdownMenuItem
                      key={kind}
                      onSelect={() => add(section.id, kind)}
                    >
                      <Icon aria-hidden="true" />
                      {t(`forms.kind.${kind}`)}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
            {(!isOnly || draft.logicRules.length > 0) && (
              <Rules draft={draft} section={section} onChange={onChange} />
            )}
          </section>
        );
      })}
      <Button
        variant="outline"
        onClick={() =>
          onChange({
            ...draft,
            sections: [...draft.sections, newSection('', words)],
          })
        }
      >
        <Plus aria-hidden="true" />
        {t('forms.addSection')}
      </Button>
      <Settings draft={draft} onChange={onChange} />
    </div>
  );
}

function Settings({
  draft,
  onChange,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
}) {
  const { t } = useI18n();
  const { settings } = draft;
  const set = (change: Partial<Draft['settings']>) =>
    onChange({ ...draft, settings: { ...settings, ...change } });
  return (
    <section
      aria-label={t('forms.settings')}
      className="space-y-4 border-t pt-6"
    >
      <h2 className="font-semibold text-sm">{t('forms.settings')}</h2>
      <Choice
        label={t('forms.show')}
        value={settings.displayMode}
        options={[
          { value: 'one_question', label: t('forms.show.one') },
          { value: 'sections', label: t('forms.show.sections') },
        ]}
        onChange={(displayMode) => set({ displayMode })}
      />
      {settings.displayMode === 'one_question' && (
        <Toggle
          label={t('forms.advance')}
          hint={t('forms.advanceHint')}
          checked={settings.autoAdvance}
          onChange={(autoAdvance) => set({ autoAdvance })}
        />
      )}
      <Toggle
        label={t('forms.progress')}
        checked={settings.showProgressBar}
        onChange={(showProgressBar) => set({ showProgressBar })}
      />
      <Toggle
        label={t('forms.welcome')}
        checked={settings.welcomeEnabled}
        onChange={(welcomeEnabled) => set({ welcomeEnabled })}
      />
      {settings.welcomeEnabled && (
        <>
          <WordsField
            label={t('forms.welcomeTitle')}
            value={settings.welcomeTitle}
            max={120}
            onChange={(welcomeTitle) => set({ welcomeTitle })}
          />
          <WordsField
            long
            label={t('forms.welcomeText')}
            value={settings.welcomeDescription}
            max={600}
            onChange={(welcomeDescription) => set({ welcomeDescription })}
          />
          <WordsField
            exact
            label={t('forms.welcomeButton')}
            value={settings.welcomeButtonLabel}
            max={40}
            placeholder={t('forms.start')}
            onChange={(welcomeButtonLabel) => set({ welcomeButtonLabel })}
          />
        </>
      )}
      <WordsField
        exact
        label={t('forms.doneTitle')}
        value={settings.confirmationTitle}
        max={120}
        onChange={(confirmationTitle) => set({ confirmationTitle })}
      />
      <WordsField
        long
        label={t('forms.doneText')}
        value={settings.confirmationMessage}
        max={1_000}
        onChange={(confirmationMessage) => set({ confirmationMessage })}
      />
    </section>
  );
}
