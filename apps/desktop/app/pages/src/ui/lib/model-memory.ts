import { readPreference, writePreference } from '../preferences';

/** The model last used with each source, and a short history of models typed for it. */
export function rememberedModel(providerId: string) {
  return readPreference(`lumen.model.${providerId}`) ?? '';
}

export function modelHistory(providerId: string): string[] {
  try {
    const value = JSON.parse(readPreference(`lumen.models.${providerId}`) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function rememberModel(providerId: string, model: string) {
  if (!model) return;
  writePreference(`lumen.model.${providerId}`, model);
  writePreference(`lumen.models.${providerId}`, JSON.stringify([model, ...modelHistory(providerId).filter((item) => item !== model)].slice(0, 8)));
}
