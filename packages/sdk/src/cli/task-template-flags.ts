const TASK_TEMPLATE_PRIORITIES = ['critical', 'high', 'normal', 'low'] as const;
const TASK_TEMPLATE_VISIBILITIES = ['private', 'workspace'] as const;

type TaskTemplatePriority = (typeof TASK_TEMPLATE_PRIORITIES)[number];
type TaskTemplateVisibility = (typeof TASK_TEMPLATE_VISIBILITIES)[number];

export function parseTaskTemplatePriority(value: string | undefined) {
  if (!value) return undefined;
  if (TASK_TEMPLATE_PRIORITIES.includes(value as TaskTemplatePriority)) {
    return value as TaskTemplatePriority;
  }

  throw new Error(
    'Invalid task template priority. Use critical, high, normal, or low.'
  );
}

export function parseTaskTemplateVisibility(value: string | undefined) {
  if (!value) return undefined;
  if (TASK_TEMPLATE_VISIBILITIES.includes(value as TaskTemplateVisibility)) {
    return value as TaskTemplateVisibility;
  }

  throw new Error(
    'Invalid task template visibility. Use private or workspace.'
  );
}
