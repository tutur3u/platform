import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskLinksSection } from './TaskLinksSection';
import type { TaskLink } from './taskHistoryTypes';

const prLink: TaskLink = {
  id: 'p1',
  url: 'https://github.com/tutur3u/platform/pull/481',
  kind: 'pullRequest',
  externalId: '481',
  title: 'Shorten onboarding copy',
  state: 'merged',
};

const httpLink: TaskLink = {
  id: 'h1',
  url: 'http://intranet.example/status',
  kind: 'doc',
  title: 'Status page',
};

const legacyLink: TaskLink = {
  url: 'https://old.example/ref',
  kind: 'url',
  legacy: true,
};

const unsafeLink: TaskLink = {
  id: 'bad1',
  url: 'javascript:alert(1)',
  kind: 'url',
  title: 'Unsafe script',
};

describe('TaskLinksSection', () => {
  test('renders all states and hides cached links and actions on no-permission', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="loading"
          links={[]}
          canAddLink
          canRemoveLink
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-links-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="error"
          links={[]}
          canAddLink
          canRemoveLink
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="empty"
          offline
          links={[]}
          canAddLink
          canRemoveLink
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-links-offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="no-permission"
          offline
          links={[prLink]}
          canAddLink
          canRemoveLink
          onAddLink={jest.fn()}
          onRemoveLink={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Linked resources')).toBeOnTheScreen();
    expect(screen.getByTestId('task-links-no-permission')).toBeOnTheScreen();
    expect(screen.queryByText('Shorten onboarding copy')).toBeNull();
    expect(screen.queryByTestId('task-link-add')).toBeNull();
  });

  test('groups by kind, shows hosts, opens only checked http/https via callback, and names unsafe links', async () => {
    const onOpenLink = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          links={[legacyLink, prLink, httpLink, unsafeLink]}
          canAddLink={false}
          canRemoveLink
          onRemoveLink={jest.fn()}
          onOpenLink={onOpenLink}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Pull requests')).toBeOnTheScreen();
    expect(screen.getByText('Docs')).toBeOnTheScreen();
    expect(screen.getByText('Links')).toBeOnTheScreen();
    expect(screen.getByText('github.com')).toBeOnTheScreen();
    expect(
      screen.getByText('Unsupported link · http://intranet.example/status')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('old.example · Edited through the task links field')
    ).toBeOnTheScreen();
    expect(screen.getAllByText(/Unsupported link/)).toHaveLength(2);
    expect(screen.queryByTestId('task-link-add')).toBeNull();

    await fireEvent.press(screen.getByTestId('task-link-p1'));
    expect(onOpenLink).toHaveBeenCalledWith(prLink.url);

    await fireEvent.press(screen.getByTestId('task-link-h1'));

    await fireEvent.press(screen.getByTestId('task-link-bad1'));
    expect(onOpenLink).toHaveBeenCalledTimes(1);
  });

  test('validates https on add, keeps typed URL on refusal, and confirms removal with address', async () => {
    let resolveAdd!: () => void;
    const onAddLink = jest.fn(
      () =>
        new Promise<{ ok: false; reason: 'forbidden' }>((resolve) => {
          resolveAdd = () => resolve({ ok: false, reason: 'forbidden' });
        })
    );
    const onRemoveLink = jest.fn().mockResolvedValue({ ok: true });

    await render(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          links={[prLink, legacyLink]}
          canAddLink
          canRemoveLink
          onAddLink={onAddLink}
          onRemoveLink={onRemoveLink}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-link-add'));
    await fireEvent.changeText(
      screen.getByTestId('task-link-url'),
      'http://insecure.example'
    );
    expect(screen.getByText('Enter a valid https link')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('task-link-url'),
      'https://docs.example/spec'
    );
    await fireEvent.press(screen.getByTestId('task-link-add-submit'));
    await fireEvent.press(screen.getByTestId('task-link-add-submit'));
    expect(onAddLink).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAdd();
      await Promise.resolve();
    });
    expect(screen.getByTestId('task-link-add-error')).toBeOnTheScreen();
    expect(
      screen.getByDisplayValue('https://docs.example/spec')
    ).toBeOnTheScreen();

    // Removing asks confirmation with label and address; legacy links have no remove button.
    expect(screen.getAllByLabelText('Remove link')).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('task-link-remove-p1'));
    expect(screen.getByText('Remove this link?')).toBeOnTheScreen();
    expect(
      screen.getByText(/https:\/\/github\.com\/tutur3u\/platform\/pull\/481/)
    ).toBeOnTheScreen();
    expect(onRemoveLink).not.toHaveBeenCalled();

    const removeButtons = screen.getAllByText('Remove link');
    await fireEvent.press(removeButtons[removeButtons.length - 1]!);
    expect(onRemoveLink).toHaveBeenCalledWith(prLink);
  });

  test('resets open form, typed URL, and ignores late responses when taskId or scopeKey changes', async () => {
    let resolveLate!: () => void;
    const onAddLink = jest.fn(
      () =>
        new Promise<{ ok: false; reason: 'other'; message: string }>(
          (resolve) => {
            resolveLate = () =>
              resolve({
                ok: false,
                reason: 'other',
                message: 'Stale link error',
              });
          }
        )
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          links={[]}
          canAddLink
          canRemoveLink
          onAddLink={onAddLink}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-link-add'));
    await fireEvent.changeText(
      screen.getByTestId('task-link-url'),
      'https://docs.example/a'
    );
    await fireEvent.press(screen.getByTestId('task-link-add-submit'));

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-2"
          status="ready"
          links={[]}
          canAddLink
          canRemoveLink
          onAddLink={onAddLink}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('task-link-add-form')).toBeNull();
    await act(async () => {
      resolveLate();
      await Promise.resolve();
    });
    expect(screen.queryByText('Stale link error')).toBeNull();
  });

  test('enforces 2048-char limit, lowercases only https scheme on submit, and maps invalid refusal to invalid-url copy', async () => {
    const onAddLink = jest
      .fn()
      .mockResolvedValue({ ok: false, reason: 'invalid' as const });

    await render(
      <ThemeProvider reducedMotion>
        <TaskLinksSection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          links={[]}
          canAddLink
          canRemoveLink
          onAddLink={onAddLink}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-link-add'));
    const input = screen.getByTestId('task-link-url');
    expect(input.props.maxLength).toBe(2048);

    // Uppercase scheme passes check and sends only the scheme lowercased.
    await fireEvent.changeText(input, 'HTTPS://Docs.Example/Spec?A=1');
    await fireEvent.press(screen.getByTestId('task-link-add-submit'));

    expect(onAddLink).toHaveBeenCalledWith('https://Docs.Example/Spec?A=1');
    expect(screen.getByTestId('task-link-add-error')).toBeOnTheScreen();
    expect(screen.getByText('Enter a valid https link')).toBeOnTheScreen();
    expect(
      screen.getByDisplayValue('HTTPS://Docs.Example/Spec?A=1')
    ).toBeOnTheScreen();
  });
});
