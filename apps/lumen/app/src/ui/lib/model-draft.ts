import { type ModelSetting, type ModelSettings, type ModelSettingsView, RANGES } from '../../local-ai/model-options';

/** What is typed in the form. Empty means the default. */
export type ModelDraft = Partial<Record<ModelSetting, string>>;

export const draftOf = (settings: ModelSettings): ModelDraft =>
  Object.fromEntries(Object.entries(settings).map(([name, value]) => [name, String(value)]));

/** The settings that differ from what is saved, and those that cannot be used. */
export function readDraft(draft: ModelDraft, view: Pick<ModelSettingsView, 'settings' | 'supported' | 'maxContext'>) {
  const changes: Record<string, number | string | null> = {};
  const invalid: ModelSetting[] = [];
  for (const name of view.supported) {
    const typed = (draft[name] ?? '').trim();
    const saved = view.settings[name];
    if (!typed) {
      if (saved !== undefined) changes[name] = null;
      continue;
    }
    if (!(name in RANGES)) {
      if (typed !== saved) changes[name] = typed;
      continue;
    }
    const [least, most, whole] = RANGES[name as keyof typeof RANGES];
    const value = Number(typed.replace(',', '.'));
    if (!Number.isFinite(value) || value < least || value > (name === 'contextLength' ? view.maxContext ?? most : most) || (whole && !Number.isInteger(value))) invalid.push(name);
    else if (value !== saved) changes[name] = value;
  }
  return { changes, invalid };
}
