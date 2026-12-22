import { Check, Download, Search, X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useId, useMemo, useState } from 'react';
import {
  filterDiscoverableModels,
  filterInstalledModels,
  findInstalledModel,
  isLoopbackBaseURL,
  isSafeLocalModelId,
  isSafePullModelName,
  type ModelPurpose,
} from '../../local-ai/catalog';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { useI18n } from '../i18n';
import type { SettingValues } from '../settings-api';
import type { LocalModelInfo, LocalProviderStatus } from '../types';
import { filesize } from './local-job-progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

interface Props {
  provider: LocalProviderStatus & { id: RuntimeId };
  settings?: SettingValues;
  busy: boolean;
  activeModel?: string;
  onPull: (model: string, purpose: ModelPurpose) => void;
  onUse: (model: string, purpose: ModelPurpose) => void;
}

function assignedPurposes(providerId: RuntimeId, modelId: string, settings?: SettingValues): ModelPurpose[] {
  if (!settings) return [];
  const roles: ModelPurpose[] = [];
  if (settings['default.generate.provider'] === providerId && settings['default.generate.model'] === modelId) roles.push('generate');
  if (settings['default.ask.provider'] === providerId && settings['default.ask.model'] === modelId) roles.push('ask');
  if (settings['embeddings.provider'] === providerId && settings['embeddings.model'] === modelId) roles.push('embeddings');
  return roles;
}

function isPurposeCompatible(model: LocalModelInfo, purpose: ModelPurpose): boolean {
  if (!model.kind) return true;
  return purpose === 'embeddings' ? model.kind === 'embedding' : model.kind === 'chat';
}

/**
 * Discovers installed local models, lets users search and filter a curated catalog,
 * and offers one-click Use or Download actions alongside a validated custom model input.
 */
export function LocalModelDiscovery({ provider, settings, busy, activeModel, onPull, onUse }: Props) {
  const { t, language } = useI18n();
  const ids = useId();
  const [purpose, setPurpose] = useState<ModelPurpose>('generate');
  const [search, setSearch] = useState('');
  const [customModel, setCustomModel] = useState('');

  const loopback = isLoopbackBaseURL(provider.baseURL);
  const installedFiltered = useMemo(
    () => filterInstalledModels(provider.models, search),
    [provider.models, search]
  );
  const discoverable = useMemo(
    () => filterDiscoverableModels(provider.id, { query: search, purpose }),
    [provider.id, search, purpose]
  );

  const trimmedCustom = customModel.trim();
  const customInstalled = findInstalledModel(provider.id, provider.models, trimmedCustom);
  const customValid = !trimmedCustom || (customInstalled ? isSafeLocalModelId(customInstalled.id) : isSafePullModelName(provider.id, trimmedCustom));

  const purposeLabel = (role: ModelPurpose) =>
    role === 'generate' ? t('generate.title') : role === 'ask' ? t('ask.title') : t('embeddings.title');

  return (
    <div className="space-y-3">
      {!loopback && (
        <p role="status" className="rounded-md border border-dashed px-3 py-2 text-muted-foreground text-xs">
          {t('local.remoteNotice', { url: provider.baseURL })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('local.searchModels')}
            aria-label={t('local.searchModels')}
            className="h-8 pr-8 pl-8 text-xs"
            spellCheck={false}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label={t('local.clearSearch')}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <Select value={purpose} onValueChange={(value) => setPurpose(value as ModelPurpose)}>
          <SelectTrigger className="h-8 w-full text-xs sm:w-48" aria-label={t('local.modelPurpose')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="generate">{t('generate.title')}</SelectItem>
            <SelectItem value="ask">{t('ask.title')}</SelectItem>
            <SelectItem value="embeddings">{t('embeddings.title')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Auto-discovered installed models */}
      <div className="space-y-1.5">
        <p className="font-medium text-muted-foreground text-xs">
          {t('local.installedHeading', { name: provider.label, n: provider.models.length })}
        </p>
        {provider.models.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-2 text-muted-foreground text-xs">
            {t('local.installedEmpty')}
          </p>
        ) : installedFiltered.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t('local.noMatchingModels')}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {installedFiltered.map((item) => {
              const roles = assignedPurposes(provider.id, item.id, settings);
              const activeForPurpose = roles.includes(purpose);
              const compatible = isPurposeCompatible(item, purpose);
              const meta = [item.detail, item.sizeBytes ? filesize(item.sizeBytes, language) : undefined].filter(Boolean).join(' · ');
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium font-mono text-xs" title={item.id}>{item.id}</span>
                      {item.loaded && <Badge variant="secondary">{t('local.loaded')}</Badge>}
                      {roles.map((role) => (
                        <Badge key={role} variant="success">{purposeLabel(role)}</Badge>
                      ))}
                    </div>
                    {meta && <p className="truncate text-muted-foreground text-xs">{meta}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!compatible && item.kind ? (
                      <Badge variant="outline">
                        {t('local.incompatiblePurpose', { kind: t(`local.kind.${item.kind}`) })}
                      </Badge>
                    ) : activeForPurpose ? (
                      <Badge variant="success">
                        <Check className="mr-1 size-3" aria-hidden="true" />
                        {t('local.inUse')}
                      </Badge>
                    ) : loopback ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        aria-label={`${t('local.useAction')} ${item.id}`}
                        onClick={() => onUse(item.id, purpose)}
                      >
                        {t('local.useAction')}
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Curated discoverable models with one-click download or use */}
      <div className="space-y-1.5">
        <p className="font-medium text-muted-foreground text-xs">{t('local.discoverHeading')}</p>
        {discoverable.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t('local.noMatchingModels')}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {discoverable.map((item) => {
              const matched = findInstalledModel(provider.id, provider.models, item.id);
              const roles = matched ? assignedPurposes(provider.id, matched.id, settings) : [];
              const activeForPurpose = roles.includes(purpose);
              const downloadingThis = busy && activeModel === item.id;
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-xs">{item.name}</span>
                      {item.recommended && <Badge variant="secondary">{t('local.recommended')}</Badge>}
                      <Badge variant="outline">{t(`local.tier.${item.tier}`)}</Badge>
                      {matched && <Badge variant="success">{t('local.installed')}</Badge>}
                    </div>
                    <p className="truncate text-muted-foreground text-xs">
                      <span className="font-mono">{item.id}</span>
                      {' · '}
                      {item.parameterSize}
                      {' · '}
                      {filesize(item.sizeBytes, language)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {activeForPurpose ? (
                      <Badge variant="success">
                        <Check className="mr-1 size-3" aria-hidden="true" />
                        {t('local.inUse')}
                      </Badge>
                    ) : matched ? (
                      loopback ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          aria-label={`${t('local.useAction')} ${item.name}`}
                          onClick={() => onUse(matched.id, purpose)}
                        >
                          {t('local.useAction')}
                        </Button>
                      ) : null
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy || !loopback}
                        aria-label={`${t('local.downloadAction')} ${item.name}`}
                        onClick={() => onPull(item.id, purpose)}
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        {downloadingThis ? t('local.downloading') : t('local.downloadAction')}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Custom model name pull / use with live validation */}
      <div className="space-y-1.5">
        <label htmlFor={`${ids}-custom`} className="block font-medium text-muted-foreground text-xs">
          {t('local.customHeading')}
        </label>
        <form
          className="flex flex-wrap gap-2"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!trimmedCustom || !customValid || !loopback) return;
            if (customInstalled) {
              onUse(customInstalled.id, purpose);
            } else {
              onPull(trimmedCustom, purpose);
            }
          }}
        >
          <Input
            id={`${ids}-custom`}
            aria-label={t('local.modelName')}
            aria-invalid={!customValid || undefined}
            placeholder={provider.id === 'ollama' ? 'qwen3:0.6b' : 'ibm/granite-4-micro'}
            list={`${ids}-models`}
            value={customModel}
            onChange={(event) => setCustomModel(event.target.value)}
            className="min-w-32 flex-1 font-mono text-xs"
            maxLength={200}
            spellCheck={false}
          />
          <datalist id={`${ids}-models`}>
            {provider.models.map(({ id }) => <option key={id} value={id} />)}
          </datalist>
          <Button type="submit" variant="secondary" disabled={!trimmedCustom || !customValid || busy || !loopback}>
            {!customInstalled && trimmedCustom ? <Download className="size-3.5" aria-hidden="true" /> : null}
            {t(!trimmedCustom ? 'local.addModel' : customInstalled ? 'local.useModel' : 'local.downloadModel')}
          </Button>
        </form>
        {!customValid && (
          <p role="alert" className="text-destructive text-xs">{t('error.local_model_name')}</p>
        )}
      </div>
    </div>
  );
}
