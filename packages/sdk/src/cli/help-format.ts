export interface HelpTopic {
  commands?: string[];
  description?: string;
  examples?: string[];
  options?: string[];
  usage: string;
}

export function formatHelp(topic: HelpTopic, heading: string) {
  return [
    heading,
    '',
    topic.description,
    '',
    `Usage: ${topic.usage}`,
    topic.commands?.length
      ? ['', 'Commands:', ...topic.commands.map((line) => `  ${line}`)]
      : [],
    topic.options?.length
      ? ['', 'Options:', ...topic.options.map((line) => `  ${line}`)]
      : [],
    topic.examples?.length
      ? ['', 'Examples:', ...topic.examples.map((line) => `  ${line}`)]
      : [],
  ]
    .flat()
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n');
}

export function normalizeHelpAction(group: string, action?: string) {
  if (group !== 'tasks') {
    return action;
  }

  if (['complete', 'completed', 'mark-done'].includes(action || '')) {
    return 'done';
  }

  if (['archive', 'closed', 'mark-closed'].includes(action || '')) {
    return 'close';
  }

  if (['desc', 'descriptions'].includes(action || '')) {
    return 'description';
  }

  return action;
}

export function normalizeHelpGroup(group: string) {
  return group === 'devbox' ? 'box' : group;
}
