import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { SlidesSlidePreview } from './SlidesSlidePreview';
import type { SlidesMarkdownSlide } from './editTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

function makeSlide(markdown: string): SlidesMarkdownSlide {
  return { markdown, speakerNotes: '', startOffset: 0 };
}

describe('SlidesSlidePreview', () => {
  it('renders markdown as plain drawn text and keeps raw HTML literal', async () => {
    const slide = makeSlide(
      [
        '# Quarterly Goals',
        '',
        'Literal HTML: <script>alert("x")</script> and <div>kept</div>',
        '',
        '- **Revenue** growth',
        '- *Launch* milestone',
      ].join('\n')
    );

    const screen = await renderWithTheme(
      <SlidesSlidePreview slide={slide} interactive />
    );

    expect(screen.getByText('Quarterly Goals')).toBeTruthy();
    expect(
      screen.getByText(
        'Literal HTML: <script>alert("x")</script> and <div>kept</div>'
      )
    ).toBeTruthy();
    expect(screen.getByText('Revenue')).toBeTruthy();
    expect(screen.getByText('Launch')).toBeTruthy();
  });

  it('opens only https links via callback with host shown and keeps non-https links inert', async () => {
    const onOpenLink = jest.fn();
    const slide = makeSlide(
      [
        'Read [Spec](https://docs.example.com/slides/spec)',
        'Bad [PlainHttp](http://insecure.example.com/a)',
        'Bad [Script](javascript:alert(1))',
        'Bad [Data](data:text/html,hi)',
      ].join('\n\n')
    );

    const screen = await renderWithTheme(
      <SlidesSlidePreview slide={slide} interactive onOpenLink={onOpenLink} />
    );

    const links = screen.getAllByTestId('slides-preview-link');
    expect(links).toHaveLength(1);
    expect(screen.getByText('Spec (docs.example.com)')).toBeTruthy();

    await fireEvent.press(links[0]!);
    expect(onOpenLink).toHaveBeenCalledTimes(1);
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://docs.example.com/slides/spec'
    );

    expect(screen.getByText(/PlainHttp/)).toBeTruthy();
    expect(screen.getByText(/Script/)).toBeTruthy();
    expect(screen.getByText(/Data/)).toBeTruthy();
  });

  it('renders pictures only from a checked https source returned by the host and falls back to alt text', async () => {
    const slide = makeSlide(
      [
        '![Chart diagram](asset://approved-chart)',
        '![Blocked photo](https://untrusted.example.net/pic.png)',
        '![Http photo](http://cdn.example.com/insecure.png)',
      ].join('\n\n')
    );

    // Without resolveImageSource: no Image components rendered, alt text drawn instead.
    const withoutResolver = await renderWithTheme(
      <SlidesSlidePreview slide={slide} interactive />
    );
    expect(
      withoutResolver.queryAllByTestId('slides-preview-image')
    ).toHaveLength(0);
    expect(withoutResolver.getByText('Chart diagram')).toBeTruthy();
    expect(withoutResolver.getByText('Blocked photo')).toBeTruthy();

    // With host resolver approving only one https source and rejecting/returning non-https for others.
    const resolver = jest.fn((src: string) => {
      if (src === 'asset://approved-chart') {
        return { uri: 'https://cdn.tuturuuu.com/checked/chart.png' };
      }
      if (src === 'http://cdn.example.com/insecure.png') {
        return { uri: 'http://cdn.example.com/insecure.png' };
      }
      return null;
    });

    const withResolver = await renderWithTheme(
      <SlidesSlidePreview
        slide={slide}
        interactive
        resolveImageSource={resolver}
      />
    );

    const images = withResolver.getAllByTestId('slides-preview-image');
    expect(images).toHaveLength(1);
    expect(images[0]!.props.source).toEqual({
      uri: 'https://cdn.tuturuuu.com/checked/chart.png',
    });
    expect(images[0]!.props.accessibilityLabel).toBe('Chart diagram');
    expect(withResolver.getByText('Blocked photo')).toBeTruthy();
    expect(withResolver.getByText('Http photo')).toBeTruthy();
  });

  it('parses _italic_, __bold__, ***bold italic***, and keeps snake_case_name literal', async () => {
    const slide = makeSlide(
      'Use _italic_, __bold__, ***Important***, and snake_case_name.'
    );

    const screen = await renderWithTheme(
      <SlidesSlidePreview slide={slide} interactive />
    );

    expect(screen.getByText('italic')).toBeTruthy();
    expect(screen.getByText('bold')).toBeTruthy();
    expect(screen.getByText('Important')).toBeTruthy();
    expect(screen.queryByText('*Important')).toBeNull();
    expect(screen.queryByText('_italic_')).toBeNull();
    expect(screen.queryByText('__bold__')).toBeNull();
    expect(screen.getByText(/snake_case_name/)).toBeTruthy();
  });
});
