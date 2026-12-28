import { Plus, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../../i18n';
import {
  type Draft,
  editRule,
  type Question,
  removeRule,
  type Rule,
  type Section,
} from './draft';
import { Choice, WordsField } from './fields';
import type { Gone } from './undo';
import {
  isAnswerableQuestionType,
  isFixedChoiceQuestionType,
  isOptionListQuestionType,
} from './web/block-utils';
import { plain } from './words';

const END = 'submit';
const ALWAYS = 'always';

/** Where people go after this section. Without a rule, on to the next one. */
export function Rules({
  draft,
  section,
  onChange,
}: {
  draft: Draft;
  section: Section;
  onChange: (draft: Draft, gone?: Gone) => void;
}) {
  const { t } = useI18n();
  const nameOf = (one: Section) =>
    plain(one.title) ||
    `${t('forms.section')} ${draft.sections.indexOf(one) + 1}`;
  const questions = section.questions.filter(({ type }) =>
    isAnswerableQuestionType(type)
  );
  const rules = draft.logicRules.filter((rule) =>
    rule.triggerType === 'section_end'
      ? rule.sourceSectionId === section.id
      : questions.some(({ id }) => id === rule.sourceQuestionId)
  );
  const add = () =>
    onChange({
      ...draft,
      logicRules: [
        ...draft.logicRules,
        {
          id: crypto.randomUUID(),
          triggerType: questions[0] ? 'question' : 'section_end',
          sourceQuestionId: questions[0]?.id ?? null,
          sourceSectionId: questions[0] ? null : section.id,
          operator: 'equals',
          comparisonValue: '',
          actionType: 'submit',
          targetSectionId: null,
        } satisfies Rule,
      ],
    });
  return (
    <div className="space-y-3 rounded-lg border border-dashed p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-muted-foreground text-sm">
          {t(rules.length ? 'forms.rules' : 'forms.noRules')}
        </p>
        <Button size="sm" variant="ghost" onClick={add}>
          <Plus aria-hidden="true" />
          {t('forms.addRule')}
        </Button>
      </div>
      {rules.map((rule) => {
        const question = questions.find(
          ({ id }) => id === rule.sourceQuestionId
        );
        const edit = (change: Partial<Rule>) =>
          onChange(editRule(draft, rule.id, change));
        return (
          <div
            key={rule.id}
            className="@container flex items-end gap-2 border-t pt-3"
          >
            <div className="grid min-w-0 flex-1 gap-3 @lg:grid-cols-2">
              <Choice
                label={t('forms.when')}
                value={question?.id ?? ALWAYS}
                options={[
                  { value: ALWAYS, label: t('forms.always') },
                  ...questions.map((one) => ({
                    value: one.id,
                    label: plain(one.title) || t('forms.untitledQuestion'),
                  })),
                ]}
                onChange={(value) =>
                  edit(
                    value === ALWAYS
                      ? {
                          triggerType: 'section_end',
                          sourceSectionId: section.id,
                          sourceQuestionId: null,
                          comparisonValue: '',
                        }
                      : {
                          triggerType: 'question',
                          sourceQuestionId: value,
                          sourceSectionId: null,
                          comparisonValue: '',
                          operator: 'equals',
                        }
                  )
                }
              />
              {question && (
                <Choice
                  label={t('forms.answer')}
                  value={rule.operator}
                  options={(isFixedChoiceQuestionType(question.type)
                    ? (['equals', 'not_equals'] as const)
                    : (['equals', 'not_equals', 'contains'] as const)
                  ).map((value) => ({ value, label: t(`forms.is.${value}`) }))}
                  onChange={(operator) => edit({ operator })}
                />
              )}
              {question && (
                <Compared
                  question={question}
                  value={rule.comparisonValue}
                  onChange={(comparisonValue) => edit({ comparisonValue })}
                />
              )}
              <Choice
                label={t('forms.then')}
                value={
                  rule.actionType === 'submit'
                    ? END
                    : (rule.targetSectionId ?? undefined)
                }
                options={[
                  ...draft.sections
                    .filter((one) => one !== section)
                    .map((one) => ({ value: one.id, label: nameOf(one) })),
                  { value: END, label: t('forms.end') },
                ]}
                onChange={(value) =>
                  edit(
                    value === END
                      ? { actionType: 'submit', targetSectionId: null }
                      : { actionType: 'go_to_section', targetSectionId: value }
                  )
                }
              />
            </div>
            <Button
              size="icon"
              variant="ghost"
              className="size-8 shrink-0"
              aria-label={t('forms.removeRule')}
              title={t('forms.removeRule')}
              onClick={() => onChange(removeRule(draft, rule.id), 'rule')}
            >
              <Trash2 aria-hidden="true" className="size-4" />
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function Compared({
  question,
  value,
  onChange,
}: {
  question: Question;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return isOptionListQuestionType(question.type) ? (
    <Choice
      label={t('forms.this')}
      value={value || undefined}
      options={question.options.map((option) => ({
        value: option.value,
        label: plain(option.label) || t('forms.choice'),
      }))}
      onChange={onChange}
    />
  ) : (
    <WordsField
      exact
      label={t('forms.this')}
      value={value}
      max={2_000}
      onChange={onChange}
    />
  );
}
