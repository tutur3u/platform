import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantSettingsScreen } from './AssistantSettingsScreen';
import type { AssistantMemoryItem, AssistantSoulRecord } from './settingsTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const SAMPLE_SOUL: AssistantSoulRecord = {
  name: 'Mira',
  tone: 'balanced',
  verbosity: 'thorough',
  personality: 'Helpful assistant',
  boundaries: 'Keep responses factual',
  extraFields: { voicePreset: 'nova-v2', systemFlags: { beta: true } },
};

const SAMPLE_MEMORIES: readonly AssistantMemoryItem[] = [
  {
    id: 'mem-1',
    value: 'Prefers concise weekly summaries',
    revision: 3,
    extraFields: { source: 'chat-turn-9', confidence: 0.94 },
  },
];

describe('AssistantSettingsScreen', () => {
  it('preserves hidden extraFields on soul and memory save and keeps chosen tone when late data arrives', async () => {
    const onSaveSoul = jest.fn();
    const onSaveMemory = jest.fn();
    const screen = await renderWithTheme(
      <AssistantSettingsScreen
        scopeKey="u1:ws1"
        status="ready"
        soul={SAMPLE_SOUL}
        memoryEnabled
        memories={SAMPLE_MEMORIES}
        keepLiveWhileBrowsing={false}
        onSaveSoul={onSaveSoul}
        onSaveMemory={onSaveMemory}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-soul-tone'));
    await fireEvent.press(
      screen.getByText(getMessages('en').assistantPersonalityWarm)
    );

    await screen.rerender(
      <ThemeProvider>
        <AssistantSettingsScreen
          scopeKey="u1:ws1"
          status="ready"
          soul={{ ...SAMPLE_SOUL, tone: 'formal' }}
          memoryEnabled
          memories={SAMPLE_MEMORIES}
          keepLiveWhileBrowsing={false}
          onSaveSoul={onSaveSoul}
          onSaveMemory={onSaveMemory}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('assistant-soul-save'));
    expect(onSaveSoul).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Mira',
        tone: 'warm',
        extraFields: { voicePreset: 'nova-v2', systemFlags: { beta: true } },
      })
    );

    await fireEvent.press(screen.getByTestId('assistant-memory-edit-mem-1'));
    await fireEvent.changeText(
      screen.getByTestId('assistant-memory-input'),
      'Prefers bullet lists'
    );
    await fireEvent.press(screen.getByTestId('assistant-memory-save'));
    expect(onSaveMemory).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'mem-1',
        value: 'Prefers bullet lists',
        revision: 3,
        extraFields: { source: 'chat-turn-9', confidence: 0.94 },
      })
    );
  });

  it('clears edited draft and open memory sheet when scopeKey changes', async () => {
    const screen = await renderWithTheme(
      <AssistantSettingsScreen
        scopeKey="u1:ws1"
        status="ready"
        soul={SAMPLE_SOUL}
        memoryEnabled
        memories={SAMPLE_MEMORIES}
        keepLiveWhileBrowsing={false}
        onSaveSoul={jest.fn()}
        onSaveMemory={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('assistant-soul-name'),
      'Custom Mira'
    );
    await fireEvent.press(screen.getByTestId('assistant-memory-edit-mem-1'));
    expect(screen.getByTestId('assistant-memory-sheet')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <AssistantSettingsScreen
          scopeKey="u2:ws2"
          status="ready"
          soul={{ ...SAMPLE_SOUL, name: 'Workspace B' }}
          memoryEnabled={false}
          memories={[]}
          keepLiveWhileBrowsing={false}
          onSaveSoul={jest.fn()}
          onSaveMemory={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('assistant-soul-name').props.value).toBe(
      'Workspace B'
    );
    expect(screen.queryByTestId('assistant-memory-sheet')).toBeNull();
  });

  it('confirms before deleting memory and hides mutating actions when canManage is false', async () => {
    const en = getMessages('en');
    const onDeleteMemory = jest.fn();
    const screen = await renderWithTheme(
      <AssistantSettingsScreen
        scopeKey="u1:ws1"
        status="ready"
        soul={SAMPLE_SOUL}
        memoryEnabled
        memories={SAMPLE_MEMORIES}
        keepLiveWhileBrowsing={false}
        onDeleteMemory={onDeleteMemory}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-memory-delete-mem-1'));
    expect(onDeleteMemory).not.toHaveBeenCalled();
    await fireEvent.press(
      within(screen.getByTestId('assistant-memory-delete-dialog')).getByText(
        en.commonDelete
      )
    );
    expect(onDeleteMemory).toHaveBeenCalledWith('mem-1');

    await screen.rerender(
      <ThemeProvider>
        <AssistantSettingsScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          locale="vi"
          canManage={false}
          soul={SAMPLE_SOUL}
          memoryEnabled
          memories={SAMPLE_MEMORIES}
          keepLiveWhileBrowsing={false}
          onSaveSoul={jest.fn()}
          onDeleteMemory={onDeleteMemory}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.queryByTestId('assistant-soul-save')).toBeNull();
    expect(screen.queryByTestId('assistant-memory-delete-mem-1')).toBeNull();
  });

  it('asks before leaving with changed personality or memory text', async () => {
    const onBack = jest.fn();
    const m = getMessages('en');
    const screen = await renderWithTheme(
      <AssistantSettingsScreen
        scopeKey="u1:ws1"
        status="ready"
        soul={SAMPLE_SOUL}
        memoryEnabled
        memories={SAMPLE_MEMORIES}
        keepLiveWhileBrowsing={false}
        onSaveSoul={jest.fn()}
        onSaveMemory={jest.fn()}
        onBack={onBack}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-memory-edit-mem-1'));
    await fireEvent.changeText(
      screen.getByTestId('assistant-memory-input'),
      'Prefers long summaries'
    );
    await fireEvent.press(screen.getAllByLabelText(m.commonClose)[0]!);
    await fireEvent.press(screen.getByText(m.commonCancel));
    expect(screen.getByTestId('assistant-memory-input').props.value).toBe(
      'Prefers long summaries'
    );
    await fireEvent.press(screen.getAllByLabelText(m.commonClose)[0]!);
    await fireEvent.press(screen.getByText(m.officeDiscard));
    expect(screen.queryByTestId('assistant-memory-input')).toBeNull();
    await fireEvent.press(screen.getByTestId('assistant-memory-edit-mem-1'));
    expect(screen.getByTestId('assistant-memory-input').props.value).toBe(
      'Prefers concise weekly summaries'
    );
    await fireEvent.press(screen.getAllByLabelText(m.commonClose)[0]!);

    await fireEvent.press(screen.getByTestId('assistant-soul-tone'));
    await fireEvent.press(screen.getByText(m.assistantPersonalityWarm));
    await fireEvent.press(screen.getByLabelText(m.navBack));
    expect(onBack).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(m.officeDiscard));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
