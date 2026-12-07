import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ProjectPicker } from './project-picker';

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

const labels = {
  placeholder: 'Choose a project',
  search: 'Search projects',
  empty: 'No projects',
  clear: 'No project',
};

const projects = [
  { id: 'p1', name: 'EduFest' },
  { id: 'p2', name: 'Launch' },
];

describe('ProjectPicker', () => {
  it('selects a project by id', () => {
    const onChange = vi.fn();
    render(
      <ProjectPicker
        labels={labels}
        onChange={onChange}
        state={{ status: 'ready', projects }}
        value={null}
      />
    );

    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByText('Launch'));
    expect(onChange).toHaveBeenCalledWith('p2');
  });

  it('clears back to no project', () => {
    const onChange = vi.fn();
    render(
      <ProjectPicker
        labels={labels}
        onChange={onChange}
        state={{ status: 'ready', projects }}
        value="p1"
      />
    );

    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByText('No project'));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
