// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorldEditor } from './world-editor';
import { WorldGenerationPanel } from './world-generation-panel';

const { generateWorkspaceWorldDraft } = vi.hoisted(() => ({
  generateWorkspaceWorldDraft: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/worlds', () => ({
  generateWorkspaceWorldDraft,
}));
vi.mock('./draft-actions', () => ({ saveWorldDraft: vi.fn() }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key,
}));

const generated = {
  ...edufestHall,
  id: '6f1c2c5e-4c55-4b8f-9b8f-2f0a3f1d9e10',
  objects: edufestHall.objects.filter(({ id }) =>
    ['b01', 'b02', 'stage'].includes(id)
  ),
};

function renderPanel(onReview = vi.fn()) {
  render(
    <WorldGenerationPanel
      wsId="workspace"
      reviewing={false}
      onReview={onReview}
      onDiscard={vi.fn()}
    />
  );
  return onReview;
}

function submitPrompt(text = 'Two rows of booths') {
  fireEvent.change(screen.getByRole('textbox', { name: 'prompt' }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole('button', { name: 'generate' }));
}

beforeEach(() => {
  generateWorkspaceWorldDraft.mockReset();
});

describe('World generation panel', () => {
  it('previews a generated draft without saving or publishing it', async () => {
    generateWorkspaceWorldDraft.mockResolvedValue({
      status: 'ok',
      draft: generated,
    });
    const onReview = renderPanel();
    submitPrompt();

    const preview = await screen.findByRole('article', {
      name: 'preview_title',
    });
    expect(preview).toHaveTextContent('preview_summary 2 1 0 1 42 32.65');
    expect(generateWorkspaceWorldDraft).toHaveBeenCalledWith('workspace', {
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      worldId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      instruction: 'Two rows of booths',
    });

    fireEvent.click(screen.getByRole('button', { name: 'review' }));
    expect(onReview).toHaveBeenCalledWith(generated);
  });

  it.each([
    ['credits-unavailable', 'failed_credits'],
    ['invalid-output', 'failed_invalid_output'],
    ['rate-limited', 'failed_rate_limited'],
  ])('explains a %s result', async (status, message) => {
    generateWorkspaceWorldDraft.mockResolvedValue({ status });
    renderPanel();
    submitPrompt();

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('reports a transport failure as unavailable', async () => {
    generateWorkspaceWorldDraft.mockRejectedValue(new Error('offline'));
    renderPanel();
    submitPrompt();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'failed_unavailable'
    );
  });

  it('requires a prompt before sending anything', () => {
    renderPanel();
    submitPrompt('   ');
    expect(screen.getByRole('alert')).toHaveTextContent('prompt_required');
    expect(generateWorkspaceWorldDraft).not.toHaveBeenCalled();
  });

  it('rejects unsupported attachments and sends a PNG as base64', async () => {
    generateWorkspaceWorldDraft.mockResolvedValue({
      status: 'ok',
      draft: generated,
    });
    renderPanel();
    const picker = () => screen.getByLabelText('attachment');

    fireEvent.change(picker(), {
      target: {
        files: [new File(['%PDF'], 'plan.pdf', { type: 'application/pdf' })],
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'attachment_type'
    );

    const png = new File([new Uint8Array([137, 80, 78, 71])], 'plan.png', {
      type: 'image/png',
    });
    fireEvent.change(picker(), { target: { files: [png] } });
    expect(await screen.findByText('plan.png')).toBeInTheDocument();
    submitPrompt();

    await waitFor(() =>
      expect(generateWorkspaceWorldDraft).toHaveBeenCalledWith(
        'workspace',
        expect.objectContaining({
          attachment: { mediaType: 'image/png', data: 'iVBORw==' },
        })
      )
    );
  });
});

it('reviews a generated draft on the Studio floor plan and returns to the saved draft', async () => {
  generateWorkspaceWorldDraft.mockResolvedValue({
    status: 'ok',
    draft: generated,
  });
  render(
    <WorldEditor
      wsId="workspace"
      initial={{ revision: 1, world: edufestHall }}
    />
  );
  submitPrompt();
  fireEvent.click(await screen.findByRole('button', { name: 'review' }));

  expect(screen.getByText('review_unsaved')).toBeInTheDocument();
  expect(
    screen.getByRole('group', { name: 'plan_preview_label' })
  ).toBeInTheDocument();
  expect(screen.getAllByRole('img', { name: /^plan_object/ })).toHaveLength(3);

  fireEvent.click(screen.getByRole('button', { name: 'review_exit' }));
  expect(screen.getByRole('group', { name: 'plan_label' })).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /^plan_object/ })).toHaveLength(
    edufestHall.objects.length
  );
});
