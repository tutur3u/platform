// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { describe, expect, it, vi } from 'vitest';
import { WorldEditor } from './world-editor';

const { saveWorldDraft } = vi.hoisted(() => ({ saveWorldDraft: vi.fn() }));
vi.mock('./draft-actions', () => ({ saveWorldDraft }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key,
}));

it('retains a stale edit until the user loads the saved draft and then submits its revision', async () => {
  const workspace = 'workspace';
  const [booth, ...objects] = edufestHall.objects;
  const latest = {
    revision: 2,
    world: { ...edufestHall, objects: [{ ...booth!, x: 8 }, ...objects] },
  };
  saveWorldDraft
    .mockResolvedValueOnce({ status: 'stale', draft: latest })
    .mockResolvedValueOnce({
      status: 'ok',
      draft: {
        revision: 3,
        world: { ...latest.world, objects: [{ ...booth!, x: 9 }, ...objects] },
      },
    });

  render(
    <WorldEditor
      wsId={workspace}
      initial={{ revision: 1, world: edufestHall }}
    />
  );
  const xField = () => screen.getByRole('spinbutton', { name: 'x' });
  const save = () => screen.getByRole('button', { name: 'save' });
  fireEvent.change(xField(), { target: { value: '10' } });
  fireEvent.click(save());

  expect(await screen.findByRole('alert')).toHaveTextContent('stale');
  expect(xField()).toHaveValue(10);
  expect(save()).toBeDisabled();
  expect(saveWorldDraft).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'load_latest' }));
  expect(xField()).toHaveValue(8);
  fireEvent.change(xField(), { target: { value: '9' } });
  fireEvent.click(save());

  await waitFor(() => expect(screen.getByText('saved')).toBeInTheDocument());
  expect(saveWorldDraft).toHaveBeenLastCalledWith(workspace, {
    revision: 2,
    geometry: [{ ...booth, x: 9 }, ...objects],
  });
});

describe('World Studio layout', () => {
  const renderEditor = () =>
    render(
      <WorldEditor
        wsId="workspace"
        initial={{ revision: 1, world: edufestHall }}
      />
    );

  it('selects a booth from the floor plan and the booth search', () => {
    renderEditor();
    const booth = screen.getByRole('button', { name: 'plan_object b05' });
    fireEvent.click(booth);

    expect(booth).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: 'object' })).toHaveValue('b05');
    expect(screen.getByRole('spinbutton', { name: 'x' })).toHaveValue(16.9);

    const search = screen.getByRole('searchbox', { name: 'plan_search' });
    fireEvent.change(search, { target: { value: '23' } });
    expect(screen.getByText('plan_matches 1')).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(screen.getByRole('combobox', { name: 'object' })).toHaveValue('b23');
    expect(screen.getByRole('spinbutton', { name: 'x' })).toHaveValue(10.5);
  });

  it('marks the stage and entrance spawn on the plan', () => {
    renderEditor();
    expect(
      screen.getByRole('button', { name: 'plan_object stage' })
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'plan_spawn' })).toBeInTheDocument();
  });

  it('gives every geometry, search and prompt field a localized placeholder', () => {
    renderEditor();
    for (const field of ['x', 'z', 'width', 'depth', 'elevation']) {
      expect(screen.getByRole('spinbutton', { name: field })).toHaveAttribute(
        'placeholder',
        `placeholder_${field}`
      );
    }
    expect(
      screen.getByRole('searchbox', { name: 'plan_search' })
    ).toHaveAttribute('placeholder', 'plan_search_placeholder');
    expect(screen.getByRole('textbox', { name: 'prompt' })).toHaveAttribute(
      'placeholder',
      'prompt_placeholder'
    );
  });

  it('states that published worlds stay off the platform apex', () => {
    renderEditor();
    expect(
      screen.getByRole('complementary', { name: 'label' })
    ).toHaveTextContent('notice <host_label>.worlds.tuturuuu.com');
  });
});
