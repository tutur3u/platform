import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { todayLine } from './ask-now';
import { modelSetting, type ModelSetting } from './chosen-model';
import { parseExamples } from './examples';
import { GENERATION_LIMITS } from './limits';
import { type GenerateInput, type GenerateRequest, type Generator, LOCALES, type Locale } from './types';

interface Service {
  generators: ReadonlyMap<string, Generator>;
  store: Store;
  now: () => number;
  still: (generator: Generator, model: string, setting: ModelSetting) => () => void;
}

/** What is asked for when records are written: checked, with the dataset, its examples and the model. Nothing is sent here. */
export function generatePlan(service: Service, request: GenerateRequest) {
  const generator = service.generators.get(request.provider);
  if (!generator) throw new LumenError('unknown_provider');
  const instruction = String(request.instruction ?? '').trim();
  if (!instruction || instruction.length > GENERATION_LIMITS.instruction) {
    throw new LumenError('invalid_instruction');
  }
  const { count } = request;
  if (!Number.isInteger(count) || count < 1 || count > GENERATION_LIMITS.count) {
    throw new LumenError('invalid_count');
  }
  const model = String(request.model || generator.defaultModel).trim();
  if (model.length > 120) throw new LumenError('invalid_model');
  const locale: Locale = LOCALES.find((item) => item === request.locale) ?? 'en';
  const collection = service.store.getCollection(request.collectionId);
  const examples = parseExamples(collection.fields, request.examples);
  const input = {
    instruction, count, model, locale, examples, today: todayLine(service.now(), locale),
    collectionName: collection.name,
    fields: collection.fields,
    still: service.still(generator, model, modelSetting(service.store, 'generate')),
  } satisfies Omit<GenerateInput, 'signal'>;
  return { generator, collection, input };
}
