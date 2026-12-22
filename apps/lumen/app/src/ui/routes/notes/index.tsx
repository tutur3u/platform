import { Loading } from '../../components/loading';
import { useQuery } from '@tanstack/react-query';
import { Link, useBlocker } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { Markdown } from '../../components/markdown';
import { RecordLinks } from '../../components/record-links';
import { WikilinkTextarea } from '../../components/wikilink-textarea';
import { useI18n } from '../../i18n';
import { collectionsQuery, RECORD_PAGE, recordsQuery, useCreateRecords, useUpdateRecord } from '../../queries';
import type { StoredRecord } from '../../types';
import { changed, fields, mergeNote, notesId, ready } from './draft';

export function NotesView() {
  const { language, t, errorMessage } = useI18n();
  const vi = language === 'vi';
  const [query, search] = useState('');
  const [limit, setLimit] = useState(RECORD_PAGE);
  const results = useQuery(recordsQuery(notesId, query, limit));
  const collections = useQuery(collectionsQuery);
  const collection = collections.data?.find(item => item.id === notesId);
  const create = useCreateRecords(notesId);
  const update = useUpdateRecord();
  const [record, select] = useState<StoredRecord>();
  const [draft, edit] = useState(() => fields());
  const [baseline, markSaved] = useState(() => fields());
  const [preview, showPreview] = useState(false);
  const [failure, fail] = useState('');
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const dirty = changed(baseline, draft);
  const locked = dirty || saving;
  const title = useRef<HTMLInputElement>(null);
  const stay = vi ? 'Đợi lưu hoặc bỏ thay đổi trước khi rời đi.' : 'Wait for saving to finish or discard your changes before leaving.';
  useBlocker({
    shouldBlockFn: () => locked || writing.current,
    enableBeforeUnload: locked,
  });
  function open(item?: StoredRecord) {
    if (writing.current) return;
    select(item);
    edit(fields(item?.data));
    markSaved(fields(item?.data));
    fail('');
    showPreview(false);
    title.current?.focus();
  }

  async function save() {
    if (writing.current || !ready(dirty, draft.title, saving, !!failure)) return;
    writing.current = true;
    setSaving(true);
    try {
      let saved: StoredRecord | undefined;
      if (record) {
        const current = await api<StoredRecord>(`/api/records/${record.id}`);
        const data = mergeNote(record, current, draft);
        if (!data) {
          fail(vi ? 'Ghi chú đã thay đổi. Sao chép bản nháp rồi mở lại.' : 'This note changed elsewhere. Copy your draft and reopen it.');
          return;
        }
        saved = await update.mutateAsync({ id: record.id, data });
      } else {
        [saved] = await create.mutateAsync([draft]);
      }
      if (!saved) throw new Error('Missing saved note');
      select(saved);
      // A later keystroke must remain dirty until its own write finishes.
      markSaved(draft);
    } catch (error) {
      fail(errorMessage(error));
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!ready(dirty, draft.title, saving, !!failure)) return;
    const timer = window.setTimeout(() => void save(), 700);
    return () => window.clearTimeout(timer);
  }, [draft, dirty, saving, failure, record]);

  const list = results.isPlaceholderData ? undefined : results.data;
  const searchLabel = vi ? 'Tìm ghi chú' : 'Search notes';
  const titleLabel = vi ? 'Tiêu đề ghi chú' : 'Note title';
  const bodyLabel = vi ? 'Nội dung Markdown' : 'Markdown body';
  const tags = vi ? 'Thẻ, cách nhau bằng dấu phẩy' : 'Tags, separated by commas';
  return <main className="mx-auto h-full max-w-6xl space-y-5 overflow-y-auto p-4 sm:p-6">
    <header className="flex flex-wrap items-center gap-3">
      <h1 className="mr-auto text-2xl font-semibold">{t('collection.notes')}</h1>
      <Button variant="outline" asChild><Link to="/graph">{t('nav.graph')}</Link></Button>
      <Button disabled={locked} onClick={() => open()}>{vi ? 'Tạo ghi chú' : 'New note'}</Button>
    </header>
    <div className="grid gap-5 md:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className="space-y-2">
        <Input aria-label={searchLabel} placeholder={searchLabel} value={query}
          onChange={event => { search(event.target.value); setLimit(RECORD_PAGE); }} />
        {results.isError ? <p role="alert">{errorMessage(results.error)}</p> : !list ? <Loading /> :
          <div className="max-h-48 space-y-1 overflow-y-auto md:max-h-[70dvh]">
            {!list.records.length && <p className="p-2 text-sm text-muted-foreground">{vi ? 'Không có ghi chú' : 'No notes found'}</p>}
            {list.records.map(item => <Button key={item.id} disabled={locked} onClick={() => open(item)}
              variant={record?.id === item.id ? 'secondary' : 'ghost'} aria-current={record?.id === item.id ? 'true' : undefined}
              className="h-auto w-full flex-col items-start gap-1 py-2">
              <span className="w-full truncate text-left">{fields(item.data).title}</span>
              <span className="text-xs text-muted-foreground">{new Date(item.updatedAt).toLocaleDateString(language)}</span>
            </Button>)}
            {list.records.length < list.total && <Button variant="outline" onClick={() => setLimit(n => n + RECORD_PAGE)}>{t('records.more')}</Button>}
          </div>}
      </aside>
      <section className="min-w-0 space-y-3">
        <Input ref={title} className="font-semibold" aria-label={titleLabel} placeholder={titleLabel} value={draft.title}
          onChange={event => edit({ ...draft, title: event.target.value })} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" aria-pressed={preview} onClick={() => showPreview(!preview)}>
            {preview ? (vi ? 'Chỉnh sửa' : 'Edit') : (vi ? 'Xem trước' : 'Preview')}
          </Button>
          <span role="status" className="flex-1 text-xs text-muted-foreground">
            {failure ? '' : saving ? (vi ? 'Đang lưu…' : 'Saving…') : dirty ? (draft.title.trim() ? stay : titleLabel)
              : record ? (vi ? 'Đã lưu' : 'Saved') : (vi ? 'Tự động lưu' : 'Autosave on')}
          </span>
          {dirty && !saving && <Button size="sm" variant="ghost" onClick={() => open(record)}>{vi ? 'Bỏ thay đổi' : 'Discard changes'}</Button>}
        </div>
        {failure && <p role="alert">{failure} {stay}</p>}
        {preview ? <div className="min-h-64 rounded-lg border p-4 wrap-anywhere"><Markdown text={draft.body} /></div> :
          <WikilinkTextarea aria-label={bodyLabel} className="min-h-64" value={draft.body}
            placeholder={vi ? 'Viết Markdown. Nhập [[ để liên kết.' : 'Write Markdown. Type [[ to link a record.'}
            onValueChange={body => edit(current => ({ ...current, body }))} />}
        <Input aria-label={tags} placeholder={tags} value={draft.tags} onChange={event => edit({ ...draft, tags: event.target.value })} />
        {record && collection && <RecordLinks key={record.id} record={record} collection={collection} />}
      </section>
    </div>
  </main>;
}
