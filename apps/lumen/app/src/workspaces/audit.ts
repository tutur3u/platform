import type { AuditStore } from '../audit/store';
import { LumenError } from '../errors';
import { LOCAL_PROVIDERS } from '../llm/local';
import { LLM_PROVIDERS } from '../llm/providers';
import { projectOf, settingName, withoutFolder } from '../preference-key';
import type { Preferences } from '../preferences';

const ACTION = 'PATCH /api/preferences';
/** Kept with the preferences, but only where someone was or what a page remembers, not something they chose. */
const REMEMBERED = new Set(['lumen.lastChat', 'lumen.askChanged', 'lumen.chatReturn', 'lumen.chat.removed', 'lumen.conversation.viewed',
  'lumen.guidanceFolded', 'lumen.questionOffer', 'lumen.homeQuestionsFolded', 'lumen.populate.runs', 'lumen.bubble.size', 'lumen.builds.looked', 'lumen.builds.told', 'lumen.builds.waited', 'lumen.voice.micNoted']);
/** Every setting that is recorded by its name. A new one belongs here, or in the list above. */
const CHOSEN = new Set(['lumen.betterModel', 'lumen.calendar.mode', 'lumen.classicPalette', 'lumen.conversation', 'lumen.design', 'lumen.embeddingOffer',
  'lumen.entryViews', 'lumen.experiments', 'lumen.explorerViews', 'lumen.graph.layout', 'lumen.graph.suggested', 'lumen.graph.views', 'lumen.hiddenTabs',
  'lumen.language', 'lumen.look', 'lumen.populate.provider', 'lumen.populate.settings', 'lumen.provider', 'lumen.recordSize', 'lumen.reduceMotion',
  'lumen.relativeTimes', 'lumen.review', 'lumen.sidebar', 'lumen.sorbetPreset', 'lumen.textSize', 'lumen.theme', 'lumen.themeProfiles',
  'lumen.voice.dictation', 'lumen.voice.microphone', 'lumen.voice.language', 'lumen.voice.name', 'lumen.voice.style', 'lumen.voice.talk',
  'lumen.voice.readEnglish', 'lumen.voice.readVietnamese', 'lumen.voice.readSpeed',
  ...[...LLM_PROVIDERS, ...LOCAL_PROVIDERS].flatMap(({ id }) => [`lumen.model.${id}`, `lumen.models.${id}`, `lumen.populate.models.${id}`])]);
export const isKnownSetting = (name: string) => CHOSEN.has(name) || REMEMBERED.has(name);

/** Saves preferences and records the name of each setting that really changed. The value is never recorded, nor a name Lumen does not know. Settings of an erased project are refused. */
export function changePreferences(preferences: Preferences, audit: Pick<AuditStore, 'append'>, input: Record<string, unknown>, goneOf?: (ids: string[]) => Set<string>, skip: (key: string) => boolean = () => false) {
  const before = { ...preferences.read() };
  let result;
  try {
    result = preferences.change(input, goneOf, skip);
  } catch (error) {
    // A refused name could be anything, even a token, so only the refusal is recorded.
    audit.append({ actor: 'user', action: ACTION, outcome: error instanceof LumenError ? error.code : 'error' });
    throw error;
  }
  const { gone = [] } = result;
  const changed = Object.keys(input).filter((key) => !gone.includes(projectOf(key) ?? '') && !skip(key) && before[key] !== input[key] && !REMEMBERED.has(settingName(key)));
  const lines = [...new Set(changed.map((key) => CHOSEN.has(settingName(key)) ? withoutFolder(key) : null))].map((entity) => ({ entity, outcome: 'accepted' }));
  if (gone.length) lines.push({ entity: null, outcome: 'workspace_missing' });
  let failed: unknown;
  // One line that cannot be written does not keep the others out.
  for (const line of lines) try { audit.append({ actor: 'user', action: ACTION, ...line }); } catch (error) { failed ??= error; }
  if (failed) throw failed;
  return result;
}
