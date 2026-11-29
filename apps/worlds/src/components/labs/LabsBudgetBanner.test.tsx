// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { WORLDS_LOCALES } from '../../i18n/messages.ts';
import { renderForTest } from '../shell/render-for-test.tsx';
import { LabsBudgetBanner } from './LabsBudgetBanner.tsx';
import { labsCopy, type SimulationBudget } from './surface-copy.ts';

const armed: SimulationBudget = {
  status: 'running',
  ticksUsed: 1200,
  tickBudget: 4000,
  stopFence: { state: 'armed' },
  llmSpend: { used: 0.84, cap: 5 },
};

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function banner(locale: 'en' | 'vi', budget: SimulationBudget) {
  const element = (next: SimulationBudget) => (
    <LabsBudgetBanner copy={labsCopy[locale]} locale={locale} budget={next} />
  );
  const view = renderForTest(element(budget));
  cleanup = view.unmount;
  return {
    container: view.container,
    update: (next: SimulationBudget) => view.rerender(element(next)),
  };
}

describe('LabsBudgetBanner meter and announcements', () => {
  it.each([
    ['en', '1,200 / 4,000 (30%)', '0.84 / 5.00'],
    ['vi', '1.200 / 4.000 (30%)', '0,84 / 5,00'],
  ] as const)(
    'formats %s ticks and spend for the locale',
    (locale, ticks, spend) => {
      const { container } = banner(locale, armed);
      const meter = container.querySelector('[role="meter"]');
      expect(meter?.getAttribute('aria-label')).toBe(
        labsCopy[locale].budgetLabel
      );
      expect(meter?.getAttribute('aria-valuenow')).toBe('30');
      expect(meter?.getAttribute('aria-valuetext')).toBe(ticks);
      expect(container.textContent).toContain(spend);
    }
  );

  it.each(WORLDS_LOCALES)(
    'announces the %s near-limit warning through an existing region',
    (locale) => {
      const view = banner(locale, armed);
      const region = view.container.querySelector('[role="status"]');
      expect(region?.textContent).toBe('');
      view.update({ ...armed, ticksUsed: 3800 });
      expect(view.container.querySelector('[role="status"]')).toBe(region);
      expect(region?.textContent).toBe(labsCopy[locale].budgetNearLimit);
    }
  );

  it('replaces the warning with an alert once the fence trips', () => {
    const view = banner('en', { ...armed, ticksUsed: 3800 });
    view.update({
      ...armed,
      status: 'stopped',
      ticksUsed: 3800,
      stopFence: { state: 'tripped', reason: 'manual' },
    });
    expect(view.container.querySelector('[role="status"]')?.textContent).toBe(
      ''
    );
    expect(
      view.container.querySelector('[role="alert"]')?.textContent
    ).toContain(labsCopy.en.fenceReasonManual);
  });
});
