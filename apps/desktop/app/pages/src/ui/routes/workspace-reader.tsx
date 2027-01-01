import { useQueryClient, useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useState, type ReactNode } from 'react';
import type { Closed, Read, Source } from '../../../../src/shared/places/contract';
import { openWebsite } from '../places/workspace-source';
import { call } from '../this-mac';
import { OwnStore } from './chat/own-store';
import { Loading } from '../components/loading';
import { useI18n } from '../i18n';

export type WorkspaceProps = { source: Source };

export function WebsiteButton({ app }: { app: 'forms' | 'cms' | 'contacts' }) {
  const vi = useI18n().language === 'vi';
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle');
  return (
    <div className="space-y-1">
      <Button type="button" variant="outline" disabled={state === 'opening'}
        onClick={async () => {
          setState('opening');
          const opened = await openWebsite(app, (name, value) => call(name, value as object));
          setState(opened ? 'idle' : 'failed');
        }}>
        {vi ? 'Mở trên trang web' : 'Open on the website'}
      </Button>
      {state === 'failed' && (
        <p role="alert">{vi ? 'Không thể mở trang web.' : 'Could not open the website.'}</p>
      )}
    </div>
  );
}

// Each mounted view owns its cache. Nothing enters the page's persisted client.
type ReadProps<T> = WorkspaceProps & {
  denied?: string;
  request: readonly (string | number)[];
  read: () => Promise<Read<T>>;
  children: (value: T) => ReactNode;
};

export function WorkspaceRead<T>(props: ReadProps<T>) {
  return <OwnStore><Reader {...props} /></OwnStore>;
}

function Reader<T>({
  source, request, read, children, denied,
}: ReadProps<T>) {
  const { language, t } = useI18n();
  const vi = language === 'vi';
  const client = useQueryClient();
  const result = useQuery({
    queryKey: [source.place.word, ...request],
    queryFn: async () => {
      if (source.place.is !== 'workspace') throw new Error('Wrong place');
      return read();
    },
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  }, client);
  useEffect(() => {
    return source.onNews(() => { void client.invalidateQueries(); });
  }, [source, client]);

  if (result.isPending) return <Loading className="p-4" />;
  const answer = result.data;
  if (!result.isError && answer?.is === 'here') return children(answer.value);
  const why = answer?.is === 'closed' ? answer.why : undefined;
  const reasons: Record<Closed, string> = {
    'sign-in': vi ? 'Hãy đăng nhập lại.' : 'Please sign in again.',
    'no-access': denied ?? (vi ? 'Bạn không có quyền xem mục này.' : 'You do not have access to this item.'),
    offline: vi ? 'Hãy kết nối mạng để xem.' : 'Connect to the internet to view this.',
    stopped: vi ? 'Trang web đã tạm dừng yêu cầu này.' : 'The website paused this request.',
    failed: vi ? 'Không thể tải dữ liệu.' : 'Could not load this information.',
    damaged: vi ? 'Không thể đọc dữ liệu này. Hãy mở trang web.' : 'This data cannot be read here. Open the website.',
    'too-new': vi ? 'Hãy cập nhật ứng dụng để xem dữ liệu này.' : 'Update the app to read this data.',
  };
  const message = answer?.is === 'gone'
    ? vi ? 'Mục này không còn ở đây.' : 'This item is no longer here.'
    : reasons[why ?? 'failed'];
  return (
    <div role="alert" className="space-y-2 p-4 text-sm">
      <p>{message}</p>
      <Button variant="outline" disabled={result.isFetching} onClick={async () => {
        if (why === 'stopped' || why === 'sign-in') return source.tryAgain();
        await result.refetch();
      }}>
        {t('app.retry')}
      </Button>
    </div>
  );
}

export function Pages({ from, next, step, go }: {
  from: number;
  next: string | null;
  step: number;
  go: (offset: number) => void;
}) {
  const vi = useI18n().language === 'vi';
  if (!from && !next) return null;
  return (
    <div className="flex flex-wrap gap-2 p-2">
      <Button size="sm" variant="outline" disabled={!from}
        onClick={() => go(Math.max(0, from - step))}>
        {vi ? 'Trang trước' : 'Previous'}
      </Button>
      <Button size="sm" variant="outline" disabled={!next}
        onClick={() => go(Number(next))}>
        {vi ? 'Trang sau' : 'Next'}
      </Button>
    </div>
  );
}
