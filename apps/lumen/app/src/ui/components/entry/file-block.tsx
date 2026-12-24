import { useQuery } from '@tanstack/react-query';
import { Download, FileText } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../../i18n';
import { apiBlob } from '../../api';
import { rawQuery } from '../../data-api';
import { base64 } from '../../lib/base64';
import { filesize } from '../local-job-progress';
import { Loading } from '../loading';

/** Pictures the browser draws without running anything. An SVG is offered as a file. */
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
const MAX_PICTURE = 12 * 1024 * 1024;

/** A file from Lumen's own store of originals. An address in the text is never opened. */
export function FileView({ id, name, title }: { id: string; name: string; title: string }) {
  const { t, language, errorMessage } = useI18n();
  const raw = useQuery({ ...rawQuery(id), enabled: Boolean(id), retry: false });
  const input = raw.data?.input;
  const drawn = Boolean(input && PICTURES.has(input.mime) && input.bytes <= MAX_PICTURE);
  const picture = useQuery({
    queryKey: ['entry-picture', id], enabled: drawn, staleTime: Infinity, gcTime: 60_000,
    queryFn: async () => `data:${input!.mime};base64,${base64(new Uint8Array(await (await apiBlob(`/api/data/raw/${id}/download`)).arrayBuffer()))}`,
  });
  const shown = name || input?.title || t('entry.file');
  if (!id || raw.error) return <p className="flex items-center gap-2 text-muted-foreground text-sm"><FileText aria-hidden="true" className="size-4 shrink-0" />{shown} · {t(id ? 'entry.fileGone' : 'entry.fileNone')}</p>;
  if (!input) return <Loading />;
  const download = () => void apiBlob(`/api/data/raw/${id}/download`).then((blob) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name || input.title; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }, (error) => toast.error(errorMessage(error)));
  return (
    <figure className="m-0 space-y-1.5">
      {picture.data && <img src={picture.data} alt={title || shown} className="max-h-[28rem] max-w-full rounded-lg border object-contain" />}
      <figcaption className="flex min-w-0 items-center gap-2 text-sm">
        {!drawn && <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 truncate" title={shown}>{shown}</span>
        <span className="shrink-0 text-muted-foreground text-xs">{filesize(input.bytes, language)}</span>
        <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0" aria-label={t('entry.download', { name: shown })} title={t('entry.download', { name: shown })} onClick={download}><Download aria-hidden="true" className="size-4" /></Button>
      </figcaption>
    </figure>
  );
}
