// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../apps/meet/messages/en.json';
import { MiraEditorBar } from './mira-code-presence';
import { WorkbenchFiles } from './workbench-files';
import { WorkbenchMeetingOutput } from './workbench-meeting-output';
import { WorkbenchOutput } from './workbench-output';
import { WorkbenchToolbar } from './workbench-toolbar';

afterEach(cleanup);
const t = messages.programmingPlayground;
const intl = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

it('keeps Format in the Learn toolbar for the open file', () => {
  render(
    intl(
      <WorkbenchToolbar
        title="Java playground"
        language="java"
        status="open"
        participants={[]}
        controls={{ kind: 'none' }}
        actions={[]}
        format={{
          support: { supported: false, reason: 'rust' },
          editable: true,
          pending: false,
          onFormat: vi.fn(),
        }}
      />
    )
  );
  expect(screen.getByRole('button', { name: t.format })).toBeTruthy();
});

it('does not badge the active file tab with the runtime', () => {
  render(
    intl(
      <WorkbenchFiles
        files={['Main.java']}
        active="Main.java"
        onSelect={vi.fn()}
      />
    )
  );
  expect(screen.getByRole('tab').textContent).toBe('Main.java');
});

const mira = {
  presence: null,
  voiceDraft: null,
  manage: true,
  pending: false,
  error: undefined,
  onAction: vi.fn(),
} as never;

it('renders Mira status only when it has something to say', () => {
  const { container } = render(intl(<MiraEditorBar mira={mira} />));
  expect(container.firstChild).toBeNull();
});

const view = { text: '', exitCode: null, running: false };
const run = {
  command: 'javac Main.java && java Main',
  onCommand: vi.fn(),
  stdin: '',
  onStdin: vi.fn(),
  editable: true,
};

it('shows the save state once, in the status bar', () => {
  render(
    intl(
      <WorkbenchMeetingOutput
        view={view}
        save="saved"
        run={run}
        tab="console"
        onTab={vi.fn()}
        testing={false}
        canTest={false}
        disclosure={{ open: true }}
        saved="saved"
      />
    )
  );
  expect(screen.getAllByText(t.saved)).toHaveLength(1);
});

it('still shows the save state in the standalone console', () => {
  render(
    intl(
      <WorkbenchOutput
        open
        onToggle={vi.fn()}
        view={{ ...view, text: 'x', exitCode: 0 }}
        save="saved"
        run={run}
      />
    )
  );
  expect(screen.getByText(t.saved)).toBeTruthy();
});

it('drops the output placeholder while runs are unavailable', () => {
  const unavailable = render(
    intl(
      <WorkbenchOutput
        open
        onToggle={vi.fn()}
        view={view}
        save="idle"
        run={run}
        embedded
        runnerUnavailable
      />
    )
  );
  expect(screen.queryByText(t.outputEmpty)).toBeNull();
  expect(unavailable.container.querySelector('pre')).toBeNull();
  cleanup();
  render(
    intl(
      <WorkbenchOutput
        open
        onToggle={vi.fn()}
        view={view}
        save="idle"
        run={run}
        embedded
      />
    )
  );
  expect(screen.getByText(t.outputEmpty)).toBeTruthy();
});

it('keeps real output visible even when runs are unavailable', () => {
  render(
    intl(
      <WorkbenchOutput
        open
        onToggle={vi.fn()}
        view={{ ...view, text: 'old output', exitCode: 0 }}
        save="idle"
        run={run}
        embedded
        runnerUnavailable
      />
    )
  );
  expect(screen.getByText('old output')).toBeTruthy();
});
