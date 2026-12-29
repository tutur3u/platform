import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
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

/** Only a deliberate action may start the shared service or request key status. */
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
  const [state, setState] = useState<'closed' | 'busy' | 'failed' | 'open'>(
    'closed'
  );
  const turn = useRef(0);
  const warm =
    kind !== 'models' &&
    facts.data?.engineRunning === true &&
    state === 'closed';
  useLayoutEffect(() => {
    if (warm) return;
    const reset = () => {
      turn.current++;
      setState('closed');
    };
    const remove = onClear(reset);
    return () => {
      remove();
      reset();
    };
  }, [warm]);
  const unavailable =
    facts.data?.engineDisabled === true || facts.data?.hasEngine === false;
  if (!unavailable && (state === 'open' || warm)) return children;
  const show = async () => {
    if (state === 'busy' || unavailable) return;
    const token = ++turn.current;
    setState('busy');
    const answer = await call('settings.startEngine');
    if (turn.current !== token) return;
    setState(answer.ok && answer.value === true ? 'open' : 'failed');
  };
  return (
    <SettingsSection title={vi ? 'Trên máy Mac này' : 'On this Mac'}>
      <div data-local-section={kind} aria-busy={state === 'busy'}>
        <SettingsRow label={labels[kind][vi ? 1 : 0]}>
          {unavailable ? (
            <span>
              {vi
                ? 'Cài đặt trên máy Mac này đã tắt tính năng này.'
                : 'Local features are turned off on this Mac.'}
            </span>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={state === 'busy'}
              onClick={() => void show()}
            >
              {state === 'busy'
                ? vi
                  ? 'Đang tải…'
                  : 'Loading…'
                : state === 'failed'
                  ? vi
                    ? 'Thử lại'
                    : 'Try again'
                  : vi
                    ? 'Xem'
                    : 'Show'}
            </Button>
          )}
        </SettingsRow>
        {state === 'failed' && (
          <p role="alert" className="p-4 text-destructive text-sm">
            {vi
              ? 'Tuturuuu không mở được dữ liệu trên máy.'
              : 'Tuturuuu couldn’t open the local data.'}
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
