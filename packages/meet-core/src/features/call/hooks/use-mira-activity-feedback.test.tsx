// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { CallState } from '../lib/call-state';
import { INITIAL_PRESENCE_STATE } from '../lib/presence-transport';
import { useMiraActivityFeedback } from './use-mira-activity-feedback';

const info = vi.hoisted(() => vi.fn());
const translate = (key: string) => key;
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { info } }));
vi.mock('next-intl', () => ({ useTranslations: () => translate }));

it('consumes the private notice once the toast has been displayed', () => {
  const { result, rerender } = renderHook(() => {
    const [state, setState] = useState<CallState>({
      ...INITIAL_PRESENCE_STATE,
      miraSpokenMissedId: 'missed-turn',
    });
    useMiraActivityFeedback(state, setState);
    return state;
  });
  expect(result.current.miraSpokenMissedId).toBeUndefined();
  rerender();
  expect(info).toHaveBeenCalledExactlyOnceWith('miraSuggest.spoken_missed', {
    id: 'missed-turn',
  });
});
