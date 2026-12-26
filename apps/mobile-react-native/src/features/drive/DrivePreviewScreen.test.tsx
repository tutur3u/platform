import React from 'react';
import { Text as RNText } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { DrivePreviewScreen } from './DrivePreviewScreen';
import type { DrivePreviewFile, DrivePreviewResource } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const IMAGE_FILE: DrivePreviewFile = {
  path: 'Photos/diagram.png',
  name: 'diagram.png',
  size: 2048,
  contentType: 'image/png',
  updatedAtLabel: 'Dec 26, 2026 09:00',
};

const PDF_FILE: DrivePreviewFile = {
  path: 'Docs/quarterly.pdf',
  name: 'quarterly.pdf',
  size: 1536,
  contentType: 'application/pdf',
};

const VALID_PREVIEW: DrivePreviewResource = {
  scopeKey: 'acct-1:ws-1',
  filePath: 'Photos/diagram.png',
  signedUrl: 'https://storage.example.invalid/signed/diagram.png?token=abc',
  sniffedType: 'png',
};

describe('DrivePreviewScreen', () => {
  it('renders a raster image for a matching checked HTTPS preview and passes checked URL to callbacks', async () => {
    const onOpenExternal = jest.fn();
    const onShare = jest.fn();

    const { getByTestId, queryByTestId } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={IMAGE_FILE}
        preview={VALID_PREVIEW}
        canViewDrive
        onOpenExternal={onOpenExternal}
        onShare={onShare}
      />
    );

    const image = getByTestId('drive-preview-image');
    expect(image.props.source).toEqual({ uri: VALID_PREVIEW.signedUrl });
    expect(queryByTestId('drive-preview-fallback')).toBeNull();

    await fireEvent.press(getByTestId('drive-preview-header-open'));
    expect(onOpenExternal).toHaveBeenCalledWith(VALID_PREVIEW.signedUrl);

    await fireEvent.press(getByTestId('drive-preview-header-share'));
    expect(onShare).toHaveBeenCalledWith(VALID_PREVIEW.signedUrl);
  });

  it('falls back to file name, type, and open action when an image fails to load', async () => {
    const onOpenExternal = jest.fn();

    const { getByTestId, queryByTestId } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={IMAGE_FILE}
        preview={VALID_PREVIEW}
        canViewDrive
        onOpenExternal={onOpenExternal}
      />
    );

    await fireEvent(getByTestId('drive-preview-image'), 'error');

    expect(queryByTestId('drive-preview-image')).toBeNull();
    expect(getByTestId('drive-preview-fallback')).toBeTruthy();
    expect(getByTestId('drive-preview-file-name').props.children).toBe(
      'diagram.png'
    );
    expect(getByTestId('drive-preview-file-type')).toBeTruthy();

    await fireEvent.press(getByTestId('drive-preview-open-external'));
    expect(onOpenExternal).toHaveBeenCalledWith(VALID_PREVIEW.signedUrl);
  });

  it('resets imageFailed when a fresh signedUrl arrives for the same file', async () => {
    const refreshedPreview: DrivePreviewResource = {
      ...VALID_PREVIEW,
      signedUrl:
        'https://storage.example.invalid/signed/diagram.png?token=fresh',
    };

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={IMAGE_FILE}
        preview={VALID_PREVIEW}
        canViewDrive
        onOpenExternal={jest.fn()}
      />
    );

    await fireEvent(getByTestId('drive-preview-image'), 'error');
    expect(queryByTestId('drive-preview-image')).toBeNull();
    expect(getByTestId('drive-preview-fallback')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <DrivePreviewScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          file={IMAGE_FILE}
          preview={refreshedPreview}
          canViewDrive
          onOpenExternal={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('drive-preview-fallback')).toBeNull();
    expect(getByTestId('drive-preview-image').props.source).toEqual({
      uri: refreshedPreview.signedUrl,
    });
  });

  it('refuses inline rendering when sniffedType is unknown even if name and server MIME claim PNG', async () => {
    const onOpenExternal = jest.fn();
    const unverifiedPreview: DrivePreviewResource = {
      scopeKey: 'acct-1:ws-1',
      filePath: IMAGE_FILE.path,
      signedUrl:
        'https://storage.example.invalid/signed/diagram.png?token=unverified',
      sniffedType: 'unknown',
    };

    const { getByTestId, queryByTestId } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={IMAGE_FILE}
        preview={unverifiedPreview}
        canViewDrive
        onOpenExternal={onOpenExternal}
      />
    );

    expect(queryByTestId('drive-preview-image')).toBeNull();
    expect(getByTestId('drive-preview-fallback')).toBeTruthy();
    await fireEvent.press(getByTestId('drive-preview-open-external'));
    expect(onOpenExternal).toHaveBeenCalledWith(unverifiedPreview.signedUrl);
  });

  it('renders a host-provided PDF view only when sniffedType is pdf and falls back otherwise', async () => {
    const onOpenExternal = jest.fn();
    const pdfPreview: DrivePreviewResource = {
      scopeKey: 'acct-1:ws-1',
      filePath: PDF_FILE.path,
      signedUrl: 'https://storage.example.invalid/signed/quarterly.pdf',
      sniffedType: 'pdf',
    };

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={PDF_FILE}
        preview={pdfPreview}
        canViewDrive
        onOpenExternal={onOpenExternal}
      />
    );

    expect(queryByTestId('drive-preview-image')).toBeNull();
    expect(getByTestId('drive-preview-fallback')).toBeTruthy();
    expect(getByTestId('drive-preview-file-name')).toHaveTextContent(
      'quarterly.pdf'
    );
    expect(getByText('application/pdf')).toBeTruthy();
    expect(getByText('1.5 KB')).toBeTruthy();

    await fireEvent.press(getByTestId('drive-preview-open-external'));
    expect(onOpenExternal).toHaveBeenCalledWith(pdfPreview.signedUrl);

    await rerender(
      <ThemeProvider mode="light">
        <DrivePreviewScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          file={PDF_FILE}
          preview={pdfPreview}
          canViewDrive
          renderPdf={(url) => <RNText testID="native-pdf-view">{url}</RNText>}
          onOpenExternal={onOpenExternal}
        />
      </ThemeProvider>
    );

    expect(getByTestId('drive-preview-pdf-card')).toBeTruthy();
    expect(getByTestId('native-pdf-view')).toBeTruthy();
  });

  it.each([
    {
      label: 'HTML document',
      file: {
        path: 'Web/index.html',
        name: 'index.html',
        contentType: 'text/html',
      },
    },
    {
      label: 'HTML ending in path with PNG name and sniffed PNG bytes',
      file: {
        path: 'Web/page.htm',
        name: 'diagram.png',
        contentType: 'image/png',
      },
    },
    {
      label: 'SVG graphic',
      file: {
        path: 'Brand/logo.svg',
        name: 'logo.svg',
        contentType: 'image/svg+xml',
      },
    },
    {
      label: 'SVG with spoofed PNG MIME and sniffed PNG bytes',
      file: {
        path: 'Brand/icon.svg',
        name: 'icon.svg',
        contentType: 'image/png',
      },
    },
    {
      label: 'PNG filename with SVG MIME',
      file: {
        path: 'Brand/fake.png',
        name: 'fake.png',
        contentType: 'image/svg+xml',
      },
    },
  ])(
    'never renders $label inline and offers opening elsewhere',
    async ({ file }) => {
      const onOpenExternal = jest.fn();
      const preview: DrivePreviewResource = {
        scopeKey: 'acct-1:ws-1',
        filePath: file.path,
        signedUrl: `https://storage.example.invalid/signed/${file.name}`,
        sniffedType: 'png',
      };

      const { getByTestId, queryByTestId } = await wrap(
        <DrivePreviewScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          file={file}
          preview={preview}
          canViewDrive
          onOpenExternal={onOpenExternal}
        />
      );

      expect(queryByTestId('drive-preview-image')).toBeNull();
      expect(getByTestId('drive-preview-fallback')).toBeTruthy();
      expect(getByTestId('drive-preview-file-name').props.children).toBe(
        file.name
      );

      await fireEvent.press(getByTestId('drive-preview-open-external'));
      expect(onOpenExternal).toHaveBeenCalledWith(preview.signedUrl);
    }
  );

  it('refuses non-HTTPS and unsafe URLs without printing them in error text or logs', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const onOpenExternal = jest.fn();

    try {
      for (const badUrl of [
        'http://storage.example.invalid/diagram.png?token=secret1',
        'javascript:alert(1)',
        'file:///tmp/secret.png',
        'https://user:pass@storage.example.invalid/diagram.png',
      ]) {
        const { queryByTestId, queryByText, unmount } = await wrap(
          <DrivePreviewScreen
            scopeKey="acct-1:ws-1"
            status="ready"
            file={IMAGE_FILE}
            preview={{
              scopeKey: 'acct-1:ws-1',
              filePath: IMAGE_FILE.path,
              signedUrl: badUrl,
              sniffedType: 'png',
            }}
            canViewDrive
            onOpenExternal={onOpenExternal}
          />
        );

        expect(queryByTestId('drive-preview-image')).toBeNull();
        expect(queryByTestId('drive-preview-open-external')).toBeNull();
        expect(queryByText(new RegExp(badUrl.slice(0, 12)))).toBeNull();
        await unmount();
      }

      expect(onOpenExternal).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('never writes link addresses into callback errors or sanitized error banners', async () => {
    const secretUrl =
      'https://storage.example.invalid/signed/secret?token=xyz987';
    const onOpenExternal = jest
      .fn()
      .mockRejectedValue(new Error(`Unable to open ${secretUrl}`));

    const { getByTestId, queryByText } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={PDF_FILE}
        preview={{
          scopeKey: 'acct-1:ws-1',
          filePath: PDF_FILE.path,
          signedUrl: secretUrl,
          sniffedType: 'unknown',
        }}
        errorBanner={`Failed loading ${secretUrl}`}
        canViewDrive
        onOpenExternal={onOpenExternal}
      />
    );

    await fireEvent.press(getByTestId('drive-preview-open-external'));

    expect(getByTestId('drive-preview-action-error')).toBeTruthy();
    expect(queryByText(/storage\.example\.invalid/)).toBeNull();
    expect(queryByText(/xyz987/)).toBeNull();
  });

  it('ignores answers arriving for an earlier file or earlier scopeKey and resets state on change', async () => {
    let rejectOpen!: (reason: Error) => void;
    const onOpenExternal = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectOpen = reject;
        })
    );

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={IMAGE_FILE}
        preview={VALID_PREVIEW}
        canViewDrive
        onOpenExternal={onOpenExternal}
      />
    );

    await fireEvent.press(getByTestId('drive-preview-header-open'));
    expect(onOpenExternal).toHaveBeenCalledTimes(1);

    // Switch to another file while old preview prop is still present.
    await rerender(
      <ThemeProvider mode="light">
        <DrivePreviewScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          file={PDF_FILE}
          preview={VALID_PREVIEW}
          canViewDrive
          onOpenExternal={onOpenExternal}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('drive-preview-image')).toBeNull();
    expect(queryByTestId('drive-preview-open-external')).toBeNull();

    // Rejecting the earlier file's action must not surface an error on the new file.
    await act(async () => {
      rejectOpen(new Error('late error'));
    });
    expect(queryByTestId('drive-preview-action-error')).toBeNull();

    // Switching scopeKey also ignores a preview tagged with the old scopeKey.
    await rerender(
      <ThemeProvider mode="light">
        <DrivePreviewScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          file={IMAGE_FILE}
          preview={VALID_PREVIEW}
          canViewDrive
          onOpenExternal={onOpenExternal}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('drive-preview-image')).toBeNull();
  });

  it('locks duplicate taps while opening externally', async () => {
    let resolveOpen!: () => void;
    const onOpenExternal = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveOpen = resolve;
        })
    );

    const { getByTestId } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={PDF_FILE}
        preview={{
          scopeKey: 'acct-1:ws-1',
          filePath: PDF_FILE.path,
          signedUrl: 'https://storage.example.invalid/signed/quarterly.pdf',
          sniffedType: 'unknown',
        }}
        canViewDrive
        onOpenExternal={onOpenExternal}
      />
    );

    const btn = getByTestId('drive-preview-open-external');
    await fireEvent.press(btn);
    await fireEvent.press(btn);
    expect(onOpenExternal).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveOpen();
    });
  });

  it('shows only the general Drive title and no cached file info or buttons on no-permission', async () => {
    const { getAllByText, queryByText, queryByTestId } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        file={IMAGE_FILE}
        preview={VALID_PREVIEW}
        canViewDrive={false}
        onOpenExternal={jest.fn()}
        onShare={jest.fn()}
      />
    );

    expect(getAllByText('Drive').length).toBeGreaterThanOrEqual(1);
    expect(queryByText('diagram.png')).toBeNull();
    expect(queryByTestId('drive-preview-image')).toBeNull();
    expect(queryByTestId('drive-preview-header-open')).toBeNull();
    expect(queryByTestId('drive-preview-header-share')).toBeNull();
  });

  it('renders loading, empty, error with retry, and offline states', async () => {
    const onRetry = jest.fn();

    const { getByText, rerender } = await wrap(
      <DrivePreviewScreen
        scopeKey="acct-1:ws-1"
        status="error"
        file={PDF_FILE}
        canViewDrive
        onRetry={onRetry}
      />
    );
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <DrivePreviewScreen
          scopeKey="acct-1:ws-1"
          status="empty"
          file={null}
          offline
          canViewDrive
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(getByText('You are offline')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <DrivePreviewScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          file={IMAGE_FILE}
          preview={VALID_PREVIEW}
          offline
          canViewDrive
          locale="vi"
        />
      </ThemeProvider>
    );
    expect(getByText('Bạn đang ngoại tuyến')).toBeTruthy();
  });
});
