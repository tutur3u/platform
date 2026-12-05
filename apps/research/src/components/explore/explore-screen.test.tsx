// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it.each([
    [
      'What is missing?',
      'Two more contracts lack a signature date',
      'Contract C-121 has a signature line but no date.',
      'Path: Contract C-121, 2022 onboarding batch, Contract C-124',
    ],
    [
      'Who appears in the most cases?',
      'Kestrel Co. looks similar to Harbor',
      'Harbor Logistics sent 310,000,000 VND to Kestrel Co. on 2 November 2023.',
      'Path: Kestrel Co., Harbor Logistics, District 1',
    ],
    [
      'How is Case 2291 connected to Bayline Ltd?',
      'Two more transfers of 1.24 billion ₫',
      'Case 2291 against Harbor Logistics was filed on 2 November 2023.',
      'Path: Case 2291, Harbor Logistics, Bayline Ltd',
    ],
  ])(
    'opens the related finding in place: %s → %s',
    async (question, title, evidence, path) => {
      const { ports } = renderScreen(<ExploreScreen params={PARAMS} />);
      const ask = vi.spyOn(ports.explore, 'ask');
      fireEvent.click(await screen.findByRole('button', { name: question }));
      fireEvent.click(
        await screen.findByRole('button', { name: `Open: ${title}` })
      );
      const opened = await screen.findByRole('region', { name: title });
      const steps = within(opened).getByRole('list', {
        name: `Evidence for ${title}`,
      });
      expect(within(steps).getByText(evidence)).toBeTruthy();
      expect(within(opened).getByRole('img', { name: path })).toBeTruthy();
      expect(ask).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('No answer yet')).toBeNull();
      fireEvent.click(within(opened).getByRole('button', { name: /Close/ }));
      expect(screen.queryByRole('region', { name: title })).toBeNull();
    }
  );

  it('keeps the last good answer when a refresh fails', async () => {
    const { ports } = renderScreen(<ExploreScreen params={PARAMS} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'What is missing?' })
    );
    await screen.findByText('Contract C-118 has no signature page.');
    vi.spyOn(ports.explore, 'ask').mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        "This answer couldn't be refreshed. It may be out of date."
      )
    ).toBeTruthy();
    expect(
      screen.getByText('Contract C-118 has no signature page.')
    ).toBeTruthy();
    expect(
      screen.queryByText('The answer could not be loaded. Try again.')
    ).toBeNull();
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
