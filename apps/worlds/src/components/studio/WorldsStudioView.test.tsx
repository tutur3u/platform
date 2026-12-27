import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { readAttachment } from './StudioAttachmentField.tsx';
import { StudioGeometryForm } from './StudioGeometryForm.tsx';
import { StudioHostingNotice } from './StudioHostingNotice.tsx';
import {
  checkAttachment,
  isLocked,
  savePreview,
  settleSave,
  type StudioDraft,
  type StudioGenerationState,
  type StudioSaveState,
  validateGeometry,
} from './studio-state.ts';
import {
  fill,
  resolveStudioCopy,
  studioCopy,
  type SurfaceLocale,
} from './surface-copy.ts';
import { WorldsStudioView } from './WorldsStudioView.tsx';

const locales: SurfaceLocale[] = ['en', 'vi'];
const draft: StudioDraft = { revision: 7, world: edufestHall };
const latest: StudioDraft = { revision: 8, world: edufestHall };
const [first] = edufestHall.objects;
if (!first) throw new Error('sample world has objects');

function placeholders(html: string) {
  const tags = html.match(/<(input|textarea)\b[^>]*>/g) ?? [];
  const entry = tags.filter(
    (tag) => !/type="(radio|checkbox|file|hidden)"/.test(tag)
  );
  expect(entry.length).toBeGreaterThan(0);
  return entry.map((tag) => {
    const value = /placeholder="([^"]+)"/.exec(tag)?.[1];
    expect(value, tag).toBeTruthy();
    return value;
  });
}

function studio(
  locale: SurfaceLocale,
  generation: StudioGenerationState = { status: 'idle' },
  extra: Partial<Parameters<typeof WorldsStudioView>[0]> = {}
) {
  return renderToStaticMarkup(
    <WorldsStudioView
      wsId="ws"
      initialDraft={draft}
      locale={locale}
      onSaveDraft={async () => ({ status: 'ok', draft })}
      generation={generation}
      credits={{ remaining: 40, cost: 5 }}
      onGenerate={() => {}}
      onApplyPreview={async () => ({ status: 'ok', draft })}
      onDiscardPreview={() => {}}
      {...extra}
    />
  );
}

function geometry(locale: SurfaceLocale, saveState: StudioSaveState) {
  return renderToStaticMarkup(
    <StudioGeometryForm
      copy={resolveStudioCopy(locale)}
      world={draft.world}
      revision={draft.revision}
      selectedId={first.id}
      saveState={saveState}
      onSelect={() => {}}
      onEdit={() => {}}
      onSave={() => {}}
      onLoadLatest={() => {}}
    />
  );
}

describe('WorldsStudioView', () => {
  it.each(locales)(
    'localizes every %s input and textarea placeholder',
    (locale) => {
      const copy = studioCopy[locale];
      const html = studio(locale);
      expect(placeholders(html)).toEqual([
        copy.xPlaceholder,
        copy.zPlaceholder,
        copy.widthPlaceholder,
        copy.depthPlaceholder,
        copy.elevationPlaceholder,
        copy.promptPlaceholder,
      ]);
      expect(html).toContain(fill(copy.revision, { revision: 7 }));
      expect(html).toContain('type="file"');
      expect(html).toContain('accept="image/png,text/plain');
    }
  );

  it('switches between English and Vietnamese', () => {
    expect(studio('en')).toContain('Save draft');
    expect(studio('vi')).toContain('Lưu bản nháp');
    expect(studio('vi')).not.toContain('Save draft');
  });

  it('locks editing for members without permission', () => {
    const html = studio('en', { status: 'idle' }, { canEdit: false });
    expect(html).toContain(studioCopy.en.saveForbidden);
    expect(html).toMatch(/<fieldset disabled=""/);
  });

  it('shows a preview card before a generated draft is applied', () => {
    const html = studio('en', { status: 'preview', draft: edufestHall });
    expect(html).toContain(studioCopy.en.applyPreview);
    expect(html).toContain(`${edufestHall.objects.length} objects`);
  });

  it('blocks generation when credits are short', () => {
    const html = studio(
      'vi',
      { status: 'idle' },
      { credits: { remaining: 1, cost: 5 } }
    );
    expect(html).toContain(studioCopy.vi.creditsShort);
  });
});

describe('revision conflict recovery', () => {
  it.each(locales)(
    'offers %s "Load latest draft" and locks the form',
    (locale) => {
      const html = geometry(locale, { kind: 'stale', latest });
      expect(html).toContain(studioCopy[locale].loadLatest);
      expect(html).toContain('r8');
      expect(html).toMatch(/<fieldset disabled=""/);
    }
  );

  it('settles save results into explicit states', () => {
    expect(settleSave(draft, { status: 'ok', draft: latest })).toEqual({
      draft: latest,
      state: { kind: 'saved' },
    });
    expect(settleSave(draft, { status: 'stale', draft: latest })).toEqual({
      draft,
      state: { kind: 'stale', latest },
    });
    expect(settleSave(draft, { status: 'forbidden' }).state).toEqual({
      kind: 'forbidden',
    });
    expect(isLocked({ kind: 'stale', latest })).toBe(true);
    expect(isLocked({ kind: 'saved' })).toBe(false);
  });
});

describe('geometry validation', () => {
  const input = {
    x: String(first.x),
    z: String(first.z),
    width: String(first.width),
    depth: String(first.depth),
    elevation: String(first.elevation),
    heading: String(first.heading),
  };

  it('accepts finite in-bounds geometry and rejects the rest', () => {
    expect(validateGeometry(input, first, edufestHall.bounds).status).toBe(
      'valid'
    );
    for (const bad of ['', 'Infinity', 'NaN', 'abc']) {
      expect(
        validateGeometry({ ...input, x: bad }, first, edufestHall.bounds).status
      ).toBe('invalid_numbers');
    }
    expect(
      validateGeometry({ ...input, width: '0' }, first, edufestHall.bounds)
        .status
    ).toBe('invalid_numbers');
    expect(
      validateGeometry({ ...input, heading: '45' }, first, edufestHall.bounds)
        .status
    ).toBe('invalid_numbers');
    expect(
      validateGeometry({ ...input, x: '-50' }, first, edufestHall.bounds).status
    ).toBe('outside_bounds');
  });
});

describe('attachments', () => {
  function png(width: number, height: number) {
    const bytes = new Uint8Array(33);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x89504e47);
    view.setUint32(4, 0x0d0a1a0a);
    view.setUint32(8, 13);
    view.setUint32(12, 0x49484452);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
  }

  it('accepts PNG and UTF-8 text within the per-kind API limits', () => {
    expect(
      checkAttachment({ name: 'a.png', type: 'image/png', size: 1024 * 1024 })
    ).toEqual({
      status: 'ok',
      kind: 'image',
    });
    expect(
      checkAttachment({ name: 'notes.md', type: '', size: 16 * 1024 })
    ).toEqual({
      status: 'ok',
      kind: 'file',
    });
    expect(
      checkAttachment({ name: 'a.jpg', type: 'image/jpeg', size: 10 }).status
    ).toBe('type');
    expect(
      checkAttachment({ name: 'a.png', type: 'image/png', size: 0 }).status
    ).toBe('size');
    expect(
      checkAttachment({
        name: 'a.png',
        type: 'image/png',
        size: 1024 * 1024 + 1,
      }).status
    ).toBe('size');
    expect(
      checkAttachment({
        name: 'notes.txt',
        type: 'text/plain',
        size: 16 * 1024 + 1,
      }).status
    ).toBe('size');
  });

  it('rejects invalid UTF-8, NUL bytes, malformed PNGs, and oversize PNG dimensions', async () => {
    const goodText = new File(['xin chào'], 'a.txt', { type: 'text/plain' });
    const badText = new File([new Uint8Array([0xff, 0xfe, 0xfd])], 'b.txt', {
      type: 'text/plain',
    });
    const nulText = new File(['a\0b'], 'c.txt', { type: 'text/plain' });
    const goodPng = new File([png(512, 512)], 'ok.png', { type: 'image/png' });
    const widePng = new File([png(1025, 100)], 'wide.png', {
      type: 'image/png',
    });
    const fakePng = new File(['not a png'], 'fake.png', { type: 'image/png' });

    expect(await readAttachment(goodText)).toMatchObject({ kind: 'file' });
    expect(await readAttachment(badText)).toBe('attachmentEncoding');
    expect(await readAttachment(nulText)).toBe('attachmentEncoding');
    expect(await readAttachment(goodPng)).toMatchObject({ kind: 'image' });
    expect(await readAttachment(widePng)).toBe('attachmentDimensions');
    expect(await readAttachment(fakePng)).toBe('attachmentType');
  });

  it('distinguishes rejected generation inputs from unavailable service errors', () => {
    expect(studio('en', { status: 'failed', reason: 'invalid' })).toContain(
      studioCopy.en.failedInvalid
    );
  });
});

describe('StudioHostingNotice', () => {
  it.each(locales)('promises no %s address for a world', (locale) => {
    const html = renderToStaticMarkup(
      <StudioHostingNotice copy={resolveStudioCopy(locale)} />
    );
    expect(html).toContain(studioCopy[locale].hostingTitle);
    expect(html).toContain(studioCopy[locale].hostingBody.slice(0, 20));
    expect(html).not.toMatch(/tuturuuu\.com|domain|tên miền/iu);
  });
});

describe('savePreview', () => {
  const moved = { ...first, x: first.x + 1 };
  const [, second] = edufestHall.objects;
  if (!second) throw new Error('sample world has two objects');
  // A saved override on one booth, and a preview that only moves another.
  const saved: StudioDraft = {
    revision: 3,
    world: {
      ...edufestHall,
      objects: edufestHall.objects.map((object) =>
        object.id === first.id ? moved : object
      ),
    },
  };
  const next = { ...second, x: second.x + 0.5 };
  const ok = async () => ({ status: 'ok' as const, draft: saved });

  it('keeps saved overrides that the preview does not name', async () => {
    const save = vi.fn<Parameters<typeof savePreview>[2]>(ok);
    await savePreview(saved, { ...edufestHall, objects: [next] }, save);
    await savePreview(saved, { ...edufestHall, objects: [] }, save);

    const [[partial] = [], [empty] = []] = save.mock.calls;
    expect(partial?.revision).toBe(3);
    expect(partial?.objects).toHaveLength(edufestHall.objects.length);
    expect(partial?.objects.slice(0, 2)).toEqual([moved, next]);
    expect(empty?.objects).toEqual(saved.world.objects);
  });

  it('does not save objects the draft cannot store', async () => {
    const save = vi.fn(ok);
    const preview = {
      ...edufestHall,
      objects: [{ ...next, id: 'booth-new' }],
    };
    await expect(savePreview(saved, preview, save)).resolves.toEqual({
      status: 'invalid',
    });
    expect(save).not.toHaveBeenCalled();
  });
});
