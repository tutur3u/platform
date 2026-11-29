// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../../apps/meet/messages/en.json';
import { UpskiiLessonViewer } from './upskii-lesson-viewer';

const sections = [
  { title: 'Getting started', markdown: 'Compare two ways.' },
  { title: 'Try it together', markdown: 'Write an input to reject.' },
  { title: '', markdown: 'Check the edge cases.' },
];

function renderViewer(section: number, navigate?: (section: number) => void) {
  const tree = (current: number) => (
    <NextIntlClientProvider
      locale="en"
      messages={messages}
      onError={(error) => {
        throw error;
      }}
    >
      <UpskiiLessonViewer
        sections={sections}
        section={current}
        navigate={navigate}
      />
    </NextIntlClientProvider>
  );
  const view = render(tree(section));
  return { ...view, moveRoom: (next: number) => view.rerender(tree(next)) };
}

const heading = () => screen.getByRole('heading', { level: 3 }).textContent;
const position = () => screen.getByRole('status').textContent;

afterEach(cleanup);

it('lets the presenter page the room with buttons, contents and arrow keys', () => {
  const navigate = vi.fn();
  renderViewer(1, navigate);
  expect(heading()).toBe('Try it together');
  expect(position()).toBe('Section 2 of 3');

  fireEvent.click(screen.getByRole('button', { name: 'Next section' }));
  expect(navigate).toHaveBeenLastCalledWith(2);
  fireEvent.click(screen.getByRole('button', { name: /Getting started/ }));
  expect(navigate).toHaveBeenLastCalledWith(0);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Previous section' }), {
    key: 'ArrowLeft',
  });
  expect(navigate).toHaveBeenLastCalledWith(0);
  expect(screen.queryByRole('button', { name: 'Follow presenter' })).toBeNull();
});

it('follows the presenter until an attendee breaks away, then snaps back', () => {
  const view = renderViewer(0);
  expect(position()).toBe('Section 1 of 3 · Following the presenter');

  view.moveRoom(1);
  expect(heading()).toBe('Try it together');

  fireEvent.keyDown(screen.getByRole('button', { name: 'Next section' }), {
    key: 'ArrowRight',
  });
  expect(heading()).toBe('Section 3');
  expect(screen.getByText('Presenter is on section 2')).toBeTruthy();
  expect(screen.getByLabelText('Presenter is here')).toBeTruthy();

  view.moveRoom(0);
  expect(heading()).toBe('Section 3');
  expect(screen.getByText('Presenter is on section 1')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Follow presenter' }));
  expect(heading()).toBe('Getting started');
  expect(screen.queryByRole('button', { name: 'Follow presenter' })).toBeNull();
});

it('keeps arrow keys for text fields', () => {
  const navigate = vi.fn();
  const view = renderViewer(0, navigate);
  const input = document.createElement('input');
  view.container.querySelector('article')?.appendChild(input);
  fireEvent.keyDown(input, { key: 'ArrowRight' });
  expect(navigate).not.toHaveBeenCalled();
});
