import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@tuturuuu/ui/popover';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Skill } from '../../../../../src/shared/skills';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { onClear } from '../../this-mac';
import { skillsOff } from './calls';
import { drafts } from './drafts';
import { availableSkills, previewSkill, skillDraft } from './skill-draft';

export function SkillMenu({ chat, text, focus, open, onOpen }: {
  chat?: string; text: string; focus(): void;
  open: boolean; onOpen(open: boolean): void;
}) {
  const { language, t } = useI18n();
  const vi = language === 'vi';
  const [now, setNow] = useState(() => new Date());
  const [short, setShort] = useState(false);
  const [keys, setKeys] = useState<Skill[]>();
  const [picked, pick] = useState<Skill>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const turn = useRef(0);
  const inserted = useRef(false);
  useLayoutEffect(() => {
    const stop = onClear(() => {
      turn.current++;
      onOpen(false);
      setKeys(undefined);
      pick(undefined);
    });
    return () => { turn.current++; stop(); };
  }, [onOpen]);
  useEffect(() => { if (open) void load(); }, [open]);
  function show(next: boolean) {
    if (!next) turn.current++;
    onOpen(next);
  }
  async function load() {
    const ticket = ++turn.current;
    setKeys(undefined);
    setSaving(false);
    pick(undefined);
    setFailed(false);
    setNow(new Date());
    setShort(false);
    try {
      const list = availableSkills(await skillsOff());
      if (ticket === turn.current) setKeys(list);
    } catch {
      if (ticket === turn.current) setFailed(true);
    }
  }
  const preview = picked && previewSkill(picked, language, now, short);
  const next = preview === undefined ? undefined : skillDraft(preview, text);
  async function insert() {
    if (!picked || next === undefined || saving) return;
    const ticket = ++turn.current;
    const person = drafts.person();
    setSaving(true);
    try {
      const current = availableSkills(await skillsOff());
      if (ticket !== turn.current || person !== drafts.person()) return;
      if (!current.includes(picked) || drafts.of(chat).text !== text) {
        setFailed(true);
        return;
      }
      drafts.write(chat, next);
      inserted.current = true;
      show(false);
    } catch {
      if (ticket === turn.current) setFailed(true);
    } finally {
      if (ticket === turn.current) setSaving(false);
    }
  }
  return (
    <Popover open={open} onOpenChange={(shown) => show(shown)}>
      <PopoverAnchor className="chat-skills-at" />
      <PopoverContent align="start" className="max-h-[65dvh] w-96 max-w-[90vw] space-y-3 overflow-auto" onCloseAutoFocus={(event) => {
        if (!inserted.current) return;
        inserted.current = false;
        event.preventDefault();
        focus();
      }}>
        <h3 className="font-medium">{t('skill.builtin')}</h3>
        <p className="text-muted-foreground text-sm">
          {vi
            ? 'Thêm hướng dẫn vào bản nháp để chỉnh sửa. Khi bạn gửi, mô hình đã chọn nhận văn bản cùng ngữ cảnh và các bản ghi liên quan. Dịch vụ tìm kiếm bản ghi, kể cả dịch vụ trực tuyến, cũng có thể nhận câu hỏi kèm hướng dẫn. Không chạy mã hay cấp thêm quyền.'
            : 'Add editable instructions to your draft. When you send, the selected model receives the text with chat context and relevant records. Your record search service may also receive the question and instructions, including when search runs online. This runs no code and grants no extra access.'}
        </p>
        {failed ? <p role="alert">{vi ? 'Hãy mở lại để kiểm tra kỹ năng và bản nháp.' : 'Reopen to check the skills and draft again.'}</p>
          : !keys ? <Loading />
          : !keys.length ? <p>{vi ? 'Bật kỹ năng trong Cài đặt.' : 'Enable skills in Settings.'}</p>
          : <>
            <div className="flex flex-wrap gap-1">
              {keys.map((key) => (
                <Button type="button" key={key} size="sm" variant={key === picked ? 'secondary' : 'ghost'}
                  aria-pressed={key === picked} disabled={saving} onClick={() => pick(key)}>
                  {t(`skill.${key}.name`)}
                </Button>
              ))}
            </div>
            {picked && <>
              <label data-focus-frame="" className="flex items-center gap-2 text-sm"><input type="checkbox" checked={short} disabled={saving} onChange={(event) => setShort(event.target.checked)} />{vi ? 'Bản ngắn cho mô hình có ít ngữ cảnh' : 'Short version for smaller context windows'}</label>
              <div className="whitespace-pre-wrap break-words text-sm">{preview}</div>
              {next === undefined && <p role="alert">{vi ? 'Hãy rút ngắn bản nháp để thêm hướng dẫn.' : 'Shorten the draft to make room for the instructions.'}</p>}
              <Button type="button" disabled={saving || next === undefined} onClick={() => void insert()}>
                {vi ? 'Thêm vào bản nháp' : 'Add to draft'}
              </Button>
            </>}
          </>}
      </PopoverContent>
    </Popover>
  );
}
