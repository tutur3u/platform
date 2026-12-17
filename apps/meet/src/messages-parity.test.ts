import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

type Messages = { [key: string]: string | Messages };

const load = (locale: string): Messages =>
  JSON.parse(
    readFileSync(path.resolve(__dirname, `../messages/${locale}.json`), 'utf8')
  );

const flatten = (tree: Messages, prefix = ''): Map<string, string> => {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(full, value);
    else for (const [k, v] of flatten(value, full)) out.set(k, v);
  }
  return out;
};

/** Collects ICU argument names, ignoring plural/select branch text. */
const icuArgs = (message: string): Set<string> => {
  const args = new Set<string>();
  const closing = (open: number, end: number) => {
    let depth = 1;
    let j = open + 1;
    while (j < end && depth > 0) {
      if (message[j] === '{') depth++;
      else if (message[j] === '}') depth--;
      j++;
    }
    return j;
  };
  const walk = (start: number, end: number) => {
    let i = start;
    while (i < end) {
      if (message[i] !== '{') {
        i++;
        continue;
      }
      const close = closing(i, end);
      const inner = message.slice(i + 1, close - 1);
      const head = /^\s*(\w+)\s*(?:,\s*(\w+)\s*(?:,|$))?/.exec(inner);
      if (head?.[1]) args.add(head[1]);
      if (head?.[2]) {
        // plural/select: every `{...}` after the header is a branch message.
        let k = i + 1 + head[0].length;
        while (k < close - 1) {
          if (message[k] === '{') {
            const branchEnd = closing(k, close - 1);
            walk(k + 1, branchEnd - 1);
            k = branchEnd;
          } else k++;
        }
      }
      i = close;
    }
  };
  walk(0, message.length);
  return args;
};

const en = flatten(load('en'));
const vi = flatten(load('vi'));
const meetKeys = [...en.keys()].filter((key) => key.startsWith('meet'));

describe('Meet en/vi message parity', () => {
  it('has the same keys in both locales', () => {
    expect([...en.keys()].filter((k) => !vi.has(k))).toEqual([]);
    expect([...vi.keys()].filter((k) => !en.has(k))).toEqual([]);
  });

  it('keeps ICU arguments aligned for Meet messages', () => {
    const mismatches = meetKeys.flatMap((key) => {
      const english = icuArgs(en.get(key) ?? '');
      const vietnamese = icuArgs(vi.get(key) ?? '');
      // Plural messages may use `#` instead of repeating the count argument.
      const missing = [...english].filter(
        (name) => !vietnamese.has(name) && name !== 'count'
      );
      const extra = [...vietnamese].filter(
        (name) => !english.has(name) && name !== 'count'
      );
      return missing.length || extra.length ? [{ key, missing, extra }] : [];
    });
    expect(mismatches).toEqual([]);
  });

  it('translates Meet messages instead of copying English', () => {
    const allowed = new Set([
      'meet.call.activity_instances.numbered_title',
      'meet.call.bar.camera',
      'meet.call.bar.mira',
      'meet.call.device_camera',
      'meet.call.guest_join.verification_disabled_scope_product',
      'meet.call.live_activities.parley.controllers.ai',
      'meet.call.more_groups.mira',
      'meet.call.phone.mira_caption_prefix',
      'meet.call.phone.overflow_participants',
      'meet.call.phone.turnstile_badge',
      'meet.call.private_tools.drive',
      'meet.call.upskii.title',
      'meet.call.workspace_tier.mira',
      'meet.collaboration.board_numbered_title',
      'meet.collaboration.mira_source_chat',
      'meet.live.captions.speaker_mira',
      'meet.live.title',
      'meet.loading.title',
      'meet.settings.pages.room_mira.title',
      'meet-together-plan-details.tuturuuu_meet',
    ]);
    const untranslated = meetKeys.filter(
      (key) =>
        !allowed.has(key) &&
        en.get(key) === vi.get(key) &&
        // Argument names are checked for ICU parity in a separate test.
        /[a-z]{3}/.test((en.get(key) ?? '').replaceAll(/\{\w+\}/g, ''))
    );
    expect(untranslated).toEqual([]);
  });
});
