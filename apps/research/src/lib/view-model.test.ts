import { describe, expect, it } from 'vitest';
import { emptySnapshot, stubResearchAdapter } from './adapter';
import {
  buildHomeViewModel,
  type ProjectSnapshot,
  reviewMinutes,
  withReviewWaiting,
} from './view-model';

const lumen = { id: 'lumen', name: 'Lumen', description: null };

/** The state shown in the Home design. */
const designSnapshot: ProjectSnapshot = {
  project: lumen,
  filesAdded: 41_700,
  readPercent: 64,
  readMinutesLeft: 22,
  factsWaiting: 312,
  ideasTotal: 14,
  ideas: [
    {
      id: 'a',
      title: 'Two firms share a director',
      detail: 'Found in 3 files',
      strength: 'strong',
    },
    {
      id: 'b',
      title: 'A transfer pattern repeats',
      detail: 'Same amount, two days apart',
      strength: 'possible',
    },
    {
      id: 'c',
      title: 'A signature page is missing',
      detail: 'Contract C-118',
      strength: 'gap',
    },
    { id: 'd', title: 'Extra', detail: 'Hidden on Home', strength: 'possible' },
  ],
  quality: { rightPer100: 83, weeklyChange: 4, weakestNote: null },
};

describe('withReviewWaiting', () => {
  it('takes the waiting count from the review queue', () => {
    const home = buildHomeViewModel({ ...designSnapshot, factsWaiting: 0 });
    expect(home.journey.check.waiting).toBe(0);
    const synced = withReviewWaiting(home, 11);
    expect(synced.nextStep).toEqual({ kind: 'review', count: 11, minutes: 1 });
    expect(synced.journey.check).toEqual({ state: 'you', waiting: 11 });
    expect(synced.journey.read).toEqual(home.journey.read);
    expect(synced.journey.add).toEqual(home.journey.add);
    expect(withReviewWaiting(synced, 0)).toEqual(home);
  });
});

describe('buildHomeViewModel', () => {
  it('matches the Home design: review is next, reading in progress', () => {
    const vm = buildHomeViewModel(designSnapshot);
    expect(vm.nextStep).toEqual({ kind: 'review', count: 312, minutes: 21 });
    expect(vm.journey.add).toEqual({ state: 'done', files: 41_700 });
    expect(vm.journey.read).toEqual({
      state: 'now',
      percent: 64,
      minutesLeft: 22,
    });
    expect(vm.journey.check).toEqual({ state: 'you', waiting: 312 });
    expect(vm.journey.explore).toEqual({ state: 'todo', ideas: 14 });
    expect(vm.ideas).toHaveLength(3);
    expect(vm.ideasTotal).toBe(14);
    expect(vm.quality?.rightPer100).toBe(83);
  });

  it('asks for data first on an empty project', () => {
    const vm = buildHomeViewModel(emptySnapshot(lumen));
    expect(vm.nextStep.kind).toBe('add-data');
    expect(vm.journey.add.state).toBe('you');
    expect(vm.journey.read.state).toBe('todo');
    expect(vm.journey.check.state).toBe('todo');
    expect(vm.quality).toBeNull();
  });

  it('waits while reading when nothing needs a check', () => {
    const vm = buildHomeViewModel({ ...designSnapshot, factsWaiting: 0 });
    expect(vm.nextStep).toEqual({ kind: 'wait', minutes: 22 });
  });

  it('points at Explore once everything is read and checked', () => {
    const vm = buildHomeViewModel({
      ...designSnapshot,
      factsWaiting: 0,
      readPercent: 100,
      readMinutesLeft: null,
    });
    expect(vm.nextStep).toEqual({ kind: 'explore', count: 14, minutes: 14 });
    expect(vm.journey.read.state).toBe('done');
    expect(vm.journey.check.state).toBe('done');
    expect(vm.journey.explore.state).toBe('you');
  });

  it('clamps out-of-range numbers', () => {
    const vm = buildHomeViewModel({
      ...designSnapshot,
      readPercent: 140,
      factsWaiting: -3,
      quality: { rightPer100: 120, weeklyChange: null, weakestNote: null },
    });
    expect(vm.journey.read.percent).toBe(100);
    expect(vm.journey.check.waiting).toBe(0);
    expect(vm.quality?.rightPer100).toBe(100);
  });

  it('estimates at least one minute of review', () => {
    expect(reviewMinutes(1)).toBe(1);
    expect(reviewMinutes(0)).toBe(1);
  });
});

describe('stubResearchAdapter', () => {
  it('lists Lumen and answers null for unknown projects', async () => {
    await expect(stubResearchAdapter.listProjects('ws')).resolves.toEqual([
      lumen,
    ]);
    await expect(
      stubResearchAdapter.getProjectSnapshot('ws', 'unknown')
    ).resolves.toBeNull();
    const snapshot = await stubResearchAdapter.getProjectSnapshot(
      'ws',
      'lumen'
    );
    expect(snapshot?.filesAdded).toBe(0);
  });
});
