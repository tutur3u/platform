import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LabsBudgetBanner } from './LabsBudgetBanner.tsx';
import { LabsMindImportForm } from './LabsMindImportDialog.tsx';
import { WorldsLabsAccessRequestView } from './WorldsLabsAccessRequestView.tsx';
import { WorldsLabsWorkspaceView } from './WorldsLabsWorkspaceView.tsx';
import {
  filterSessions,
  labsCopy,
  readBudget,
  resolveLabsCopy,
  type SimulationBudget,
  type SurfaceLocale,
} from './surface-copy.ts';

const locales: SurfaceLocale[] = ['en', 'vi'];
const noop = async () => {};
const armed: SimulationBudget = {
  status: 'running',
  ticksUsed: 412,
  tickBudget: 1000,
  stopFence: { state: 'armed' },
  llmSpend: { used: 0.84, cap: 5 },
};
const sessions = [
  {
    id: 's1',
    name: 'Harvest run',
    note: 'river drought',
    startedAt: '2026-11-20T03:00:00Z',
  },
  { id: 's2', name: 'Market day', startedAt: '2026-11-21T03:00:00Z' },
];

function placeholders(html: string) {
  const tags = html.match(/<(input|textarea)\b[^>]*>/g) ?? [];
  const entry = tags.filter(
    (tag) => !/type="(radio|checkbox|file|hidden)"/.test(tag)
  );
  expect(entry.length).toBeGreaterThan(0);
  return entry.map((tag) => {
    const value = /placeholder="([^"]+)"/.exec(tag)?.[1];
    expect(value, tag).toBeTruthy();
    return value;
  });
}

function workspace(locale: SurfaceLocale, budget: SimulationBudget | null) {
  return renderToStaticMarkup(
    <WorldsLabsWorkspaceView
      locale={locale}
      servers={[{ id: 'srv', name: 'Valley' }]}
      selectedServerId="srv"
      onSelectServer={() => {}}
      budget={budget}
      agents={[
        {
          id: 'a1',
          name: 'Lan',
          role: 'Farmer',
          walletBalance: 1200,
          status: 'active',
        },
      ]}
      economy={{ currency: 'TTR', totalSupply: 50000, circulating: 31000 }}
      sessions={sessions}
      importableBoards={[{ id: 'b1', title: 'Hall' }]}
      onImportBoard={noop}
    />
  );
}

describe('WorldsLabsWorkspaceView', () => {
  it.each(locales)(
    'renders %s copy with a localized timeline filter placeholder',
    (locale) => {
      const html = workspace(locale, armed);
      expect(placeholders(html)).toEqual([
        labsCopy[locale].timelineSearchPlaceholder,
      ]);
      expect(html).toContain(labsCopy[locale].rosterTitle);
      expect(html).toContain(labsCopy[locale].importBoard);
      expect(html).toContain('Harvest run');
    }
  );

  it('shows the armed stop fence and tick readout', () => {
    const html = workspace('en', armed);
    expect(html).toContain('data-fence="armed"');
    expect(html).toContain('412 / 1,000');
    expect(html).toContain('aria-valuenow="41"');
    expect(html).toContain('0.84 / 5.00');
    expect(html).toContain(labsCopy.en.fenceArmed);
  });

  it('filters research sessions by name and note', () => {
    expect(filterSessions(sessions, 'drought').map((s) => s.id)).toEqual([
      's1',
    ]);
    expect(filterSessions(sessions, '')).toHaveLength(2);
  });

  it('disables import and skips auto-opening the dialog when no server is selected', () => {
    const html = renderToStaticMarkup(
      <WorldsLabsWorkspaceView
        locale="en"
        servers={[{ id: 'srv', name: 'Valley' }]}
        selectedServerId={null}
        onSelectServer={() => {}}
        budget={null}
        agents={[]}
        sessions={[]}
        importableBoards={[{ id: 'b1', title: 'Hall' }]}
        initialImportBoardId="b1"
        onImportBoard={noop}
      />
    );
    expect(html).toMatch(
      new RegExp(`<button[^>]*disabled=""[^>]*>${labsCopy.en.importBoard}`)
    );
    expect(html).not.toContain('role="dialog"');
  });
});

describe('LabsBudgetBanner', () => {
  it.each(locales)(
    'announces a tripped %s stop fence as an alert',
    (locale) => {
      const html = renderToStaticMarkup(
        <LabsBudgetBanner
          copy={resolveLabsCopy(locale)}
          locale={locale}
          budget={{
            status: 'stopped',
            ticksUsed: 1000,
            tickBudget: 1000,
            stopFence: { state: 'tripped', reason: 'budget' },
          }}
        />
      );
      expect(html).toContain('data-fence="tripped"');
      expect(html).toContain('role="alert"');
      expect(html).toContain(labsCopy[locale].fenceTripped);
      expect(html).toContain(labsCopy[locale].fenceReasonBudget);
      expect(html).not.toContain(labsCopy[locale].fenceArmed);
    }
  );

  it('computes clamped budget readouts', () => {
    expect(readBudget({ ...armed, ticksUsed: 950 })).toMatchObject({
      percent: 95,
      remaining: 50,
      nearLimit: true,
      exhausted: false,
    });
    expect(readBudget({ ...armed, ticksUsed: 2000 })).toMatchObject({
      percent: 100,
      remaining: 0,
      exhausted: true,
    });
    expect(readBudget({ ...armed, tickBudget: 0 }).percent).toBe(100);
    expect(readBudget({ ...armed, ticksUsed: Number.NaN }).exhausted).toBe(
      true
    );
  });
});

describe('LabsMindImportForm', () => {
  it.each(locales)('localizes the %s board search placeholder', (locale) => {
    const html = renderToStaticMarkup(
      <LabsMindImportForm
        copy={resolveLabsCopy(locale)}
        boards={[
          { id: 'b1', title: 'Hall' },
          { id: 'b2', title: 'Vendors' },
        ]}
        initialBoardId="b2"
        onImport={noop}
        onCancel={() => {}}
      />
    );
    expect(placeholders(html)).toEqual([
      labsCopy[locale].importSearchPlaceholder,
    ]);
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="b2"/);
  });
});

describe('WorldsLabsAccessRequestView', () => {
  it.each(locales)('localizes the %s note placeholder', (locale) => {
    const html = renderToStaticMarkup(
      <WorldsLabsAccessRequestView
        status="none"
        locale={locale}
        onSubmit={noop}
        onRefresh={noop}
      />
    );
    expect(placeholders(html)).toEqual([labsCopy[locale].notePlaceholder]);
    expect(html).toContain(labsCopy[locale].accessNone);
  });

  it('shows pending, approved, and rejected states', () => {
    const render = (status: 'pending' | 'approved' | 'rejected') =>
      renderToStaticMarkup(
        <WorldsLabsAccessRequestView
          status={status}
          onSubmit={noop}
          onRefresh={noop}
        />
      );
    const pending = render('pending');
    expect(pending).toContain(labsCopy.en.accessPending);
    expect(pending).toContain('Request saved.');
    expect(pending).toContain(labsCopy.en.refresh);
    expect(pending).not.toContain('<textarea');
    expect(render('approved')).toContain('href="/worlds/labs"');
    const rejected = render('rejected');
    expect(rejected).toContain(labsCopy.en.accessRejectedHint);
    expect(rejected).toContain('<textarea');
  });
});
