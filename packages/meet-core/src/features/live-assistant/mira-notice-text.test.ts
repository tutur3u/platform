import { describe, expect, it } from 'vitest';
import meetEn from '../../../../../apps/meet/messages/en.json';
import meetVi from '../../../../../apps/meet/messages/vi.json';
import parleyEn from '../../../../../apps/parley/messages/en.json';
import parleyVi from '../../../../../apps/parley/messages/vi.json';
import {
  miraChoiceNoticeText,
  miraConsentText,
  miraRoomChoiceText,
} from './mira-notice-text';

type Strings = Record<string, string | undefined>;
const bundles = {
  'meet en': meetEn.meet.mira_consent as Strings,
  'meet vi': meetVi.meet.mira_consent as Strings,
  'parley en': parleyEn.meet.mira_consent as Strings,
  'parley vi': parleyVi.meet.mira_consent as Strings,
};
const translate = (strings: Strings) => (key: string) => {
  const value = strings[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
};

describe('room Mira notice text', () => {
  it.each(Object.entries(bundles))(
    'hashes the assessment disclosure into the %s tick box notice',
    (_name, strings) => {
      for (const mode of ['room', 'self'] as const) {
        const text = miraConsentText(translate(strings), mode);
        expect(text.split('\n')).toContain(strings.info_assessment);
        expect(text.split('\n')).toContain(strings.info_data);
      }
    }
  );

  it.each([
    ['meet en', bundles['meet en']],
    ['meet vi', bundles['meet vi']],
  ] as const)(
    'covers the room notice and every About Mira line in the %s account notice',
    (_name, strings) => {
      const lines = miraRoomChoiceText(translate(strings)).split('\n');
      expect(lines[0]).toBe(strings.room_notice);
      expect(lines).toContain(strings.info_assessment);
      expect(lines).toContain(strings.info_what_account);
      expect(lines).not.toContain(strings.indicator_on);
      expect(
        miraChoiceNoticeText(translate(strings), { accountFlow: true })
      ).toBe(miraRoomChoiceText(translate(strings)));
    }
  );
});

describe('assessment analysis disclosure copy', () => {
  it.each(['meet en', 'parley en'] as const)(
    'states eligibility, readers, statistics, retention and opt-out in %s',
    (name) => {
      const strings = bundles[name];
      const text = strings.info_assessment ?? '';
      expect(text).toMatch(/after you turn Mira on/);
      expect(text).toMatch(/while it stays on/);
      expect(text).toMatch(/co-host/);
      expect(text).toMatch(/per-option totals/);
      expect(text).toMatch(/at least 5/);
      expect(text).toMatch(/until the meeting ends/);
      expect(text).toMatch(/stores no copy/);
      expect(text).toMatch(/already shown/);
      expect(text).toMatch(/only in ranges/);
      expect(text).toMatch(/at least 5 people's answers/);
      expect(text).toMatch(/last report/);
      expect(text).toMatch(/on its way to Gemini may still arrive/);
      expect(strings.room_notice).toMatch(/co-host/);
    }
  );

  it.each(['meet vi', 'parley vi'] as const)(
    'states the same in %s',
    (name) => {
      const strings = bundles[name];
      const text = strings.info_assessment ?? '';
      expect(text).toMatch(/sau khi bạn bật Mira/);
      expect(text).toMatch(/đồng chủ trì/);
      expect(text).toMatch(/ít nhất 5/);
      expect(text).toMatch(/cho đến khi cuộc họp kết thúc/);
      expect(text).toMatch(/không lưu/);
      expect(text).toMatch(/theo khoảng/);
      expect(text).toMatch(/báo cáo gần nhất/);
      expect(text).toMatch(/đang trên đường tới Gemini/);
      expect(strings.room_notice).toMatch(/đồng chủ trì/);
    }
  );

  it('explains the per-meeting choice in the account statement', () => {
    expect(bundles['meet en'].account_statement).toMatch(
      /only after I turn Mira on for myself in that meeting/
    );
    expect(bundles['meet vi'].account_statement).toMatch(
      /sau khi tôi tự bật Mira cho mình trong cuộc họp đó/
    );
  });
});
