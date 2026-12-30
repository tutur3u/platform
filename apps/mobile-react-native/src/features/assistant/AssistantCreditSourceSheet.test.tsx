import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantCreditSourceSheet } from './AssistantCreditSourceSheet';
import type { AssistantCreditSummary } from './partsTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const PERSONAL_CREDITS: AssistantCreditSummary = {
  totalAllocated: 1000,
  bonusCredits: 200,
  totalUsed: 200,
  remaining: 1000,
};

const WORKSPACE_CREDITS: AssistantCreditSummary = {
  totalAllocated: 5000,
  bonusCredits: 0,
  totalUsed: 4600,
  remaining: 400,
};

describe('AssistantCreditSourceSheet', () => {
  it('shows only personal credits in a personal workspace and both in a team workspace', async () => {
    const onSelectCreditSource = jest.fn();
    const onClose = jest.fn();

    const screen = await renderWithTheme(
      <AssistantCreditSourceSheet
        scopeKey="u1:personal"
        visible
        canManage
        onClose={onClose}
        status="ready"
        isPersonalWorkspace
        creditSource="personal"
        personalCredits={PERSONAL_CREDITS}
        workspaceCredits={WORKSPACE_CREDITS}
        onSelectCreditSource={onSelectCreditSource}
      />
    );

    expect(screen.getByTestId('assistant-credit-source-personal')).toBeTruthy();
    expect(
      screen.queryByTestId('assistant-credit-source-workspace')
    ).toBeNull();
    expect(
      within(screen.getByTestId('assistant-credit-source-personal')).getByText(
        '1K / 1.2K'
      )
    ).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantCreditSourceSheet
          scopeKey="u1:ws-team"
          visible
          canManage
          onClose={onClose}
          status="ready"
          isPersonalWorkspace={false}
          creditSource="personal"
          personalCredits={PERSONAL_CREDITS}
          workspaceCredits={WORKSPACE_CREDITS}
          workspaceCreditLocked
          onSelectCreditSource={onSelectCreditSource}
        />
      </ThemeProvider>
    );

    // Locked workspace option cannot be tapped.
    expect(
      screen.getByTestId('assistant-credit-source-workspace')
    ).toBeTruthy();
    await fireEvent.press(
      screen.getByTestId('assistant-credit-source-workspace')
    );
    expect(onSelectCreditSource).not.toHaveBeenCalled();

    // Unlocked workspace option triggers selection and closes on success.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantCreditSourceSheet
          scopeKey="u1:ws-team"
          visible
          canManage
          onClose={onClose}
          status="ready"
          isPersonalWorkspace={false}
          creditSource="personal"
          personalCredits={PERSONAL_CREDITS}
          workspaceCredits={WORKSPACE_CREDITS}
          workspaceCreditLocked={false}
          onSelectCreditSource={onSelectCreditSource}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('assistant-credit-source-workspace')
    );
    expect(onSelectCreditSource).toHaveBeenCalledWith('workspace');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('blocks double taps, unlocks immediately on scopeKey change if prior request hangs, and keeps sheet open on refusal', async () => {
    const en = getMessages('en');
    const deferred = createDeferred<boolean>();
    const onSelectCreditSource = jest.fn(() => deferred.promise);
    const onClose = jest.fn();

    const screen = await renderWithTheme(
      <AssistantCreditSourceSheet
        scopeKey="u1:ws1"
        conversationId="c-1"
        visible
        canManage
        onClose={onClose}
        status="ready"
        isPersonalWorkspace={false}
        creditSource="personal"
        personalCredits={PERSONAL_CREDITS}
        workspaceCredits={WORKSPACE_CREDITS}
        onSelectCreditSource={onSelectCreditSource}
      />
    );

    await fireEvent.press(
      screen.getByTestId('assistant-credit-source-workspace')
    );
    await fireEvent.press(
      screen.getByTestId('assistant-credit-source-workspace')
    );
    expect(onSelectCreditSource).toHaveBeenCalledTimes(1);

    // Switching scopeKey unlocks even while the prior scope's promise is still pending.
    const onDenied = jest.fn(() => Promise.resolve(false));
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantCreditSourceSheet
          scopeKey="u2:ws2"
          conversationId="c-1"
          visible
          canManage
          onClose={onClose}
          status="ready"
          isPersonalWorkspace={false}
          creditSource="personal"
          personalCredits={PERSONAL_CREDITS}
          workspaceCredits={WORKSPACE_CREDITS}
          onSelectCreditSource={onDenied}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('assistant-credit-source-workspace')
    );
    expect(onDenied).toHaveBeenCalledTimes(1);
    expect(
      within(screen.getByTestId('assistant-credit-source-error')).getByText(
        en.assistantSettingsSelectionDenied
      )
    ).toBeTruthy();

    await act(async () => {
      deferred.resolve(true);
      await Promise.resolve();
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('defaults canManage to false when omitted', async () => {
    const onSelectCreditSource = jest.fn();

    const screen = await renderWithTheme(
      <AssistantCreditSourceSheet
        scopeKey="u1:ws1"
        visible
        onClose={jest.fn()}
        status="ready"
        isPersonalWorkspace={false}
        creditSource="personal"
        personalCredits={PERSONAL_CREDITS}
        workspaceCredits={WORKSPACE_CREDITS}
        onSelectCreditSource={onSelectCreditSource}
      />
    );

    await fireEvent.press(
      screen.getByTestId('assistant-credit-source-workspace')
    );
    expect(onSelectCreditSource).not.toHaveBeenCalled();
  });

  it('renders unknown credit sources safely as plain text and enforces all screen states', async () => {
    const en = getMessages('en');
    const onRetry = jest.fn();
    const onSelectCreditSource = jest.fn();

    const screen = await renderWithTheme(
      <AssistantCreditSourceSheet
        scopeKey="u1:ws1"
        visible
        onClose={jest.fn()}
        status="ready"
        isPersonalWorkspace={false}
        creditSource="enterprise_pool"
        personalCredits={PERSONAL_CREDITS}
        workspaceCredits={WORKSPACE_CREDITS}
        onSelectCreditSource={onSelectCreditSource}
      />
    );

    expect(
      within(screen.getByTestId('assistant-credit-source-unknown')).getByText(
        'enterprise_pool'
      )
    ).toBeTruthy();

    // No-permission hides all credit balances even when cached.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantCreditSourceSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="no-permission"
          offline
          isPersonalWorkspace={false}
          creditSource="personal"
          personalCredits={PERSONAL_CREDITS}
          workspaceCredits={WORKSPACE_CREDITS}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantSourceLabel)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByTestId('assistant-credit-source-personal')).toBeNull();

    // Loading state.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantCreditSourceSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="loading"
          isPersonalWorkspace={false}
          creditSource={null}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText(en.commonLoading)).toBeTruthy();

    // Error state with retry.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantCreditSourceSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="error"
          isPersonalWorkspace={false}
          creditSource={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantCreditsUnavailable)).toBeTruthy();
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline with saved credits keeps them visible read-only and blocks switching.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantCreditSourceSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="ready"
          offline
          isPersonalWorkspace={false}
          creditSource="personal"
          personalCredits={PERSONAL_CREDITS}
          workspaceCredits={WORKSPACE_CREDITS}
          onSelectCreditSource={onSelectCreditSource}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    await fireEvent.press(
      screen.getByTestId('assistant-credit-source-workspace')
    );
    expect(onSelectCreditSource).not.toHaveBeenCalled();
  });
});
