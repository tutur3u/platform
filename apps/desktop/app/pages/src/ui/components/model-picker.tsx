import { LoadingWord } from './loading';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, ChevronsUpDown, RefreshCw } from '@tuturuuu/icons/lucide';
import { catalogQuery, usePrice, useRefreshCatalog } from '../model-catalog-api';
import type { CatalogModel } from '../../model-catalog/types';
import { CatalogEmpty } from './catalog-empty';
import { Button } from '@tuturuuu/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { type ReactNode, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { modelTitle } from '../lib/local-model-list';
import { sourcePart } from '../lib/model-sources';
import { modelHistory } from '../lib/model-memory';
import { KeyChoice } from './key-choice';
import type { LocalProviderStatus, ProviderInfo } from '../types';

const CAPABILITIES = ['reasoning', 'vision', 'structured-output', 'tool-use', 'file-input', 'video-input', 'audio-input'] as const;

export const localStatusQuery = (id: string) => ({
  queryKey: ['local-provider', id],
  queryFn: () => api<LocalProviderStatus>(`/api/local-providers/${id}`),
  staleTime: 10_000,
});

/**
 * Chooses a model: a local server's installed models, or a cloud provider's default, the
 * chosen one and the models used with it before. Any other name can be typed. `compact` keeps the picker
 * one control high, for a composer: the chosen model's details, and a local server that
 * does not answer, are shown inside the picker when it is opened instead of below it.
 */
export function ModelPicker({
  history,
  id,
  provider,
  value,
  onChange,
  providerChoice,
  compact = false,
  kind = 'chat',
}: {
  id: string;
  history?: string[];
  provider: ProviderInfo;
  value: string;
  onChange: (model: string) => void;
  providerChoice?: { mark: ReactNode; menu: ReactNode };
  compact?: boolean;
  /** What the model is for. Installed models that cannot do it are left out. */
  kind?: 'chat' | 'embedding';
}) {
  const { t, language, errorMessage } = useI18n();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const local = useQuery({ ...localStatusQuery(provider.id), enabled: provider.local });

  const catalog = useQuery({ ...catalogQuery, enabled: !provider.local });
  const refresh = useRefreshCatalog();
  const models = catalog.data?.models ?? [];
  const catalogModels = models.filter((item) => item.provider === provider.id);
  const listed: { id: string; title?: string; detail?: string; catalog?: CatalogModel }[] = provider.local
    ? (local.data?.models ?? []).filter((item) => !item.kind || item.kind === kind).map((item) => ({ ...item, title: modelTitle(item.id, item) }))
    : [...new Set([provider.defaultModel, value, ...(history ?? modelHistory(provider.id)), ...catalogModels.map((item) => item.model)].filter(Boolean))]
      .map((model) => ({ id: model, catalog: catalogModels.find((item) => item.model === model) }));
  const displayed = listed.find((item) => item.id === value)?.catalog;
  const labels = new Intl.NumberFormat(language, { notation: 'compact' });
  const price = usePrice();
  const custom = typed.trim() && !listed.some((model) => model.id === typed.trim()) ? typed.trim() : '';

  const offline = provider.local && local.data && local.data.state !== 'running'
    ? <LocalOffline status={local.data} onRetry={() => void local.refetch()} retrying={local.isFetching} />
    : null;
  if (offline && !compact) return offline;

  const details = (
    <>
      {provider.local && value && <p>{t('catalog.localPrice')}</p>}
      {displayed && (
        <>
          <p>{[displayed.context ? t('catalog.context', { n: labels.format(displayed.context) }) : '', price(displayed)].filter(Boolean).join(' · ')}</p>
          <p>{displayed.capabilities.flatMap((tag) => {
            const label = CAPABILITIES.find((item) => item === tag);
            return label ? [t(`catalog.tag.${label}`)] : [];
          }).join(' · ')}</p>
        </>
      )}
    </>
  );
  const hasDetails = Boolean((provider.local && value) || displayed);

  if (offline && local.data) {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" id={id} variant="outline" className="w-full min-w-0 justify-between font-normal text-muted-foreground">
            {providerChoice?.mark}
            <span className="min-w-0 truncate">
              {local.data.state === 'offline' ? t('local.offline', { name: local.data.label }) : t('local.error', { name: local.data.label })}
            </span>
            <ChevronsUpDown className="size-4 opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-2" align="start">
          {providerChoice?.menu}
          {offline}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <div className="min-w-0">
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" id={id} variant="outline" role="combobox" aria-expanded={open} title={value || t('models.choose')} className="w-full min-w-0 justify-between font-normal">
          {providerChoice?.mark}
          <span className={value ? 'min-w-0 flex-1 truncate text-left' : 'min-w-0 flex-1 truncate text-left text-muted-foreground'}>
            {(value && (listed.find((item) => item.id === value)?.title ?? value)) || (provider.local && local.isLoading ? <LoadingWord srLabel={t('models.loading')} /> : t('models.choose'))}
          </span>
          <ChevronsUpDown className="size-4 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-[min(20rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-y-auto p-0 max-h-(--radix-popover-content-available-height)" align="start">
        {providerChoice?.menu}
        <Command>
          <CommandInput placeholder={t('models.search')} value={typed} onValueChange={setTyped} />
          <CommandList>
            <CommandEmpty>{provider.local ? t('models.noneInstalled') : t('models.typeName')}</CommandEmpty>
            {listed.length > 0 && (
              <CommandGroup heading={provider.local ? t('models.installed', { n: listed.length }) : t('models.suggested')}>
                {listed.map((model) => (
                  <CommandItem
                    key={model.id}
                    value={model.id}
                    title={[model.catalog?.name, model.id, model.catalog ? price(model.catalog) : model.detail].filter(Boolean).join(' · ')}
                    keywords={model.catalog ? [model.catalog.name, ...model.catalog.capabilities] : model.title ? [model.title] : undefined}
                    onSelect={() => {
                      onChange(model.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={value === model.id ? 'opacity-100' : 'opacity-0'} aria-hidden="true" />
                    <span className="min-w-0 truncate">{model.catalog?.name ?? model.title ?? model.id}</span>
                    {(model.catalog?.context || model.detail) && (
                      <span className="ml-auto max-w-20 shrink-0 truncate text-muted-foreground text-xs">
                        {model.catalog?.context ? labels.format(model.catalog.context) : model.detail}
                      </span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {custom && (
              <CommandGroup heading={t('models.other')}>
                <CommandItem
                  value={`custom:${custom}`}
                  onSelect={() => {
                    onChange(custom);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 truncate" title={t('models.use', { name: custom })}>{t('models.use', { name: custom })}</span>
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        {compact && (hasDetails || !provider.local) && (
          <div className="space-y-1 border-t px-3 py-2 text-muted-foreground text-xs">
            {!provider.local && <KeyChoice provider={provider.id} id={`${id}-key`} />}
            {details}
          </div>
        )}
        {provider.local ? (
          <div className="flex flex-wrap items-center justify-between gap-1 border-t p-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => void local.refetch()} disabled={local.isFetching} aria-label={t('local.refreshModels')}>
              <RefreshCw className={local.isFetching ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" />
              {t('app.refresh')}
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/settings" search={{ settingsTab: 'models', settingsPart: sourcePart(provider.id) }} onClick={() => setOpen(false)}>
                {t('local.manageModels')}
              </Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-1 border-t p-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => refresh.mutate()} disabled={refresh.isPending} aria-label={t('catalog.refresh')}>
              <RefreshCw className={refresh.isPending ? 'animate-spin' : undefined} aria-hidden="true" />{t('app.refresh')}
            </Button>
            {refresh.error ? <p className="px-2 text-destructive text-xs" role="alert">{errorMessage(refresh.error)}</p> : <CatalogEmpty busy={refresh.isPending} className="px-2 text-xs" />}
          </div>
        )}
      </PopoverContent>
    </Popover>
    {!compact && !provider.local && <KeyChoice provider={provider.id} id={`${id}-key`} />}
    {!compact && hasDetails && <div className="mt-1 space-y-1 text-muted-foreground text-xs">{details}</div>}
    </div>
  );
}

/** What to do when a local server does not answer. */
export function LocalOffline({
  status,
  onRetry,
  retrying,
}: {
  status: LocalProviderStatus;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useI18n();
  const hint = status.id === 'ollama' ? 'ollama serve' : 'lms server start';
  return (
    <div className="space-y-3 rounded-lg border border-dashed p-4" role="status">
      <p className="font-medium text-sm">
        {status.state === 'offline' ? t('local.offline', { name: status.label }) : t('local.error', { name: status.label })}
      </p>
      <p className="text-muted-foreground text-sm">
        {t('local.startWith')} <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{hint}</code>
        <span className="mt-1 block truncate">{t('local.address', { url: status.baseURL })}</span>
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={retrying ? 'animate-spin' : undefined} aria-hidden="true" />
          {t('local.retry')}
        </Button>
        <Button size="sm" variant="ghost" asChild>
          <Link to="/settings" search={{ settingsTab: 'models', settingsPart: sourcePart(status.id) }}>
            {t('local.change')}
          </Link>
        </Button>
      </div>
    </div>
  );
}
