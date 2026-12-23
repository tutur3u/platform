import { Cog, Gauge } from '@tuturuuu/icons/lucide';
import { type ReactNode, useMemo } from 'react';
import { useI18n } from '../i18n';
import { MODEL_SOURCES, MODEL_TOOLS } from '../lib/model-sources';
import { ProviderMark } from './provider-mark';

const TOOL_ICONS = { hardware: Gauge, engines: Cog } as const;
export interface ModelPage { part: string; label: string; words: string; mark: () => ReactNode }

/** Every page inside Models: the sources, then the pages about this computer. */
export function useModelPages(): ModelPage[] {
  const { t } = useI18n();
  return useMemo(() => [
    ...MODEL_SOURCES.map((item) => ({ part: item.part, label: item.label, words: item.words, mark: () => <ProviderMark provider={item.id} /> })),
    ...MODEL_TOOLS.map((item) => {
      const Icon = TOOL_ICONS[item.part];
      return { part: item.part, label: t(item.title), words: t(item.words), mark: () => <Icon aria-hidden="true" /> };
    }),
  ], [t]);
}
