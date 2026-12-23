import type { ModelSettings } from './model-options';
import { RECOMMENDED_MODELS, type RecommendedModel } from './recommended-models';

/** An installed LM Studio model that Lumen tested, in the tested build or another one. */
export interface TestedModel {
  name: string;
  /** Whether this is the very build that was tested. Null when the server does not say which one it is. */
  sameVersion: boolean | null;
  /** The build, such as Q4_K_M or 6-bit. */
  version: string | null;
  context: number;
  reasoning: 'off' | 'low';
  /** `own`: the person chose other values, which are kept. */
  settings: 'none' | 'tested' | 'own';
  /** The context it is loaded with now, when that is shorter than the tested one. */
  shortContext: number | null;
}

/** Words that tell builds and packages of the same model apart, not models. */
const BUILD = /^(?:gguf|mlx|awq|gptq|dwq|qat|it|i1|ud|(?:q|iq|pq)\d\w*|(?:fp|nvfp|mxfp|int)\d+\w*|b?f(?:16|32)|\d(?:\.\d)?-?bits?)$/;

/** A model's own name without its publisher and build. A fine-tune keeps its extra words, so it stays another model. */
export function modelIdentity(id: string) {
  const name = id.toLowerCase().replace(/@.*$/, '').replace(/^.*\//, '').replace(/\.gguf$/, '')
    // Q4_K_M and 6-bit are one word each.
    .replace(/(q\d)[-_](k)(?:[-_]([smlx]+))?/g, '$1$2$3').replace(/(q\d)[-_](xxs|xs|nl|[smx01])\b/g, '$1$2').replace(/(\d)-bit/g, '$1bit');
  return name.split(/[-_:\s]+/).filter((word) => word && !BUILD.test(word)).join('-');
}

const names = (model: RecommendedModel) => [model.lmstudio?.[0], model.ollama?.[0], model.name].flatMap((name) => name ? [modelIdentity(name)] : []);

export function testedModel(id: string): (RecommendedModel & Required<Pick<RecommendedModel, 'test' | 'context' | 'reasoning'>>) | undefined {
  const identity = modelIdentity(id);
  const found = RECOMMENDED_MODELS.find((model) => names(model).includes(identity));
  return found?.test && found.context && found.reasoning ? { ...found, test: found.test, context: found.context, reasoning: found.reasoning } : undefined;
}

export const testedSettings = ({ context, reasoning }: Pick<TestedModel, 'context' | 'reasoning'>) => ({ contextLength: context, reasoning });

const plainBuild = (build: string) => build.toLowerCase().replace(/[^a-z0-9.]/g, '');

export function describeTested(model: { id: string; build?: string; loadedContext?: number }, saved: ModelSettings): TestedModel | undefined {
  const found = testedModel(model.id);
  if (!found) return;
  const { name, context, reasoning, test } = found;
  const own = saved.contextLength !== undefined || saved.reasoning !== undefined;
  const asTested = saved.contextLength === context && saved.reasoning === reasoning;
  return {
    name, context, reasoning, sameVersion: model.build ? plainBuild(model.build) === plainBuild(test.build) : null,
    version: model.build ? model.build.replace(/^(\d+)[-_ ]?bits?$/i, '$1-bit') : null,
    settings: asTested ? 'tested' : own ? 'own' : 'none',
    shortContext: model.loadedContext && model.loadedContext < context ? model.loadedContext : null,
  };
}
