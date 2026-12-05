// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PARAMS, renderScreen } from '../screen-harness';
import { ReviewScreen } from './review-screen';

afterEach(cleanup);

const key = (value: string, target: Element | Window = window) =>
  act(() => {
    fireEvent.keyDown(target, { key: value });
  });

describe('Review screen', () => {
  it('shows one fact with its highlighted source and why it is unsure', async () => {
    renderScreen(<ReviewScreen params={PARAMS} />);
    expect(
      await screen.findByText(
        'Harbor Logistics was registered on 14 March 2019.'
      )
    ).toBeTruthy();
    expect(screen.getByText('Fact 1 of 8')).toBeTruthy();
    expect(screen.getByText('Lumen is 64% sure')).toBeTruthy();
    expect(
      [...document.querySelectorAll('mark')].map((mark) => mark.textContent)
    ).toEqual(['Harbor Logistics JSC', '14/03/2019']);
    expect(
      screen.getByText(
        'Why unsure: the date could be read as day/month or month/day.'
      )
    ).toBeTruthy();
    expect(screen.getByText('0 of 8 · about 1 min left')).toBeTruthy();
    expect(screen.getByText('Sample data')).toBeTruthy();
    expect(
      screen
        .getAllByRole('link', { name: /Review together/ })[0]
        ?.getAttribute('href')
    ).toBe('/en/personal/lumen/sessions');
  });

  it('records a keyboard answer, advances, and Left goes back to it', async () => {
    const { ports } = renderScreen(<ReviewScreen params={PARAMS} />);
    await screen.findByText('Fact 1 of 8');
    key('3');
    expect(await screen.findByText('Fact 2 of 8')).toBeTruthy();
    expect(screen.getByText('1 of 8 · about 1 min left')).toBeTruthy();
    expect(
      (await ports.reviewQueue.load({ projectId: 'lumen', lane: 'facts' }))
        .answered
    ).toBe(1);
    key('ArrowLeft');
    expect(await screen.findByText('Earlier answer')).toBeTruthy();
    expect(
      screen.getByText('Harbor Logistics was registered on 14 March 2019.')
    ).toBeTruthy();
    expect(screen.getByText('You answered: Correct')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Your answer' })).toBeNull();
  });

  it('keeps an earlier answer when going back and forward again', async () => {
    const { ports } = renderScreen(<ReviewScreen params={PARAMS} />);
    const submit = vi.spyOn(ports.reviewAnswers, 'submit');
    await screen.findByText('Fact 1 of 8');
    key('3');
    await screen.findByText('Fact 2 of 8');
    key('1');
    await screen.findByText('Fact 3 of 8');
    key('ArrowLeft');
    expect(await screen.findByText('You answered: Wrong')).toBeTruthy();
    for (const value of ['1', '2', '3', 'e']) key(value);
    expect(
      screen.queryByPlaceholderText('Write the fact as it should read')
    ).toBeNull();
    key('ArrowLeft');
    expect(await screen.findByText('You answered: Correct')).toBeTruthy();
    key('ArrowRight');
    expect(await screen.findByText('You answered: Wrong')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByText('Fact 3 of 8')).toBeTruthy();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls.map(([call]) => call.decision.status)).toEqual([
      'correct',
      'wrong',
    ]);
  });

  it('replaces an earlier answer only on an explicit change', async () => {
    const { ports } = renderScreen(<ReviewScreen params={PARAMS} />);
    const submit = vi.spyOn(ports.reviewAnswers, 'submit');
    await screen.findByText('Fact 1 of 8');
    key('3');
    await screen.findByText('Fact 2 of 8');
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(await screen.findByText('You answered: Correct')).toBeTruthy();
    expect(submit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Change answer' }));
    key('1');
    expect(await screen.findByText('Fact 2 of 8')).toBeTruthy();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]?.[0]).toMatchObject({
      target: { id: 'fact-harbor-registered' },
      decision: { status: 'wrong' },
    });
    expect(screen.getByText('1 of 8 · about 1 min left')).toBeTruthy();
  });

  it('does not answer while typing a correction', async () => {
    const { ports } = renderScreen(<ReviewScreen params={PARAMS} />);
    await screen.findByText('Fact 1 of 8');
    key('e');
    const field = await screen.findByPlaceholderText(
      'Write the fact as it should read'
    );
    for (const value of ['1', '2', '3']) key(value, field);
    expect(
      (await ports.reviewQueue.load({ projectId: 'lumen', lane: 'facts' }))
        .answered
    ).toBe(0);
    expect(screen.getByText('Fact 1 of 8')).toBeTruthy();
  });

  it('switches to ideas on the same card', async () => {
    renderScreen(<ReviewScreen params={PARAMS} />);
    await screen.findByText('Fact 1 of 8');
    fireEvent.mouseDown(screen.getByRole('radio', { name: 'Ideas · 3' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Ideas · 3' }));
    await waitFor(() => expect(screen.getByText('Idea 1 of 3')).toBeTruthy());
    expect(
      screen.getByText(
        'Harbor Logistics and Bayline Ltd share a director, T. Nguyen.'
      )
    ).toBeTruthy();
  });

  it('says when everything is checked', async () => {
    const { ports } = renderScreen(<ReviewScreen params={PARAMS} />);
    await screen.findByText('Fact 1 of 8');
    const queue = await ports.reviewQueue.load({
      projectId: 'lumen',
      lane: 'facts',
    });
    for (const item of queue.items.slice(1))
      await ports.reviewAnswers.submit({
        projectId: 'lumen',
        target: item.target,
        decision: { status: 'unsure' },
      });
    key('1');
    expect(await screen.findByText('All checked')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(await screen.findByText('You answered: Wrong')).toBeTruthy();
    expect(
      screen.getByText('Harbor Logistics was registered on 14 March 2019.')
    ).toBeTruthy();
  });

  it('renders every visible string in Vietnamese', async () => {
    renderScreen(<ReviewScreen params={PARAMS} />, { locale: 'vi' });
    expect(await screen.findByText('Dữ kiện 1/8')).toBeTruthy();
    expect(screen.getByText('Lumen chắc 64%')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Đúng/ })).toBeTruthy();
  });
});
