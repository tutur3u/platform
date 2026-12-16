'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  createHostedPlayground,
  listHostedPlaygrounds,
} from '@tuturuuu/internal-api/playgrounds';
import type {
  PlaygroundIndex,
  PlaygroundLanguage,
} from '@tuturuuu/types/primitives/playgrounds';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { PlaygroundList } from './playground-list';
export function PlaygroundCatalog({
  wsId,
  initial,
}: {
  wsId: string;
  initial: PlaygroundIndex;
}) {
  const t = useTranslations('programmingPlayground');
  const router = useRouter();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<PlaygroundLanguage>('python');
  const [search, setSearch] = useState('');
  const query = useQuery({
    queryKey: ['hosted-playgrounds', initial.actorId],
    queryFn: () => listHostedPlaygrounds(),
    initialData: initial,
    refetchInterval: 30_000,
  });
  const create = useMutation({
    mutationFn: () => createHostedPlayground({ name, language }),
    onSuccess: (result) =>
      router.push(`/${wsId}/programming/playgrounds/${result.id}`),
  });
  const data = query.data;
  const term = search.trim().toLowerCase();
  const matches = data.projects.filter(
    (project) =>
      !term ||
      project.name.toLowerCase().includes(term) ||
      project.language.includes(term)
  );
  return (
    <section className="space-y-6">
      <header className="space-y-2">
        <h1 className="font-semibold text-2xl">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </header>
      {!data.allowed ? (
        <div className="rounded-xl border p-6">
          <h2 className="font-medium">{t('paidRequired')}</h2>
          <p className="mt-2 text-muted-foreground text-sm">
            {t('benefitHint')}
          </p>
        </div>
      ) : (
        <form
          className="grid gap-3 rounded-xl border p-4 sm:grid-cols-[1fr_12rem_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <Label className="space-y-2">
            {t('name')}
            <Input
              required
              maxLength={80}
              placeholder={t('namePlaceholder')}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Label>
          <Label className="space-y-2">
            {t('language')}
            <Select
              value={language}
              onValueChange={(value) =>
                setLanguage(value as PlaygroundLanguage)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {data.languages.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Label>
          <Button
            type="submit"
            className="self-end"
            disabled={
              create.isPending ||
              !data.languages.includes(language) ||
              !name.trim()
            }
          >
            {t('create')}
          </Button>
          {!data.languages.length && (
            <p role="status" className="text-muted-foreground text-sm">
              {t('noRunners')}
            </p>
          )}
          {create.isError && <p role="alert">{t('failed')}</p>}
        </form>
      )}
      {data.projects.length > 0 && (
        <Input
          type="search"
          aria-label={t('searchPlaygrounds')}
          placeholder={t('searchPlaygrounds')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      <PlaygroundList
        wsId={wsId}
        title={t('recentPlaygrounds')}
        hint={t('driveHint')}
        projects={matches.filter((project) => !project.archivedAt)}
      />
      <PlaygroundList
        wsId={wsId}
        title={t('archivedPlaygrounds')}
        hint={t('driveHint')}
        projects={matches.filter((project) => project.archivedAt)}
      />
      {!data.projects.length ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        !matches.length && (
          <p role="status" className="text-muted-foreground">
            {t('noMatchingPlaygrounds')}
          </p>
        )
      )}
    </section>
  );
}
