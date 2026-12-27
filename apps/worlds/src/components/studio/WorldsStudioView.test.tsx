import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readAttachment } from './StudioAttachmentField.tsx';
import { StudioGeometryForm } from './StudioGeometryForm.tsx';
import { StudioHostingNotice } from './StudioHostingNotice.tsx';
import {
  checkAttachment,
  isLocked,
  mergePreviewObjects,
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
  it('accepts PNG and UTF-8 text within the size limit', () => {
    expect(
      checkAttachment({ name: 'a.png', type: 'image/png', size: 10 })
    ).toEqual({
      status: 'ok',
      kind: 'image',
    });
    expect(checkAttachment({ name: 'notes.md', type: '', size: 10 })).toEqual({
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
        size: 9 * 1024 * 1024,
      }).status
    ).toBe('size');
  });

  it('rejects text that is not valid UTF-8', async () => {
    const good = new File(['xin chào'], 'a.txt', { type: 'text/plain' });
    const bad = new File([new Uint8Array([0xff, 0xfe, 0xfd])], 'b.txt', {
      type: 'text/plain',
    });
    expect(await readAttachment(good)).toMatchObject({ kind: 'file' });
    expect(await readAttachment(bad)).toBe('attachmentEncoding');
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

describe('mergePreviewObjects', () => {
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

  it('keeps saved overrides that the preview does not name', () => {
    const merged = mergePreviewObjects(saved, {
      ...edufestHall,
      objects: [next],
    });
    expect(merged).toHaveLength(edufestHall.objects.length);
    expect(merged?.slice(0, 2)).toEqual([moved, next]);
    expect(mergePreviewObjects(saved, { ...edufestHall, objects: [] })).toEqual(
      saved.world.objects
    );
  });

  it('refuses objects the draft cannot store', () => {
    expect(
      mergePreviewObjects(saved, {
        ...edufestHall,
        objects: [{ ...next, id: 'booth-new' }],
      })
    ).toBeNull();
  });
});
