import { useQuery } from '@tanstack/react-query';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import {
  SKILLS, type Skill, type SkillList, switches,
} from '../../../../../src/shared/skills';
import { builtinBody } from '../../../studio/builtin';
import { BUILTIN_TEXT } from '../../../studio/builtin-text';
import { SettingsRow, SettingsSection } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { SettingsColumn } from './column';
import { NotLoaded } from './not-loaded';

async function list(): Promise<SkillList> {
  const answer = await call('skills.list');
  if (!answer.ok) throw new Error();
  const data = answer.value as Partial<SkillList> | null;
  if (!data || !switches(data.off) || typeof data.ticket !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(data.ticket)) throw new Error();
  return { ticket: data.ticket, off: data.off };
}

export default function Skills() {
  const { t, language } = useI18n();
  const vi = language === 'vi';
  const words = BUILTIN_TEXT[language];
  const read = useQuery({
    queryKey: ['settings-mac', 'skills'],
    queryFn: list, retry: false, gcTime: 0, staleTime: Infinity,
  });
  const [saving, setSaving] = useState(false);
  const [unsure, setUnsure] = useState(false);
  async function change(skill: Skill, enabled: boolean) {
    if (saving || !read.data || read.isFetching || read.isError) return;
    setSaving(true);
    setUnsure(false);
    try {
      const result = await call('skills.set', {
        ticket: read.data.ticket, skill, enabled,
      }, 'unknown');
      setUnsure(!result.ok);
      await read.refetch({ cancelRefetch: false });
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsColumn>
      <SettingsSection title={t('skill.builtin')} description={vi
        ? 'Chọn kỹ năng có thể dùng trong dự án này. Tắt kỹ năng sẽ bỏ lựa chọn đó trong các cuộc trò chuyện. Văn bản đã thêm vào bản nháp hoặc tin nhắn vẫn được giữ lại.'
        : 'Choose which skills are available in this project. Turning one off clears the selection in chats. Text already added to drafts or messages stays there.'}>
        <p className="px-4 py-3 text-muted-foreground text-sm">
          {vi
            ? 'Kỹ năng chỉ là văn bản hướng dẫn. Xem hoặc bật kỹ năng không gửi dữ liệu. Khi được dùng, hướng dẫn có thể đi kèm câu hỏi và ngữ cảnh gửi đến mô hình. Kỹ năng không cấp thêm quyền truy cập hay chạy mã.'
            : 'Skills are text instructions. Viewing or enabling one sends nothing. When used, instructions can accompany the question and shared context sent to the model. Skills grant no extra access and run no code.'}
        </p>
        {SKILLS.map((key) => {
          const name = t(`skill.${key}.name`);
          return (
            <SettingsRow key={key} label={name} hint={
              <details>
                <summary className="cursor-pointer">{t(`skill.${key}.line`)}</summary>
                <div className="mt-2 whitespace-pre-wrap break-words text-foreground">
                  {builtinBody(key, language)}
                </div>
                <p className="mt-3 font-medium">{vi ? 'Bản ngắn cho mô hình có ít ngữ cảnh' : 'Short version for smaller context windows'}</p>
                <div className="whitespace-pre-wrap break-words text-foreground">
                  {words.skills[key].short}{'\n'}{words.shortRule}
                </div>
              </details>
            }>
              {read.data && !read.isError && (
                <Switch aria-label={t('skill.onName', { name })}
                  checked={!read.data.off.includes(key)}
                  disabled={saving || read.isFetching}
                  onCheckedChange={(on) => void change(key, on)} />
              )}
            </SettingsRow>
          );
        })}
      </SettingsSection>
      {unsure && <p role="status">{vi
        ? 'Chưa xác nhận được thay đổi. Hãy kiểm tra lại trạng thái trước khi thử lại.'
        : 'Change unconfirmed. Check the current switches before trying again.'}</p>}
      <NotLoaded isAsking={read.isFetching} again={() => void read.refetch()}>
        {read.isError && t('frame.failed')}
      </NotLoaded>
    </SettingsColumn>
  );
}
