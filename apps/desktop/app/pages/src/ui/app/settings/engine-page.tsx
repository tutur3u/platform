import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { type ReactNode, useEffect, useState } from 'react';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { call, onClear } from '../../this-mac';
import { useAppFacts } from './mac-api';

const labels = {
  projects: ['Projects on this Mac', 'Dự án trên máy Mac này'],
  datasets: ['Datasets in this project', 'Tập dữ liệu của dự án này'],
  profile: ['Project profile', 'Hồ sơ dự án'],
  history: ['Project history', 'Lịch sử dự án'],
  data: ['Local copies and storage', 'Bản sao và dung lượng trên máy'],
  models: ['Chat models and saved keys', 'Mô hình trò chuyện và khóa đã lưu'],
  memory: ['What chats remember', 'Nội dung trò chuyện được ghi nhớ'],
};

/** React Activity disconnects effects in sections built ahead of time. */
export function LocalSection({
  kind,
  children,
}: {
  kind: keyof typeof labels;
  children: ReactNode;
}) {
  const { language } = useI18n();
  const vi = language === 'vi';
  const facts = useAppFacts();
  const client = useQueryClient();
  const [state, setState] = useState<'busy' | 'failed' | 'open'>('busy');
  const [opened, keep] = useState(false);
  const [attempt, retry] = useState(0);
  const unavailable =
    facts.data?.engineDisabled === true || facts.data?.hasEngine === false;
  const enabled = facts.data?.hasEngine === true && !unavailable;
  const warm = enabled && facts.data?.engineRunning === true;
  useEffect(() => {
    if (!enabled) return;
    if (warm) keep(true);
    let turn = 0;
    let cleared = false;
    const reset = () => {
      turn++;
      setState('busy');
    };
    const visible = () => {
      turn++;
      if (cleared || document.hidden) return;
      const mine = turn;
      void call('settings.startEngine').then((answer) => {
        if (mine !== turn || document.hidden) return;
        if (!answer.ok || answer.value !== true) {
          setState('failed');
          return;
        }
        keep(true);
        setState('open');
        // A cached running flag may outlive a crash. Retry only failed reads
        // belonging to the section that requested this start.
        const key = kind === 'memory' ? 'memory-preferences' : kind;
        void client.refetchQueries({
          type: 'active',
          queryKey: ['settings-mac'],
          predicate: ({ queryKey, state }) =>
            state.status === 'error' &&
            (queryKey[1] === key ||
              (queryKey[1] === 'lumen' && queryKey[2] === kind)),
        });
      });
    };
    const remove = onClear(() => {
      cleared = true;
      keep(false);
      reset();
    });
    document.addEventListener('visibilitychange', visible);
    visible();
    return () => {
      document.removeEventListener('visibilitychange', visible);
      remove();
      turn++;
    };
  }, [client, enabled, warm, attempt, kind]);
  const show = enabled && (opened || warm || state === 'open');
  const failed = state === 'failed' || facts.isError ||
    (facts.isSuccess && !facts.data);
  const again = () => {
    setState('busy');
    if (unavailable || facts.isError || !facts.data) void facts.refetch();
    retry((n) => n + 1);
  };
  return (
    <>
    {show && children}
    {(!show || failed) && <SettingsSection title={vi ? 'Trên máy Mac này' : 'On this Mac'}>
      <div data-local-section={kind} aria-busy={!failed && !unavailable}>
        <SettingsRow label={labels[kind][vi ? 1 : 0]}>
          {unavailable && (
            <span>
              {vi
                ? 'Tính năng trên máy đã tắt hoặc chưa có.'
                : 'Local features are turned off or unavailable.'}
            </span>
          )}
          {unavailable || failed ? (
            <Button type="button" size="sm" onClick={again}>
              {unavailable
                ? vi ? 'Kiểm tra lại' : 'Check again'
                : vi ? 'Thử lại' : 'Try again'}
            </Button>
          ) : (
            <>
              <span className="sr-only" role="status">{vi ? 'Đang tải…' : 'Loading…'}</span>
              <Skeleton aria-hidden="true" className="h-8 w-20" />
            </>
          )}
        </SettingsRow>
        {failed && !unavailable && (
          <p role="alert" className="p-4 text-destructive text-sm">
            {vi
              ? 'Tuturuuu không mở được dữ liệu trên máy.'
              : 'Tuturuuu couldn’t open the local data.'}
          </p>
        )}
      </div>
    </SettingsSection>}
    </>
  );
}
