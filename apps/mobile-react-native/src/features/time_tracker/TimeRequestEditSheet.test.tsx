import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { TimeRequestEditSheet } from './TimeRequestEditSheet';
import type {
  TimeRequestEditRecord,
  TimeRequestProofImage,
} from './partsTypes';

const existingProof: TimeRequestProofImage = {
  id: 'img-1',
  path: 'req-1/existing.png',
  name: 'receipt-1.png',
  sizeBytes: 20480,
  state: 'existing',
  url: 'https://cdn.example.com/receipt-1.png',
  isExisting: true,
};

const insecureProof: TimeRequestProofImage = {
  id: 'img-bad',
  path: 'req-1/insecure.png',
  name: 'insecure.png',
  sizeBytes: 1024,
  state: 'existing',
  url: 'http://cdn.example.com/insecure.png',
  isExisting: true,
};

const baseRequest: TimeRequestEditRecord = {
  id: 'req-1',
  title: 'Night deployment',
  description: 'Cutover verification',
  startTime: '2026-12-25T23:30:00Z',
  endTime: '2026-12-26T01:15:00Z',
  status: 'pending',
  requesterName: 'Linh',
  images: [existingProof, insecureProof],
  categoryId: 'cat-ops',
  taskId: 'task-99',
  workspaceId: 'ws-1',
  userId: 'u-1',
  preservedFields: { source: 'mobile' },
};

describe('TimeRequestEditSheet', () => {
  test('edits midnight and DST times in whole seconds, refuses end <= start, and carries unshown fields on save', async () => {
    const en = getMessages('en');
    const onSave = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          timeZone="America/New_York"
          request={{
            ...baseRequest,
            // 2026-03-08 01:30 EST -> 03:30 EDT = 1h (3600s) across DST spring-forward.
            startTime: '2026-03-08T06:30:00Z',
            endTime: '2026-03-08T07:30:00Z',
          }}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('time-request-edit-duration')).toHaveTextContent(
      '1h 0m'
    );

    // Open end-time editor and enter an end time before start -> refused.
    await fireEvent.press(screen.getByTestId('time-request-edit-end-field'));
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-end-time'),
      '01:00'
    );
    expect(screen.getByTestId('time-request-edit-duration')).toHaveTextContent(
      en.timerInvalidDuration
    );
    await fireEvent.press(screen.getByTestId('time-request-edit-save'));
    expect(onSave).not.toHaveBeenCalled();

    // Change to DST fall-back crossing: 2026-11-01 00:30 EDT -> 02:30 EST = 3h (10800s).
    await fireEvent.press(screen.getByTestId('time-request-edit-start-field'));
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-start-date'),
      '2026-11-01'
    );
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-start-time'),
      '00:30'
    );
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-end-date'),
      '2026-11-01'
    );
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-end-time'),
      '02:30'
    );

    expect(screen.getByTestId('time-request-edit-duration')).toHaveTextContent(
      '3h 0m'
    );

    await fireEvent.press(screen.getByTestId('time-request-edit-save'));
    await Promise.resolve();

    expect(onSave).toHaveBeenCalledWith(
      {
        title: 'Night deployment',
        description: 'Cutover verification',
        startTime: '2026-11-01T04:30:00.000Z',
        endTime: '2026-11-01T07:30:00.000Z',
      },
      'req-1'
    );
  });

  test('preserves untouched sub-minute seconds and DST fall-back fold timestamps verbatim and sends empty string when description is cleared', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          timeZone="America/New_York"
          request={{
            ...baseRequest,
            // 01:30:15 EDT -> 01:30:45 EST across DST fall-back fold (3630s).
            startTime: '2026-11-01T05:30:15Z',
            endTime: '2026-11-01T06:30:45Z',
            images: [],
          }}
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('time-request-edit-duration')).toHaveTextContent(
      '1h 0m 30s'
    );
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-title'),
      'Fold edit'
    );
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-description'),
      '   '
    );
    await fireEvent.press(screen.getByTestId('time-request-edit-save'));
    await Promise.resolve();

    expect(onSave).toHaveBeenCalledWith(
      {
        title: 'Fold edit',
        description: '',
        startTime: '2026-11-01T05:30:15Z',
        endTime: '2026-11-01T06:30:45Z',
      },
      'req-1'
    );

    // Sub-minute request (45s) keeps exact seconds and does not show Invalid duration.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          timeZone="UTC"
          request={{
            ...baseRequest,
            id: 'req-submin',
            startTime: '2026-12-25T10:00:00Z',
            endTime: '2026-12-25T10:00:45Z',
            images: [],
          }}
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('time-request-edit-duration')).toHaveTextContent(
      '45s'
    );
  });

  test('handles proof image callbacks (choose, take, open), shows name/size/state, enforces https-only URLs, and keeps typed text and chosen pictures on failed save', async () => {
    const pickedPhoto: TimeRequestProofImage = {
      id: 'new-1',
      path: 'local/new-photo.jpg',
      name: 'desk-proof.jpg',
      sizeBytes: 153600,
      state: 'pending',
      url: null,
      isExisting: false,
    };
    const onTakePhoto = jest.fn().mockResolvedValue(pickedPhoto);
    const onPickFromGallery = jest.fn().mockResolvedValue([]);
    const onOpenImage = jest.fn();
    const onSave = jest
      .fn()
      .mockRejectedValueOnce(new Error('Upload timeout'))
      .mockResolvedValueOnce(undefined);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          timeZone="UTC"
          request={baseRequest}
          onTakePhoto={onTakePhoto}
          onPickFromGallery={onPickFromGallery}
          onOpenImage={onOpenImage}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Name, size, and state are visible.
    expect(
      screen.getByTestId('time-request-proof-name-img-1')
    ).toHaveTextContent('receipt-1.png');
    expect(
      screen.getByTestId('time-request-proof-size-img-1')
    ).toHaveTextContent('20 KB');
    expect(
      screen.getByTestId('time-request-proof-state-img-1')
    ).toBeOnTheScreen();

    // Checked https proof image renders thumbnail and invokes onOpenImage.
    expect(
      screen.getByTestId('time-request-proof-thumb-img-img-1')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('time-request-proof-open-img-1'));
    expect(onOpenImage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'img-1' }),
      'https://cdn.example.com/receipt-1.png'
    );

    // Non-https http:// image is blocked: no Image thumbnail, warning shown, onOpenImage NOT called.
    expect(
      screen.queryByTestId('time-request-proof-thumb-img-img-bad')
    ).toBeNull();
    expect(
      screen.getByTestId('time-request-proof-blocked-img-bad')
    ).toBeOnTheScreen();
    await fireEvent.press(
      screen.getByTestId('time-request-proof-open-img-bad')
    );
    expect(onOpenImage).toHaveBeenCalledTimes(1);

    // Remove insecure existing image and take a new photo.
    await fireEvent.press(
      screen.getByTestId('time-request-proof-remove-img-bad')
    );
    await fireEvent.press(screen.getByTestId('time-request-add-image-button'));
    expect(
      screen.getByTestId('time-request-image-source-dialog')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Camera'));
    await Promise.resolve();
    await Promise.resolve();

    expect(
      screen.getByTestId('time-request-proof-name-new-1')
    ).toHaveTextContent('desk-proof.jpg');
    expect(
      screen.getByTestId('time-request-proof-size-new-1')
    ).toHaveTextContent('150 KB');

    // Type updated title and trigger failed save -> stays open with text AND chosen picture intact.
    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-title'),
      'Night deployment (revised)'
    );
    await fireEvent.press(screen.getByTestId('time-request-edit-save'));
    await Promise.resolve();
    await Promise.resolve();

    expect(
      screen.getByTestId('time-request-edit-save-error')
    ).toBeOnTheScreen();
    expect(screen.getByText('Upload timeout')).toBeOnTheScreen();
    expect(screen.getByTestId('time-request-edit-title').props.value).toBe(
      'Night deployment (revised)'
    );
    expect(
      screen.getByTestId('time-request-proof-name-new-1')
    ).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    // Retry succeeds with exact server editRequestSchema fields.
    await fireEvent.press(screen.getByTestId('time-request-edit-save'));
    await Promise.resolve();
    expect(onSave).toHaveBeenLastCalledWith(
      {
        title: 'Night deployment (revised)',
        description: 'Cutover verification',
        startTime: '2026-12-25T23:30:00Z',
        endTime: '2026-12-26T01:15:00Z',
        removedImages: ['req-1/insecure.png'],
        newImagePaths: ['local/new-photo.jpg'],
      },
      'req-1'
    );
  });

  test('keeps typed text and chosen photos across transient null reload, asks before closing during reload, and closes on scopeKey change', async () => {
    const pickedPhoto: TimeRequestProofImage = {
      id: 'new-transient',
      path: 'local/transient.jpg',
      name: 'transient.jpg',
      sizeBytes: 4096,
      state: 'pending',
      url: null,
      isExisting: false,
    };
    const onClose = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          request={baseRequest}
          onTakePhoto={jest.fn().mockResolvedValue(pickedPhoto)}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-title'),
      'Keep me during reload'
    );
    await fireEvent.press(screen.getByTestId('time-request-add-image-button'));
    // A camera-only picker opens directly.
    expect(await screen.findByText('transient.jpg')).toBeOnTheScreen();

    // Transient null reload keeps typed title and chosen photo intact.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          request={null}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('time-request-edit-title').props.value).toBe(
      'Keep me during reload'
    );
    expect(
      screen.getByTestId('time-request-proof-name-new-transient')
    ).toBeOnTheScreen();

    // Leaving during the reload still asks before discarding.
    await fireEvent.press(screen.getByTestId('time-request-edit-cancel'));
    expect(
      screen.getByTestId('time-request-edit-discard-dialog')
    ).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    // Switching scopeKey clears state and closes the open sheet.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-2:ws-2"
          visible
          request={baseRequest}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('resets draft when scopeKey or request.id changes and hides content in no-permission', async () => {
    const secondRequest: TimeRequestEditRecord = {
      ...baseRequest,
      id: 'req-2',
      title: 'Second request',
      images: [],
    };
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          request={baseRequest}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('time-request-edit-title'),
      'Unsaved edit on req-1'
    );

    // Switching request resets fields cleanly.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-1:ws-1"
          visible
          request={secondRequest}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('time-request-edit-title').props.value).toBe(
      'Second request'
    );

    // no-permission shows only general title, no request data or buttons.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeRequestEditSheet
          scopeKey="u-2:ws-2"
          visible
          canManage={false}
          request={baseRequest}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('time-request-edit-title')).toBeNull();
    expect(screen.queryByTestId('time-request-edit-save')).toBeNull();
    expect(screen.queryByText('Night deployment')).toBeNull();
  });
});
