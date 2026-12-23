// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { AIModelUI } from '@tuturuuu/types';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MiraChatBottomBar } from './mira-chat-bottom-bar';
import {
  WORKSPACE_CONTEXT_EVENT,
  WORKSPACE_CONTEXT_STORAGE_KEY_PREFIX,
} from './mira-chat-constants';
import { MiraChatHeader } from './mira-chat-header';
import MiraChatInputToolbar from './mira-chat-input-toolbar';
import type { MiraChatPanelProps } from './mira-chat-panel';
import MiraDashboardClientImpl from './mira-dashboard-client-impl';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('./mira-model-selector', () => ({
  default: ({
    model,
    showModelName,
  }: {
    model: AIModelUI;
    showModelName?: boolean;
  }) => <button type="button">{showModelName ? model.label : 'Model'}</button>,
}));
vi.mock('./chatgpt-plan-picker', () => ({
  ChatGPTPlanPicker: () => <button type="button">ChatGPT plan</button>,
}));
vi.mock('./mira-credit-bar', () => ({ default: () => <p>Credits</p> }));
vi.mock('../hooks/use-mira-soul', () => ({ useMiraSoul: () => ({}) }));
vi.mock('./mira-chat-panel', () => ({
  default: ({ workspaceContextBadge }: MiraChatPanelProps) => (
    <>
      <div data-testid="chat">{workspaceContextBadge?.(false)}</div>
      <div data-testid="live">{workspaceContextBadge?.(true)}</div>
    </>
  ),
}));
vi.mock('@tuturuuu/ui/hooks/use-visible-workspaces', () => ({
  useVisibleWorkspaces: () => ({
    data: [
      { id: 'p', name: 'Linh', personal: true },
      { id: 'team', name: 'Team', personal: false },
    ],
    isLoading: false,
  }),
}));
vi.mock('framer-motion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('framer-motion')>()),
  useReducedMotion: () => true,
}));

const root = document.documentElement;
const shared = {
  activeCreditSource: 'personal' as const,
  hotkeyLabels: {
    creditSource: '',
    fastMode: '',
    modelPicker: '',
    thinkingMode: '',
  },
  isPersonalWorkspace: true,
  model: { value: 'google/fast', label: 'Fast model' } as AIModelUI,
  modelPickerHotkeySignal: 0,
  onCreditSourceChange: vi.fn(),
  onModelChange: vi.fn(),
  onThinkingModeChange: vi.fn(),
  thinkingMode: 'fast' as const,
  workspaceCreditLocked: false,
  wsId: 'ws',
};
const bar = {
  ...shared,
  assistantName: 'Mira',
  attachedFiles: [],
  bottomBarVisible: true,
  canUploadFiles: true,
  input: '',
  inputRef: createRef<HTMLTextAreaElement>(),
  isBusy: false,
  onFileRemove: vi.fn(),
  onFilesSelected: vi.fn(),
  onSubmit: vi.fn(),
  onVoiceToggle: vi.fn(),
  setInput: vi.fn(),
  toolbarContentRef: createRef<HTMLDivElement>(),
};
const form = () => screen.getByRole('textbox').closest('form') as HTMLElement;
const names = () =>
  screen.getAllByRole('button').map((b) => b.ariaLabel ?? b.textContent);

afterEach(() => {
  cleanup();
  localStorage.clear();
  root.removeAttribute('data-desktop-shell');
});

describe('Mira message box in the desktop app', () => {
  it('shows one box with options, the chosen model and send', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(<MiraChatBottomBar {...bar} />);
    expect(names()).toEqual(['composer_options', 'Fast model', 'send_message']);
    for (const button of screen.getAllByRole('button'))
      expect(form()).toContainElement(button);
    expect(
      screen.getByRole('button', { name: 'composer_options' }).parentElement
    ).not.toHaveClass('sm:hidden');
  });

  it('keeps every other choice behind the options button', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(<MiraChatBottomBar {...bar} />);
    fireEvent.click(screen.getByRole('button', { name: 'composer_options' }));
    const menu = screen.getByRole('dialog');
    for (const name of [
      'attach_files',
      'live_mode',
      'workspace_context_select',
      'ChatGPT plan',
      'thinking_mode_label',
    ])
      expect(menu).toContainElement(screen.getByRole('button', { name }));
    expect(menu).toHaveTextContent('Credits');
    // The model is beside the box, and a personal workspace has one payer.
    expect(menu).not.toHaveTextContent('Model');
    expect(menu).not.toHaveTextContent('credit_source_personal');
  });

  it('keeps the website toolbar, and follows the mark', async () => {
    render(<MiraChatBottomBar {...bar} />);
    const model = screen.getByRole('button', { name: 'Model' });
    expect(form()).not.toContainElement(model);
    expect(names()).toContain('attach_files');
    await act(async () => root.setAttribute('data-desktop-shell', 'apps'));
    expect(form()).toContainElement(
      await screen.findByRole('button', { name: 'Fast model' })
    );
  });

  it('leaves the Live controls above the box', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(
      <MiraChatBottomBar
        {...bar}
        voiceActive
        liveInputOpen
        liveControls={<button type="button">Microphone</button>}
      />
    );
    expect(screen.getByRole('button', { name: 'Microphone' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Fast model' })).toBeNull();
  });
});

it('still offers the payer in a shared workspace', () => {
  render(
    <MiraChatInputToolbar {...shared} isPersonalWorkspace={false} modelInBox />
  );
  expect(
    screen.getByRole('button', { name: 'credit_source_label' })
  ).toBeEnabled();
});

it('offers no toolbar to put away, because the box has none', async () => {
  const header = (
    <MiraChatHeader
      hasMessages
      hotkeyLabels={{ export: '', fullscreen: '', newChat: '', viewOnly: '' }}
      onExportChat={vi.fn()}
      onNewConversation={vi.fn()}
      onToggleFullscreen={vi.fn()}
      onToggleViewOnly={vi.fn()}
      t={(key: string) => key}
      viewOnly={false}
    />
  );
  const choices = () => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'more_actions' }), {
      key: 'Enter',
    });
    return screen.getAllByRole('menuitem').map((item) => item.textContent);
  };
  const website = render(header);
  expect(choices()).toEqual(['export_chat', 'view_only', 'fullscreen']);
  website.unmount();
  root.setAttribute('data-desktop-shell', 'apps');
  render(header);
  expect(choices()).toEqual(['export_chat', 'fullscreen']);
});

describe('the workspace Mira reads from, in the header', () => {
  const home = async (isPersonalWorkspace: boolean) => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(
      <MiraDashboardClientImpl
        currentUser={{ id: 'user' }}
        initialAssistantName="Mira"
        isPersonalWorkspace={isPersonalWorkspace}
        wsId="ws"
      />
    );
    return {
      chat: await screen.findByTestId('chat'),
      live: await screen.findByTestId('live'),
    };
  };
  const selector = 'workspace_context_select';

  it('is left out on the personal Home, except during Live', async () => {
    const { chat, live } = await home(true);
    expect(
      await within(live).findByRole('button', { name: selector })
    ).toHaveTextContent('workspace_context_personal');
    expect(within(chat).queryByRole('button')).toBeNull();
  });

  it('always shows on the Home of a team, where Personal is a surprise', async () => {
    const { chat } = await home(false);
    expect(
      await within(chat).findByRole('button', { name: selector })
    ).toHaveTextContent('workspace_context_personal');
  });

  it('shows another workspace on the personal Home and keeps its place', async () => {
    localStorage.setItem(`${WORKSPACE_CONTEXT_STORAGE_KEY_PREFIX}ws`, 'team');
    const { chat } = await home(true);
    const button = await within(chat).findByRole('button', { name: selector });
    expect(button).toHaveTextContent('Team');
    button.focus();
    act(() => {
      window.dispatchEvent(
        new CustomEvent(WORKSPACE_CONTEXT_EVENT, {
          detail: { wsId: 'ws', workspaceContextId: 'personal' },
        })
      );
    });
    expect(button).toHaveTextContent('workspace_context_personal');
    expect(button).toHaveFocus();
  });
});
