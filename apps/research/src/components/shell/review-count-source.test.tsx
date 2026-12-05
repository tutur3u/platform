// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { emptySnapshot } from '../../lib/adapter';
import { buildHomeViewModel } from '../../lib/view-model';
import { HomeView } from '../home/home-view';
import { ReviewScreen } from '../review/review-screen';
import { PARAMS, renderScreen } from '../screen-harness';
import { ProjectShell } from './project-shell';

afterEach(cleanup);

// The server snapshot says nothing is waiting; the review queue has 8 facts
// and 3 ideas. Every surface must show the queue's count.
const project = {
  id: PARAMS.projectId,
  name: 'Sample project',
  description: null,
};
const home = buildHomeViewModel(emptySnapshot(project));

describe('one waiting count across Research', () => {
  it('shows the review queue count in the navigation and on Review', async () => {
    renderScreen(
      <ProjectShell params={PARAMS} projectName={project.name}>
        <ReviewScreen params={PARAMS} />
      </ProjectShell>
    );
    expect(
      await screen.findByRole('link', { name: 'Review, 11 waiting' })
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Facts · 8' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Ideas · 3' })).toBeTruthy();
    act(() => {
      fireEvent.keyDown(window, { key: '3' });
    });
    expect(
      await screen.findByRole('link', { name: 'Review, 10 waiting' })
    ).toBeTruthy();
  });

  it('shows the same count on Home', async () => {
    expect(home.journey.check.waiting).toBe(0);
    renderScreen(<HomeView home={home} params={PARAMS} />);
    expect(await screen.findByText('11 waiting for you')).toBeTruthy();
  });
});
