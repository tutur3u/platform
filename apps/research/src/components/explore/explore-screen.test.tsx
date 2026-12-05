// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PARAMS, renderScreen } from '../screen-harness';
import { ExploreScreen } from './explore-screen';

afterEach(cleanup);

describe('Explore screen', () => {
  it('answers a suggested question with evidence per step and a path map', async () => {
    renderScreen(<ExploreScreen params={PARAMS} />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'How is Case 2291 connected to Bayline Ltd?',
      })
    );
    expect(
      await screen.findByText('Through Harbor Logistics, in two steps.')
    ).toBeTruthy();
    const evidence = screen.getByRole('list', {
      name: 'Evidence for each step',
    });
    expect(
      within(evidence)
        .getAllByRole('listitem')
        .map((item) => item.dataset.status)
    ).toEqual(['checked', 'likely']);
    expect(
      screen.getByRole('img', {
        name: 'Path: Case 2291, Harbor Logistics, Bayline Ltd',
      })
    ).toBeTruthy();
    expect(screen.getByText('Also worth a look')).toBeTruthy();
  });

  it('confirms the unchecked link through the review answer sink', async () => {
    const { ports } = renderScreen(<ExploreScreen params={PARAMS} />);
    fireEvent.change(
      await screen.findByPlaceholderText(
        'Ask a question, or search for a name'
      ),
      { target: { value: 'How is Case 2291 connected to Bayline Ltd?' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm link' })
    );
    expect(
      await screen.findByRole('button', { name: 'Confirmed' })
    ).toBeTruthy();
    const ideas = await ports.reviewQueue.load({
      projectId: 'lumen',
      lane: 'ideas',
    });
    expect(ideas.items.map((item) => item.target.id)).not.toContain(
      'edge-shared-director'
    );
  });

  it('switches related findings to a table', async () => {
    renderScreen(<ExploreScreen params={PARAMS} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'What is missing?' })
    );
    await screen.findByText('Contract C-118 has no signature page.');
    fireEvent.mouseDown(screen.getByRole('radio', { name: 'Table' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Table' }));
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
    expect(screen.getByRole('columnheader', { name: 'Finding' })).toBeTruthy();
  });

  it('says when there is no answer', async () => {
    renderScreen(<ExploreScreen params={PARAMS} />);
    fireEvent.change(
      await screen.findByPlaceholderText(
        'Ask a question, or search for a name'
      ),
      { target: { value: 'the weather tomorrow' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('No answer yet')).toBeTruthy();
  });
});
