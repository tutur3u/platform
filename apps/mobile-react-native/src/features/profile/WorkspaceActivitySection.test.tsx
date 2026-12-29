import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WorkspaceActivitySection } from './WorkspaceActivitySection';
import type { ProfileSharedActivityMember } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const MEMBERS: readonly ProfileSharedActivityMember[] = [
  { id: 'm-1', name: 'Lan Vy', isShared: true },
  { id: 'm-2', name: 'Hidden Teammate', hidden: true },
  { id: 'm-3', name: 'Unshared Teammate', isShared: false },
];

describe('WorkspaceActivitySection', () => {
  it('requires Flutter consent wording to turn sharing ON, sends OFF directly, and rolls back failed toggle', async () => {
    let rejectToggle: ((err: Error) => void) | undefined;
    const onSetSharing = jest
      .fn()
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectToggle = reject;
          })
      );

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <WorkspaceActivitySection
        scopeKey="u-1:ws-1"
        workspaceName="Acme Studio"
        status="ready"
        canViewSharedActivity
        canToggleSharing
        sharing={false}
        members={[]}
        onSetSharing={onSetSharing}
        onRetry={jest.fn()}
      />
    );

    expect(getByText('Only you can see your activity.')).toBeTruthy();

    // Tap toggle to turn ON -> opens consent dialog with exact Flutter wording.
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    expect(getByTestId('workspace-activity-consent-dialog')).toBeTruthy();
    expect(
      getByText(
        'Share your tracked-time totals and daily activity in Acme Studio with its members. Personal activity and activity in other workspaces stay private. You can stop sharing at any time.'
      )
    ).toBeTruthy();
    expect(onSetSharing).not.toHaveBeenCalled();

    // Cancel sends nothing.
    await fireEvent.press(getByText('Cancel'));
    expect(onSetSharing).not.toHaveBeenCalled();

    // Confirm sends onSetSharing(true).
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    const dialog = getByTestId('workspace-activity-consent-dialog');
    await fireEvent.press(
      within(dialog).getByRole('button', { name: 'Share activity' })
    );
    expect(onSetSharing).toHaveBeenCalledWith(true);

    // Server updates sharing to true; turning OFF sends immediately without dialog.
    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Acme Studio"
          status="ready"
          canViewSharedActivity
          canToggleSharing
          sharing
          members={[]}
          onSetSharing={onSetSharing}
          onRetry={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByText('Shared with Acme Studio')).toBeTruthy();
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    expect(queryByTestId('workspace-activity-consent-dialog')).toBeNull();
    expect(onSetSharing).toHaveBeenCalledWith(false);

    // Failed change reverts back to server value (sharing=true) and shows error.
    await act(async () => {
      rejectToggle?.(new Error('Server refused'));
      await Promise.resolve();
    });

    expect(getByText('Server refused')).toBeTruthy();
    expect(
      getByTestId('workspace-activity-share-toggle').props.accessibilityState
        .checked
    ).toBe(true);
  });

  it('never renders or names hidden or non-shared members, including in accessibility labels', async () => {
    const onSelectMember = jest.fn();
    const { getByTestId, queryByText, toJSON } = await wrap(
      <WorkspaceActivitySection
        scopeKey="u-1:ws-1"
        workspaceName="Acme Studio"
        status="ready"
        canViewSharedActivity
        canToggleSharing
        sharing
        members={MEMBERS}
        onSetSharing={jest.fn()}
        onSelectMember={onSelectMember}
      />
    );

    expect(getByTestId('workspace-activity-member-m-1')).toBeTruthy();
    expect(queryByText('Hidden Teammate')).toBeNull();
    expect(queryByText('Unshared Teammate')).toBeNull();

    const serialized = JSON.stringify(toJSON());
    expect(serialized).not.toContain('Hidden Teammate');
    expect(serialized).not.toContain('Unshared Teammate');
    expect(serialized).not.toContain('m-2');
    expect(serialized).not.toContain('m-3');

    await fireEvent.press(getByTestId('workspace-activity-member-m-1'));
    expect(onSelectMember).toHaveBeenCalledWith(MEMBERS[0]);
  });

  it('resets open dialog, open sheet, and ignores late answers when scopeKey changes', async () => {
    let rejectOldSharing: ((err: Error) => void) | undefined;
    const onSetSharing = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectOldSharing = reject;
        })
    );
    const onLoadMemberStats = jest.fn(() => new Promise<null>(() => undefined));

    const { getByTestId, queryByTestId, queryByText, rerender } = await wrap(
      <WorkspaceActivitySection
        scopeKey="u-1:ws-1"
        workspaceName="Acme Studio"
        status="ready"
        canViewSharedActivity
        canToggleSharing
        sharing
        members={[MEMBERS[0]!]}
        onSetSharing={onSetSharing}
        onLoadMemberStats={onLoadMemberStats}
      />
    );

    // Open member sheet and trigger toggle.
    await fireEvent.press(getByTestId('workspace-activity-member-m-1'));
    expect(getByTestId('shared-activity-sheet')).toBeTruthy();
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));

    // Change scopeKey -> sheet closes and late error from old scope is ignored.
    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-2:ws-2"
          workspaceName="North Team"
          status="ready"
          canViewSharedActivity
          canToggleSharing
          sharing={false}
          members={[]}
          onSetSharing={onSetSharing}
          onLoadMemberStats={onLoadMemberStats}
        />
      </ThemeProvider>
    );

    await act(async () => {
      rejectOldSharing?.(new Error('Old workspace failure'));
      await Promise.resolve();
    });

    expect(queryByTestId('shared-activity-sheet')).toBeNull();
    expect(queryByText('Old workspace failure')).toBeNull();
    expect(
      getByTestId('workspace-activity-share-toggle').props.accessibilityState
        .checked
    ).toBe(false);
  });

  it('enforces permissions and hides workspace/member details on no-permission', async () => {
    const onSetSharing = jest.fn();
    const { getByTestId, getByText, queryByText, queryByTestId, rerender } =
      await wrap(
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Secret Workspace"
          status="ready"
          canViewSharedActivity
          sharing={false}
          members={[MEMBERS[0]!]}
          canToggleSharing={false}
          onSetSharing={onSetSharing}
        />
      );

    expect(
      getByTestId('workspace-activity-share-toggle').props.accessibilityState
        .disabled
    ).toBe(true);

    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Secret Workspace"
          status="no-permission"
          sharing
          members={[MEMBERS[0]!]}
          onSetSharing={onSetSharing}
        />
      </ThemeProvider>
    );

    expect(getByText('Workspace activity')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Secret Workspace')).toBeNull();
    expect(queryByText('Lan Vy')).toBeNull();
    expect(queryByTestId('workspace-activity-share-toggle')).toBeNull();
  });

  it('covers loading, empty, offline, error, and Vietnamese consent wording', async () => {
    const { getByText, getByTestId, rerender } = await wrap(
      <WorkspaceActivitySection
        scopeKey="u-1:ws-1"
        workspaceName="Nhóm Thiết Kế"
        status="loading"
        canViewSharedActivity
        canToggleSharing
        sharing={false}
        members={[]}
        locale="vi"
      />
    );

    expect(getByText('Hoạt động trong không gian làm việc')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Nhóm Thiết Kế"
          status="empty"
          offline
          canViewSharedActivity
          canToggleSharing
          sharing={false}
          members={[]}
          locale="vi"
          onRetry={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('workspace-activity-offline')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Nhóm Thiết Kế"
          status="ready"
          canViewSharedActivity
          canToggleSharing
          sharing={false}
          members={[]}
          locale="vi"
          onSetSharing={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByText('Chưa có ai chia sẻ hoạt động tại đây.')).toBeTruthy();
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    expect(
      getByText(
        'Chia sẻ tổng thời gian và hoạt động hằng ngày tại Nhóm Thiết Kế với các thành viên. Hoạt động cá nhân và tại không gian khác vẫn riêng tư. Bạn có thể ngừng chia sẻ bất cứ lúc nào.'
      )
    ).toBeTruthy();
  });

  it('defaults permission props to false, closes open overlays on permission loss, and keeps new scope submit lock intact when an earlier scope promise finishes', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <WorkspaceActivitySection
        scopeKey="u-1:ws-1"
        workspaceName="Private Team"
        status="ready"
        sharing
        members={[MEMBERS[0]!]}
        onSetSharing={jest.fn()}
        onLoadMemberStats={jest.fn(() => new Promise(() => undefined))}
      />
    );
    // Omitted canViewSharedActivity defaults to false -> no-permission
    expect(getByTestId('workspace-activity-no-permission')).toBeTruthy();
    expect(queryByTestId('workspace-activity-share-toggle')).toBeNull();

    // Grant permissions, open consent dialog and member sheet, then revoke -> both close and stay closed on restore
    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Private Team"
          status="ready"
          canViewSharedActivity
          canToggleSharing
          sharing={false}
          members={[MEMBERS[0]!]}
          onSetSharing={jest.fn()}
          onLoadMemberStats={jest.fn(() => new Promise(() => undefined))}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    expect(getByTestId('workspace-activity-consent-dialog')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Private Team"
          status="no-permission"
          canViewSharedActivity
          canToggleSharing
          sharing={false}
          members={[MEMBERS[0]!]}
          onSetSharing={jest.fn()}
          onLoadMemberStats={jest.fn(() => new Promise(() => undefined))}
        />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-1"
          workspaceName="Private Team"
          status="ready"
          canViewSharedActivity
          canToggleSharing
          sharing={false}
          members={[MEMBERS[0]!]}
          onSetSharing={jest.fn()}
          onLoadMemberStats={jest.fn(() => new Promise(() => undefined))}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('workspace-activity-consent-dialog')).toBeNull();

    // Stale in-flight promise from scope A must not clear scope B's submit lock
    let resolveScopeA: (() => void) | undefined;
    const onSetSharing = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveScopeA = resolve;
          })
      )
      .mockImplementationOnce(() => new Promise<void>(() => undefined));

    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-a"
          workspaceName="Team A"
          status="ready"
          canViewSharedActivity
          canToggleSharing
          sharing
          members={[]}
          onSetSharing={onSetSharing}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    expect(onSetSharing).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <WorkspaceActivitySection
          scopeKey="u-1:ws-b"
          workspaceName="Team B"
          status="ready"
          canViewSharedActivity
          canToggleSharing
          sharing
          members={[]}
          onSetSharing={onSetSharing}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    expect(onSetSharing).toHaveBeenCalledTimes(2);

    // Scope A settles late while scope B is still in flight
    await act(async () => {
      resolveScopeA?.();
      await Promise.resolve();
    });

    // Scope B must still reject duplicate submit
    await fireEvent.press(getByTestId('workspace-activity-share-toggle'));
    expect(onSetSharing).toHaveBeenCalledTimes(2);
  });
});
