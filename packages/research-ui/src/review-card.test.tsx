import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ReviewCard,
  type ReviewCardItem,
  type ReviewCardLabels,
} from './review-card';

const text =
  'Company: Harbor Logistics JSC · Registered: 14/03/2019 · Director: Nguyen T.';
const quote = (value: string) => {
  const start = text.indexOf(value);
  return { start, end: start + value.length };
};

const item = (href: string | null = null): ReviewCardItem => ({
  id: 'fact-16',
  claim: 'Harbor Logistics was registered on 14 March 2019.',
  confidence: 0.64,
  source: {
    fileName: 'onboarding_form_0233.pdf',
    page: 1,
    text,
    spans: [quote('Harbor Logistics JSC'), quote('14/03/2019')],
    href,
  },
});

const labels: ReviewCardLabels = {
  position: 'Fact 16 of 312',
  confidence: 'Lumen is 64% sure',
  whyUnsure: 'Why unsure: the date could be read as day/month or month/day.',
  source: {
    location: 'onboarding_form_0233.pdf · page 1',
    openFile: 'Open file',
    excerpt: 'Source text',
  },
  answers: {
    wrong: 'Wrong',
    unsure: 'Not sure',
    fix: 'Fix it',
    correct: 'Correct',
  },
  answerGroup: 'Your answer',
  fix: {
    label: 'Corrected fact',
    placeholder: 'Write the fact as it should read',
    save: 'Save fix',
    cancel: 'Cancel',
  },
};

const key = (value: string, target: Element | Window = window) =>
  act(() => {
    fireEvent.keyDown(target, { key: value });
  });

describe('ReviewCard', () => {
  it('shows the claim, the exact highlighted words, and why it is unsure', () => {
    render(<ReviewCard item={item()} labels={labels} onDecide={() => {}} />);
    expect(screen.getByText(item().claim)).toBeTruthy();
    const marks = [...document.querySelectorAll('mark')].map(
      (mark) => mark.textContent
    );
    expect(marks).toEqual(['Harbor Logistics JSC', '14/03/2019']);
    expect(
      document.querySelector('[data-slot="source-text"]')?.textContent
    ).toBe(text);
    expect(screen.getByText(labels.whyUnsure as string)).toBeTruthy();
    expect(screen.getByText('Lumen is 64% sure')).toBeTruthy();
  });

  it('labels every answer with its shortcut', () => {
    render(<ReviewCard item={item()} labels={labels} onDecide={() => {}} />);
    const shortcuts = Object.fromEntries(
      screen
        .getAllByRole('button')
        .map((button) => [
          button.dataset.answer,
          button.getAttribute('aria-keyshortcuts'),
        ])
    );
    expect(shortcuts).toEqual({
      wrong: '1',
      unsure: '2',
      fix: 'E',
      correct: '3',
    });
  });

  it('records answers from buttons and keys', () => {
    const onDecide = vi.fn();
    render(<ReviewCard item={item()} labels={labels} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole('button', { name: /Correct/ }));
    key('1');
    key('2');
    key('3');
    expect(onDecide.mock.calls.map(([decision]) => decision)).toEqual([
      { status: 'correct' },
      { status: 'wrong' },
      { status: 'unsure' },
      { status: 'correct' },
    ]);
  });

  it('opens Fix it on E, and keys typed in the field never answer', () => {
    const onDecide = vi.fn();
    render(<ReviewCard item={item()} labels={labels} onDecide={onDecide} />);
    key('E');
    const field = screen.getByPlaceholderText(labels.fix.placeholder);
    expect(document.activeElement).toBe(field);
    for (const value of ['1', '2', '3', 'e']) key(value, field);
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.change(field, {
      target: { value: 'Harbor Logistics was registered on 3 April 2019.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save fix' }));
    expect(onDecide).toHaveBeenCalledWith({
      status: 'corrected',
      correctedValue: 'Harbor Logistics was registered on 3 April 2019.',
    });
  });

  it('cancels Fix it with Escape and keeps answering by key after', () => {
    const onDecide = vi.fn();
    render(<ReviewCard item={item()} labels={labels} onDecide={onDecide} />);
    key('e');
    fireEvent.keyDown(screen.getByPlaceholderText(labels.fix.placeholder), {
      key: 'Escape',
    });
    expect(screen.queryByPlaceholderText(labels.fix.placeholder)).toBeNull();
    key('3');
    expect(onDecide).toHaveBeenCalledWith({ status: 'correct' });
  });

  it('ignores shortcuts while pending or when another surface owns the keys', () => {
    const onDecide = vi.fn();
    const { rerender } = render(
      <ReviewCard item={item()} labels={labels} pending onDecide={onDecide} />
    );
    key('3');
    rerender(
      <ReviewCard
        item={item()}
        labels={labels}
        shortcuts={false}
        onDecide={onDecide}
      />
    );
    key('3');
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('never answers from keys typed in another field on the page', () => {
    const onDecide = vi.fn();
    render(
      <>
        <input placeholder="Search" />
        <div role="textbox" aria-label="Message" tabIndex={0} />
        <ReviewCard item={item()} labels={labels} onDecide={onDecide} />
      </>
    );
    const search = screen.getByPlaceholderText('Search');
    const composer = screen.getByRole('textbox', { name: 'Message' });
    for (const target of [search, composer])
      for (const value of ['1', '2', '3', 'e', 'E']) key(value, target);
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText(labels.fix.placeholder)).toBeNull();
    key('3');
    expect(onDecide).toHaveBeenCalledWith({ status: 'correct' });
  });

  it('goes back on the Left arrow', () => {
    const onBack = vi.fn();
    render(
      <ReviewCard
        item={item()}
        labels={labels}
        onDecide={() => {}}
        onBack={onBack}
      />
    );
    key('ArrowLeft');
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('shows an earlier answer read-only until it is changed', () => {
    const onDecide = vi.fn();
    const onForward = vi.fn();
    const onBack = vi.fn();
    render(
      <ReviewCard
        item={item()}
        labels={{
          ...labels,
          prior: {
            answer: 'You answered: Wrong',
            change: 'Change answer',
            forward: 'Next',
          },
        }}
        prior
        onDecide={onDecide}
        onBack={onBack}
        onForward={onForward}
      />
    );
    expect(screen.getByText('You answered: Wrong')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Your answer' })).toBeNull();
    for (const value of ['1', '2', '3', 'e', 'E']) key(value);
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText(labels.fix.placeholder)).toBeNull();
    key('ArrowRight');
    expect(onForward).toHaveBeenCalledOnce();
    key('ArrowLeft');
    expect(onBack).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Change answer' }));
    key('ArrowRight');
    expect(onForward).toHaveBeenCalledOnce();
    key('3');
    expect(onDecide).toHaveBeenCalledWith({ status: 'correct' });
  });

  it('links the source file only for http and https targets', () => {
    const { rerender } = render(
      <ReviewCard
        item={item('javascript:alert(1)')}
        labels={labels}
        onDecide={() => {}}
      />
    );
    expect(screen.queryByRole('link')).toBeNull();
    rerender(
      <ReviewCard
        item={item('https://files.example/onboarding_form_0233.pdf')}
        labels={labels}
        onDecide={() => {}}
      />
    );
    const link = screen.getByRole('link', { name: /Open file/ });
    expect(link.getAttribute('href')).toBe(
      'https://files.example/onboarding_form_0233.pdf'
    );
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('renders markup in ingested text as text', () => {
    const page =
      'Note: <img src=x onerror=alert(1)><script>alert(1)</script> done';
    render(
      <ReviewCard
        item={{
          ...item(),
          claim: '<b>bold</b> claim',
          source: {
            ...item().source,
            text: page,
            spans: [{ start: 6, end: 35 }],
          },
        }}
        labels={labels}
        onDecide={() => {}}
      />
    );
    expect(document.querySelector('script, img, b')).toBeNull();
    expect(screen.getByText('<b>bold</b> claim')).toBeTruthy();
    expect(document.querySelector('mark')?.textContent).toBe(page.slice(6, 35));
  });

  it('renders extracted text with tags and a trailing unclosed "<" literally', () => {
    const sample = '<b>x</b><';
    const excerpt = `Excerpt: ${sample}`;
    const start = excerpt.indexOf(sample);
    render(
      <ReviewCard
        item={{
          ...item(),
          claim: `Claim ${sample}`,
          source: {
            ...item().source,
            text: excerpt,
            spans: [{ start, end: start + sample.length }],
          },
        }}
        labels={{ ...labels, whyUnsure: `Reason ${sample}` }}
        onDecide={() => {}}
      />
    );
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText(`Claim ${sample}`)).toBeTruthy();
    expect(screen.getByText(`Reason ${sample}`)).toBeTruthy();
    expect(
      document.querySelector('[data-slot="source-text"]')?.textContent
    ).toBe(excerpt);
    expect(document.querySelector('mark')?.textContent).toBe(sample);
  });

  it('highlights a whole astral character when a span cuts it', () => {
    const page = 'Ký hiệu 𡨸 trên trang';
    const cut = page.indexOf('𡨸') + 1;
    render(
      <ReviewCard
        item={{
          ...item(),
          source: {
            ...item().source,
            text: page,
            spans: [{ start: cut, end: cut + 1 }],
          },
        }}
        labels={labels}
        onDecide={() => {}}
      />
    );
    const mark = document.querySelector('mark');
    expect(mark?.textContent).toBe('𡨸');
    expect(mark?.getAttribute('data-start')).toBe(String(cut - 1));
    expect(
      document.querySelector('[data-slot="source-text"]')?.textContent
    ).toBe(page);
  });
});
