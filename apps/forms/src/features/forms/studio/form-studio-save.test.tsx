import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useFormStudioSave } from './form-studio-save';

vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: vi.fn() } }));
const helpers = vi.hoisted(() => ({ failNextSanitize: false }));

vi.mock('./studio-utils', () => ({
  ensureIdentifiers: (payload: unknown) => payload,
  sanitizeFormStudioPayloadForSave: (payload: unknown) => {
    if (helpers.failNextSanitize) {
      helpers.failNextSanitize = false;
      throw new Error('sanitize failed');
    }
    return payload;
  },
}));

function setup(mode: 'create' | 'edit', impl?: () => Promise<{ id: string }>) {
  const payload = { title: 'Survey', sections: [] };
  const mutateAsync = vi.fn(impl ?? (async () => ({ id: 'form-1' })));
  const replace = vi.fn();
  const form = {
    handleSubmit: (onValid: (value: unknown) => unknown) => () =>
      onValid(payload),
    reset: vi.fn(),
    subscribe: vi.fn(() => () => {}),
    formState: { isDirty: false },
  };
  const noop = vi.fn();

  const { result } = renderHook(() =>
    useFormStudioSave({
      t: ((key: string) => key) as never,
      form: form as never,
      mode,
      pathname: '/ws/forms/new',
      router: { replace } as never,
      saveMutation: { mutateAsync, isPending: false } as never,
      workspaceSlug: 'ws',
      values: payload as never,
      isDirty: true,
      sectionsArray: { fields: [] } as never,
      autosaveEnabled: false,
      autosaveStatus: 'idle',
      setAutosaveStatus: noop,
      autosaveScheduledAt: null,
      setAutosaveScheduledAt: noop,
      setSecondsUntilAutosave: noop,
      primarySaveButtonRef: { current: null },
      setShowFloatingSave: noop,
    })
  );

  return { result, mutateAsync, replace };
}

describe('useFormStudioSave', () => {
  it('does not POST again while the first create save is in flight', async () => {
    let resolve!: (value: { id: string }) => void;
    const pending = new Promise<{ id: string }>((r) => {
      resolve = r;
    });
    const { result, mutateAsync } = setup('create', () => pending);

    let first!: Promise<unknown>;
    await act(async () => {
      first = result.current.handleSave();
      await result.current.handleSave();
    });
    resolve({ id: 'form-1' });
    await act(async () => {
      await first;
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('still saves after a payload helper throws before the request', async () => {
    const { result, mutateAsync } = setup('create');
    helpers.failNextSanitize = true;

    await act(async () => {
      try {
        await result.current.handleSave();
      } catch {
        // the helper error surfaces to the caller; the next save must still post
      }
    });
    await act(async () => {
      await result.current.handleSave();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('allows a retry when the first create save fails', async () => {
    const { result, mutateAsync } = setup('create', async () => {
      throw new Error('boom');
    });

    await act(async () => {
      await result.current.handleSave();
    });
    await act(async () => {
      await result.current.handleSave();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(2);
  });

  it('does not POST again after the first create save returned an id', async () => {
    const { result, mutateAsync, replace } = setup('create');

    await act(async () => {
      await result.current.handleSave();
    });
    await act(async () => {
      await result.current.handleSave();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/ws/forms/form-1');
  });

  it('keeps saving an existing form on every save', async () => {
    const { result, mutateAsync } = setup('edit');

    await act(async () => {
      await result.current.handleSave();
    });
    await act(async () => {
      await result.current.handleSave();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(2);
  });
});
