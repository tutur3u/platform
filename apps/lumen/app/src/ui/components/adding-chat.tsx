import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FileArchive, Files, Folder, FolderPlus, Paperclip, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { LIBRARY } from '../../mind/types';
import { useI18n } from '../i18n';
import { useAdding } from '../lib/adding-files';
import { sourcesQuery } from '../mind-api';
import { collectionsQuery } from '../queries';
import { SourceProgress } from '../routes/explorer/unread-files';
import type { AddedSource } from '../window-chat';
import { CodeQuestions } from './code-questions';
import { CollectionIcon } from './collection-icon';
import { ConversationHero } from './conversation-empty';

/** What a chat for adding takes, before anything was sent. */
export function AddingIntro({ dataset, choosing, onFiles, onFolder, onEverything }: {
  dataset?: string; choosing: boolean; onFiles: () => void; onFolder: () => void; /** No longer about one dataset. */ onEverything: () => void;
}) {
  const { t, collectionName } = useI18n();
  const collection = useQuery(collectionsQuery).data?.find((item) => item.id === dataset);
  const name = collection && collectionName(collection);
  return (
    <ConversationHero title={t('adding.title')} body={name ? t('adding.hintIn', { name }) : t('adding.hint')}>
      {name && <Button type="button" size="sm" variant="secondary" className="max-w-full" aria-label={t('chat.removeScope', { name })} title={t('chat.removeScope', { name })} onClick={onEverything}>
        <CollectionIcon collection={collection} /><span className="truncate">{name}</span><X aria-hidden="true" /></Button>}
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant="outline" onClick={onFiles}><Paperclip aria-hidden="true" />{t('bubble.attach')}</Button>
        <Button type="button" variant="outline" disabled={choosing} onClick={onFolder}><FolderPlus aria-hidden="true" />{t('auto.addFolder')}</Button>
      </div>
    </ConversationHero>
  );
}

const ICONS = { folder: Folder, zip: FileArchive, files: Files };

/** A folder, a zip or many files that were added in the chat, and how far each is. */
export function AddedCard({ saved }: { saved: AddedSource }) {
  const { t, language, collectionName } = useI18n();
  const dataset = useQuery(collectionsQuery).data?.find((item) => item.id === saved.dataset && item.id !== LIBRARY);
  const source = useQuery({ ...sourcesQuery, enabled: Boolean(saved.source), refetchInterval: 5_000 }).data?.sources.find(({ id }) => id === saved.source);
  const adding = useAdding().find(({ name = t('many.files') }) => name === saved.name);
  const Icon = ICONS[saved.kind];
  const number = (value: number) => value.toLocaleString(language);
  const { counts } = saved;
  const facts = counts ? [t('auto.uploaded', { n: number(counts.added) }), counts.unread && t('many.unread', { n: number(counts.unread) }), counts.cut && `${t('auto.file.cut')}: ${number(counts.cut)}`]
    : source ? (['done', 'skipped', 'failed'] as const).map((state) => source.files[state] > 0 && `${t(`auto.file.${state}`)}: ${number(source.files[state])}`) : [];
  return (
    <div className="chat-saved mt-2 space-y-2 rounded-xl border p-3">
      <p className="flex min-w-0 items-center gap-2 font-medium"><Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />{t(counts || saved.kind !== 'files' ? `bubble.kind.${saved.kind}` : 'adding.going')}</p>
      {source && <SourceProgress source={source} />}
      {saved.kind === 'files' && !counts && adding && <div className="space-y-1.5">
        <Progress value={100 * adding.done / adding.total} aria-label={saved.name} />
        <p className="text-right text-muted-foreground text-xs tabular-nums">{t('read.of', { done: number(adding.done), total: number(adding.total) })}</p>
      </div>}
      {saved.source ? <CodeQuestions source={saved.source} /> : saved.kind === 'files' && <CodeQuestions dropped={saved.name} />}
      {dataset && <p className="text-sm">{t('adding.inLibrary', { name: collectionName(dataset) })}</p>}
      {facts.some(Boolean) && <p className="text-muted-foreground text-xs">{facts.filter(Boolean).join(' · ')}</p>}
      <div className="-mx-1.5"><Button asChild size="sm" variant="ghost" className="h-auto px-1.5 py-0.5 text-muted-foreground text-xs">
        {saved.source ? <Link to="/explorer/sources/$sourceId" params={{ sourceId: saved.source }}>{t('ex.openSource')}</Link> : <Link to="/explorer/sources">{t('adding.see')}</Link>}
      </Button></div>
    </div>
  );
}
