import { getMessages, type Locale } from '../../l10n';

export type TaskEstimatesTab = 'estimates' | 'labels';
export type EstimationType = 'fibonacci' | 'linear' | 'exponential' | 't-shirt';
export type EstimationMethodChoice = 'none' | EstimationType;

export interface TaskEstimateBoard {
  id: string;
  name?: string | null;
  estimationType: EstimationType | null;
  extendedEstimation: boolean;
  allowZeroEstimates: boolean;
  countUnestimatedIssues: boolean;
  readonly [extra: string]: unknown;
}

export interface TaskEstimateUpdateDraft {
  boardId: string;
  estimationType: EstimationType | null;
  extendedEstimation: boolean;
  allowZeroEstimates: boolean;
  countUnestimatedIssues: boolean;
  readonly [extra: string]: unknown;
}

export interface TaskLabel {
  id: string;
  name: string;
  color: string;
  readonly [extra: string]: unknown;
}

export interface TaskLabelDraft {
  id?: string;
  name: string;
  color: string;
  readonly [extra: string]: unknown;
}

const HEX_PATTERN = /^#?(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * Accepts 6-digit RGB or 8-digit ARGB hex strings with or without a leading `#`,
 * strips leading alpha bytes when 8 digits are supplied, and returns uppercase `#RRGGBB`.
 */
export function normalizeTaskLabelColor(
  raw: string | null | undefined
): string | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || !HEX_PATTERN.test(trimmed)) return null;
  const digits = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  const rgb = digits.length === 8 ? digits.slice(2) : digits;
  return `#${rgb.toUpperCase()}`;
}

export function estimationMethodLabel(
  locale: Locale,
  method: EstimationMethodChoice
): string {
  const m = getMessages(locale);
  switch (method) {
    case 'none':
      return m.taskEstimatesTypeNoneLabel;
    case 'fibonacci':
      return m.taskEstimatesTypeFibonacciLabel;
    case 'linear':
      return m.taskEstimatesTypeLinearLabel;
    case 'exponential':
      return m.taskEstimatesTypeExponentialLabel;
    case 't-shirt':
      return m.taskEstimatesTypeTshirtLabel;
  }
}

export function estimationMethodDescription(
  locale: Locale,
  method: EstimationMethodChoice,
  options: { isExtended: boolean; allowZeroEstimates: boolean }
): string {
  const m = getMessages(locale);
  const { isExtended, allowZeroEstimates } = options;
  switch (method) {
    case 'none':
      return m.taskEstimatesTypeNoneDescription;
    case 'fibonacci':
      if (isExtended) {
        return allowZeroEstimates
          ? m.taskEstimatesTypeFibonacciExtendedZeroEnabled
          : m.taskEstimatesTypeFibonacciExtendedZeroDisabled;
      }
      return allowZeroEstimates
        ? m.taskEstimatesTypeFibonacciStandardZeroEnabled
        : m.taskEstimatesTypeFibonacciStandardZeroDisabled;
    case 'linear':
      if (isExtended) {
        return allowZeroEstimates
          ? m.taskEstimatesTypeLinearExtendedZeroEnabled
          : m.taskEstimatesTypeLinearExtendedZeroDisabled;
      }
      return allowZeroEstimates
        ? m.taskEstimatesTypeLinearStandardZeroEnabled
        : m.taskEstimatesTypeLinearStandardZeroDisabled;
    case 'exponential':
      if (isExtended) {
        return allowZeroEstimates
          ? m.taskEstimatesTypeExponentialExtendedZeroEnabled
          : m.taskEstimatesTypeExponentialExtendedZeroDisabled;
      }
      return allowZeroEstimates
        ? m.taskEstimatesTypeExponentialStandardZeroEnabled
        : m.taskEstimatesTypeExponentialStandardZeroDisabled;
    case 't-shirt':
      if (isExtended) {
        return allowZeroEstimates
          ? m.taskEstimatesTypeTshirtExtendedZeroEnabled
          : m.taskEstimatesTypeTshirtExtendedZeroDisabled;
      }
      return allowZeroEstimates
        ? m.taskEstimatesTypeTshirtStandardZeroEnabled
        : m.taskEstimatesTypeTshirtStandardZeroDisabled;
  }
}
