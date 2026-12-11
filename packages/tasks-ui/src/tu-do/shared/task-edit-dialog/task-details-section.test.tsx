/**
 * @vitest-environment jsdom
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskDetailsSection } from './task-details-section';

const mocks = vi.hoisted(() => ({ detailsExpanded: true, selfManaged: true }));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('../use-task-display-preferences', () => ({
  useTaskDetailsDefaultExpanded: () => mocks.detailsExpanded,
}));

vi.mock('./hooks/use-task-overrides', () => ({
  useTaskOverrides: () => ({
    override: { self_managed: mocks.selfManaged },
  }),
}));

function renderSection(
  overrides: Partial<Parameters<typeof TaskDetailsSection>[0]> = {}
) {
  return render(
    <TaskDetailsSection
      activity={<div data-testid="activity-panel" />}
      assigneeCount={0}
      labelCount={0}
      personal={<div data-testid="personal-panel" />}
      properties={<div data-testid="properties-panel" />}
      relationshipCount={0}
      relationships={<div data-testid="relationships-panel" />}
      {...overrides}
    />
  );
}

describe('TaskDetailsSection', () => {
  beforeEach(() => {
    mocks.detailsExpanded = true;
    mocks.selfManaged = true;
  });

  it('starts collapsed when the person prefers collapsed details', () => {
    mocks.detailsExpanded = false;
    renderSection();

    expect(screen.queryByTestId('properties-panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByTestId('properties-panel')).toBeInTheDocument();
  });

  it('opens expanded and collapses everything behind a single disclosure', () => {
    renderSection();

    expect(screen.getByTestId('properties-panel')).toBeInTheDocument();
    const toggles = screen.getAllByRole('button', { expanded: true });
    expect(toggles).toHaveLength(1);
    expect(toggles[0]).toHaveTextContent('ws-task-boards.dialog.details');

    fireEvent.click(toggles[0]!);

    expect(screen.queryByTestId('properties-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('personal-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('relationships-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('activity-panel')).not.toBeInTheDocument();
  });

  it('summarizes the task while collapsed', () => {
    renderSection({
      assigneeCount: 2,
      estimationPoints: 5,
      labelCount: 3,
      priority: 'high',
      relationshipCount: 4,
    });
    fireEvent.click(screen.getByRole('button', { expanded: true }));

    const header = screen.getByRole('button', { expanded: false });
    expect(header).toHaveTextContent('tasks.priority_high');
    expect(header).toHaveTextContent('5');
    expect(header).toHaveTextContent('3');
    expect(header).toHaveTextContent('2');
    expect(header).toHaveTextContent('4');
    // The personal override is surfaced without opening anything.
    expect(header).toHaveTextContent('ws-tasks.self_managed');
  });

  it('tells the user when there is nothing to summarize', () => {
    mocks.selfManaged = false;
    renderSection();
    fireEvent.click(screen.getByRole('button', { expanded: true }));

    expect(
      screen.getByText('ws-task-boards.dialog.details_empty')
    ).toBeInTheDocument();
  });

  it('opens on the properties tab and switches between groups', () => {
    renderSection();

    expect(screen.getByTestId('properties-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('relationships-panel')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('tab', { name: /ws-task-boards.dialog.relationships/ })
    );

    expect(screen.getByTestId('relationships-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('properties-panel')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('tab', { name: /ws-tasks.personal_overrides/ })
    );

    expect(screen.getByTestId('personal-panel')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('tab', { name: /tasks-history.activity/ })
    );

    expect(screen.getByTestId('activity-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('personal-panel')).not.toBeInTheDocument();
  });

  it('opens straight to relationships when one is being seeded', () => {
    renderSection({ defaultTab: 'relationships' });

    expect(screen.getByTestId('relationships-panel')).toBeInTheDocument();
  });

  it('drops tabs the dialog does not offer', () => {
    renderSection({
      activity: undefined,
      personal: undefined,
      relationships: undefined,
    });

    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByTestId('properties-panel')).toBeInTheDocument();
  });
});
