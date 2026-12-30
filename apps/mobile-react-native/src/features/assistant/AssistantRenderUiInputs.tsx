import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Select,
  Text,
  TextArea,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import {
  collectRenderUiFilePaths,
  resolveRenderUiBindingPath,
  resolveRenderUiFieldKey,
  type RenderUiElementNode,
} from './assistantRenderUiParser';

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface RenderUiInteractiveContext {
  readonly testID: string;
  readonly locale: Locale;
  readonly canManage: boolean;
  readonly offline: boolean;
  readonly locked: boolean;
  readonly hasActionHandler: boolean;
  readonly formState: Readonly<Record<string, unknown>>;
  readonly pickedFiles: Readonly<Record<string, readonly string[]>>;
  readonly flippedCards: Readonly<Record<string, boolean>>;
  readonly quizAnswers: Readonly<Record<string, string>>;
  readonly onUpdateField: (key: string, value: unknown) => void;
  readonly onFlipCard: (cardKey: string, next: boolean) => void;
  readonly onSelectQuizAnswer: (quizKey: string, option: string) => void;
  readonly onUiAction: (label: string) => void;
  readonly onFormSubmit: (
    formElementId: string,
    title: string | null,
    explicitSubmitAction: string | null,
    submitParams: Record<string, unknown>,
    onSubmitPath: string | null,
    submitLabel: string
  ) => void;
  readonly onPickFiles?: (fieldKey: string) => void;
}

export interface RenderUiInteractiveElementProps {
  readonly elementId: string;
  readonly node: RenderUiElementNode;
  readonly renderedChildren: React.ReactNode;
  readonly ctx: RenderUiInteractiveContext;
}

/**
 * Renders interactive form, button, flashcard, and quiz elements for `AssistantRenderUiCard`.
 * Every input, textarea, and select receives a non-empty localized placeholder.
 */
export function AssistantRenderUiInteractiveElement({
  elementId,
  node,
  renderedChildren,
  ctx,
}: RenderUiInteractiveElementProps) {
  const theme = useTheme();
  const m = getMessages(ctx.locale);
  const { props, bindings } = node;

  switch (node.type) {
    case 'Form': {
      const submitParams = isRecord(props.submitParams)
        ? props.submitParams
        : {};
      const onSubmitPath = resolveRenderUiBindingPath(
        bindings.onSubmit ?? props.onSubmit
      );
      return (
        <Card style={{ gap: theme.space['3'] }}>
          {asString(props.title) ? (
            <Text variant="heading">{asString(props.title)}</Text>
          ) : null}
          {asString(props.description) ? (
            <Text variant="small" tone="muted">
              {asString(props.description)}
            </Text>
          ) : null}
          {renderedChildren}
          <Button
            testID={`${ctx.testID}-form-submit-${elementId}`}
            label={
              asString(props.submitLabel) || m.assistantRenderUiSubmitAction
            }
            variant="primary"
            fullWidth
            loading={ctx.locked}
            disabled={
              !ctx.canManage ||
              ctx.offline ||
              ctx.locked ||
              !ctx.hasActionHandler
            }
            onPress={() =>
              ctx.onFormSubmit(
                elementId,
                asString(props.title) || null,
                asString(props.submitAction) || null,
                submitParams,
                onSubmitPath,
                asString(props.submitLabel) || m.assistantRenderUiSubmitAction
              )
            }
          />
        </Card>
      );
    }

    case 'Input': {
      const key = resolveRenderUiFieldKey(props, bindings, 'value');
      const current = String(ctx.formState[key] ?? props.value ?? '');
      const placeholder =
        asString(props.placeholder).trim() ||
        m.assistantRenderUiInputPlaceholder;
      return (
        <TextField
          testID={`${ctx.testID}-input-${key}`}
          label={asString(props.label) || undefined}
          placeholder={placeholder}
          value={current}
          editable={ctx.canManage && !ctx.locked}
          keyboardType={props.type === 'number' ? 'decimal-pad' : 'default'}
          onChangeText={(next) => ctx.onUpdateField(key, next)}
        />
      );
    }

    case 'Textarea': {
      const key = resolveRenderUiFieldKey(props, bindings, 'value');
      const current = String(ctx.formState[key] ?? props.value ?? '');
      const placeholder =
        asString(props.placeholder).trim() ||
        m.assistantRenderUiInputPlaceholder;
      return (
        <TextArea
          testID={`${ctx.testID}-textarea-${key}`}
          label={asString(props.label) || undefined}
          placeholder={placeholder}
          value={current}
          editable={ctx.canManage && !ctx.locked}
          onChangeText={(next) => ctx.onUpdateField(key, next)}
        />
      );
    }

    case 'Checkbox': {
      const key = resolveRenderUiFieldKey(props, bindings, 'checked');
      const checked =
        typeof ctx.formState[key] === 'boolean'
          ? (ctx.formState[key] as boolean)
          : props.checked === true;
      return (
        <Checkbox
          testID={`${ctx.testID}-checkbox-${key}`}
          label={asString(props.label)}
          checked={checked}
          disabled={!ctx.canManage || ctx.locked}
          onChange={(next) => ctx.onUpdateField(key, next)}
        />
      );
    }

    case 'CheckboxGroup': {
      const key = resolveRenderUiFieldKey(props, bindings, 'values');
      const rawSelected = Array.isArray(ctx.formState[key])
        ? (ctx.formState[key] as unknown[])
        : Array.isArray(props.values)
          ? (props.values as unknown[])
          : [];
      const selectedSet = new Set(rawSelected.map(String));
      const options = (
        Array.isArray(props.options) ? props.options : []
      ).filter(isRecord);
      return (
        <View style={{ gap: theme.space['1'] }}>
          {asString(props.label) ? (
            <Text variant="ui-sm">{asString(props.label)}</Text>
          ) : null}
          {options.map((opt, idx) => {
            const val = String(opt.value ?? '');
            return (
              <Checkbox
                key={`${val}-${idx}`}
                label={asString(opt.label)}
                checked={selectedSet.has(val)}
                disabled={!ctx.canManage || ctx.locked}
                onChange={(checked) => {
                  const next = new Set(selectedSet);
                  if (checked) next.add(val);
                  else next.delete(val);
                  ctx.onUpdateField(key, Array.from(next));
                }}
              />
            );
          })}
        </View>
      );
    }

    case 'RadioGroup':
    case 'Select': {
      const key = resolveRenderUiFieldKey(props, bindings, 'value');
      const current =
        ctx.formState[key] !== undefined
          ? String(ctx.formState[key])
          : props.value !== undefined && props.value !== null
            ? String(props.value)
            : null;
      const options: readonly SelectOption<string>[] = (
        Array.isArray(props.options) ? props.options : []
      )
        .filter(isRecord)
        .map((opt) => ({
          value: String(opt.value ?? ''),
          label: asString(opt.label) || String(opt.value ?? ''),
        }));
      const placeholder =
        asString(props.placeholder).trim() ||
        m.assistantRenderUiSelectPlaceholder;
      return (
        <Select<string>
          testID={`${ctx.testID}-select-${key}`}
          label={asString(props.label) || undefined}
          placeholder={placeholder}
          closeLabel={m.commonClose}
          value={current}
          options={options}
          disabled={!ctx.canManage || ctx.locked}
          onChange={(next) => ctx.onUpdateField(key, next)}
        />
      );
    }

    case 'FileAttachmentInput': {
      const key = resolveRenderUiFieldKey(props, bindings, 'value');
      const files = collectRenderUiFilePaths(ctx.pickedFiles[key]);
      return (
        <View style={{ gap: theme.space['1.5'] }}>
          {asString(props.label) ? (
            <Text variant="ui-sm">{asString(props.label)}</Text>
          ) : null}
          <Button
            testID={`${ctx.testID}-file-pick-${key}`}
            label={m.assistantRenderUiChooseFiles}
            variant="secondary"
            size="sm"
            disabled={!ctx.canManage || !ctx.onPickFiles || ctx.locked}
            onPress={() => ctx.onPickFiles?.(key)}
          />
          {files.length > 0 ? (
            <View style={[styles.wrapRow, { gap: theme.space['1'] }]}>
              {files.map((p, idx) => (
                <Badge key={`${p}-${idx}`} label={p.split('/').pop() || p} />
              ))}
            </View>
          ) : null}
        </View>
      );
    }

    case 'Button': {
      const actionId = asString(props.action);
      const label = asString(props.label) || m.assistantRenderUiSubmitAction;
      return (
        <Button
          testID={`${ctx.testID}-button-${elementId}`}
          label={label}
          variant="secondary"
          size="sm"
          disabled={
            !actionId ||
            !ctx.canManage ||
            ctx.offline ||
            ctx.locked ||
            !ctx.hasActionHandler
          }
          onPress={() => ctx.onUiAction(label)}
        />
      );
    }

    case 'Flashcard':
    case 'MultiFlashcard': {
      const cards =
        node.type === 'Flashcard'
          ? [{ front: asString(props.front), back: asString(props.back) }]
          : (Array.isArray(props.flashcards) ? props.flashcards : [])
              .filter(isRecord)
              .map((c) => ({
                front: asString(c.front),
                back: asString(c.back),
              }));
      return (
        <View style={{ gap: theme.space['2'] }}>
          {asString(props.title) ? (
            <Text variant="heading">{asString(props.title)}</Text>
          ) : null}
          {cards.map((card, idx) => {
            const cardKey = `${elementId}-${idx}`;
            const showBack = ctx.flippedCards[cardKey] === true;
            return (
              <Card
                key={cardKey}
                testID={`${ctx.testID}-flashcard-${cardKey}`}
                accessibilityLabel={m.assistantRenderUiTapToFlip}
                onPress={() => ctx.onFlipCard(cardKey, !showBack)}
              >
                <Text variant="body">{showBack ? card.back : card.front}</Text>
              </Card>
            );
          })}
        </View>
      );
    }

    case 'Quiz':
    case 'MultiQuiz': {
      const quizzes =
        node.type === 'Quiz'
          ? [props]
          : (Array.isArray(props.quizzes) ? props.quizzes : []).filter(
              isRecord
            );
      return (
        <View style={{ gap: theme.space['2'] }}>
          {asString(props.title) ? (
            <Text variant="heading">{asString(props.title)}</Text>
          ) : null}
          {quizzes.map((quiz, idx) => {
            const qKey = `${elementId}-${idx}`;
            const chosen = ctx.quizAnswers[qKey] ?? null;
            const options = Array.isArray(quiz.options)
              ? quiz.options.map(String)
              : [];
            const answer =
              quiz.correctAnswer !== undefined && quiz.correctAnswer !== null
                ? String(quiz.correctAnswer)
                : quiz.answer !== undefined && quiz.answer !== null
                  ? String(quiz.answer)
                  : null;
            const isCorrect =
              chosen !== null && answer !== null && chosen === answer;
            return (
              <Card key={qKey} style={{ gap: theme.space['2'] }}>
                <Text variant="ui">{asString(quiz.question)}</Text>
                <View style={{ gap: theme.space['1'] }}>
                  {options.map((opt) => (
                    <Button
                      key={opt}
                      label={opt}
                      size="sm"
                      variant={chosen === opt ? 'primary' : 'outline'}
                      onPress={() => ctx.onSelectQuizAnswer(qKey, opt)}
                    />
                  ))}
                </View>
                {chosen !== null && answer !== null ? (
                  <View style={{ gap: 4 }}>
                    <Badge
                      label={
                        isCorrect
                          ? m.assistantRenderUiQuizCorrect
                          : m.assistantRenderUiQuizTryAgain
                      }
                      tone={isCorrect ? 'green' : 'orange'}
                    />
                    {asString(quiz.explanation) ? (
                      <Text variant="small" tone="muted">
                        {asString(quiz.explanation)}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>
      );
    }

    default:
      return null;
  }
}

export const INTERACTIVE_RENDER_UI_TYPES = new Set([
  'Form',
  'Input',
  'Textarea',
  'Checkbox',
  'CheckboxGroup',
  'RadioGroup',
  'Select',
  'FileAttachmentInput',
  'Button',
  'Flashcard',
  'MultiFlashcard',
  'Quiz',
  'MultiQuiz',
]);

const styles = StyleSheet.create({
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
