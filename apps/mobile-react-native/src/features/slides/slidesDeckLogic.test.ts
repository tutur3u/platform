import {
  appendSlide,
  buildSlidesSaveRequest,
  isSavableSlidesRevision,
  isSlidesConflictError,
  parseHttpsSlideUrl,
  parseMarkdownDeckWithOffsets,
  parseSlidesDeckContent,
  serializeSlidesContent,
  slideIndexAtOffset,
  slideStartOffsets,
} from './slidesDeckLogic';
import type { SlidesEditableDeck } from './editTypes';

function makeDeck(
  overrides: Partial<SlidesEditableDeck> = {}
): SlidesEditableDeck {
  return {
    id: 'deck-1',
    kind: 'slides',
    title: 'Quarterly Plan',
    revision: 3,
    contentSchema: 'slides',
    contentSchemaVersion: 1,
    content: { markdown: '# Slide 1\n' },
    hasContent: true,
    ...overrides,
  };
}

describe('parseMarkdownDeckWithOffsets parity with Flutter & web', () => {
  it('splits slides and preserves raw markdown, spaces, and mixed line endings', () => {
    const first = '# Intro\r\n\r\n- **Bold**  \n<div>raw</div>\r';
    const second = '# End\n';
    const slides = parseMarkdownDeckWithOffsets(
      `${first}   ---\t\r\n${second}`
    );

    expect(
      slides.map((s) => ({
        markdown: s.markdown,
        speakerNotes: s.speakerNotes,
      }))
    ).toEqual([
      { markdown: first, speakerNotes: '' },
      { markdown: second, speakerNotes: '' },
    ]);
  });

  it('uses only the first notes marker per slide and resets at slide boundaries', () => {
    const notes = 'Talk about the demo\r\n<!-- notes -->\nMore notes\n';
    const slides = parseMarkdownDeckWithOffsets(
      `# Demo\n <!-- notes --> \r\n${notes}---\nDone`
    );

    expect(
      slides.map((s) => ({
        markdown: s.markdown,
        speakerNotes: s.speakerNotes,
      }))
    ).toEqual([
      { markdown: '# Demo\n', speakerNotes: notes },
      { markdown: 'Done', speakerNotes: '' },
    ]);
  });

  it('protects delimiters inside backtick and tilde fences until a compatible closing fence', () => {
    const markdown = [
      '  ````md',
      '---',
      '<!-- notes -->',
      '```',
      '~~~~',
      '```` trailing text',
      '    ````',
      '---',
      '   `````  ',
      '',
    ].join('\n');
    const notes = '~~~markdown\n---\n<!-- notes -->\n~~~\t\n';
    const slides = parseMarkdownDeckWithOffsets(
      `${markdown}<!-- notes -->\n${notes}---\nB`
    );

    expect(
      slides.map((s) => ({
        markdown: s.markdown,
        speakerNotes: s.speakerNotes,
      }))
    ).toEqual([
      { markdown, speakerNotes: notes },
      { markdown: 'B', speakerNotes: '' },
    ]);
  });

  it('retains input inside an unclosed fence and treats indented markers as content', () => {
    const unclosed = '~~~\r---\r<!-- notes -->';
    expect(
      parseMarkdownDeckWithOffsets(unclosed).map((s) => s.markdown)
    ).toEqual([unclosed]);

    const indented =
      '    ---\n\t---\n> ---\n--- text\nSee <!-- notes -->\n```bad`info\n';
    const slides = parseMarkdownDeckWithOffsets(
      `${indented}---\n<!-- notes -->\nCue`
    );
    expect(
      slides.map((s) => ({
        markdown: s.markdown,
        speakerNotes: s.speakerNotes,
      }))
    ).toEqual([
      { markdown: indented, speakerNotes: '' },
      { markdown: '', speakerNotes: 'Cue' },
    ]);
  });

  it('drops blank slides, keeps notes-only slides, and preserves unicode', () => {
    expect(parseMarkdownDeckWithOffsets('')).toEqual([]);
    expect(parseMarkdownDeckWithOffsets('<!-- notes -->')).toEqual([]);
    expect(
      parseMarkdownDeckWithOffsets('---\r\n \t\r---\nSlide\n---').map(
        (s) => s.markdown
      )
    ).toEqual(['Slide\n']);

    const deck = [
      '# Báo cáo quý IV',
      '<!-- notes -->',
      'Nhấn mạnh doanh thu',
      '---',
      '<!-- notes -->',
      'Pause for Q&A',
      '---',
      '   ',
      '---',
      '# Summary',
    ].join('\n');
    expect(
      parseMarkdownDeckWithOffsets(deck).map((s) => ({
        markdown: s.markdown,
        speakerNotes: s.speakerNotes,
      }))
    ).toEqual([
      { markdown: '# Báo cáo quý IV\n', speakerNotes: 'Nhấn mạnh doanh thu\n' },
      { markdown: '', speakerNotes: 'Pause for Q&A\n' },
      { markdown: '# Summary', speakerNotes: '' },
    ]);
  });
});

describe('parseSlidesDeckContent & lossless round-trip serialization', () => {
  it('accepts schema v1 and empty new deck while preserving unknown sibling content fields', () => {
    expect(
      parseSlidesDeckContent(
        makeDeck({ contentSchema: '', contentSchemaVersion: 0, content: null })
      )
    ).toEqual({ supported: true, markdown: '', extraContent: null });

    expect(parseSlidesDeckContent(makeDeck({ content: null }))).toEqual({
      supported: true,
      markdown: '',
      extraContent: null,
    });

    const richContent = {
      markdown: '# Slide 1\r\n---\r\n# Slide 2  \r\n<!-- notes -->\r\nKeep me',
      theme: { name: 'sorbet', accent: 'blue' },
      layouts: [{ slide: 0, kind: 'hero' }],
      pictures: [{ id: 'img-1', asset: 'drive://a' }],
      unknownMeta: { version: 99, flags: [true, false] },
    };

    const parsed = parseSlidesDeckContent(makeDeck({ content: richContent }));
    expect(parsed.supported).toBe(true);
    if (!parsed.supported) return;

    const updatedMarkdown =
      '# Slide 1 Updated\r\n---\r\n# Slide 2  \r\n<!-- notes -->\r\nKeep me';
    const request = buildSlidesSaveRequest({
      itemId: 'deck-1',
      markdown: updatedMarkdown,
      baseRevision: 3,
      extraContent: parsed.extraContent,
    });

    expect(Object.keys(request.body).sort()).toEqual([
      'base_revision',
      'checkpoint',
      'content',
      'content_schema_version',
    ]);
    expect(request.body).toEqual({
      content: {
        markdown: updatedMarkdown,
        theme: { name: 'sorbet', accent: 'blue' },
        layouts: [{ slide: 0, kind: 'hero' }],
        pictures: [{ id: 'img-1', asset: 'drive://a' }],
        unknownMeta: { version: 99, flags: [true, false] },
      },
      content_schema_version: 1,
      base_revision: 3,
      checkpoint: true,
    });
  });

  it('rejects unsupported kinds, versions, shapes, or unloaded content so they are never saved', () => {
    expect(parseSlidesDeckContent(null)).toEqual({ supported: false });
    expect(parseSlidesDeckContent(makeDeck({ kind: 'sheet' }))).toEqual({
      supported: false,
    });
    expect(parseSlidesDeckContent(makeDeck({ hasContent: false }))).toEqual({
      supported: false,
    });
    expect(
      parseSlidesDeckContent(makeDeck({ contentSchema: 'sheet' }))
    ).toEqual({ supported: false });
    expect(
      parseSlidesDeckContent(makeDeck({ contentSchemaVersion: 2 }))
    ).toEqual({ supported: false });
    expect(
      parseSlidesDeckContent(
        makeDeck({ contentSchema: '', content: { markdown: '# Bad' } })
      )
    ).toEqual({ supported: false });
    expect(
      parseSlidesDeckContent(makeDeck({ content: { markdown: 42 } }))
    ).toEqual({ supported: false });
    expect(
      parseSlidesDeckContent(makeDeck({ content: ['not-an-object'] }))
    ).toEqual({ supported: false });
    expect(serializeSlidesContent('# Pure', null)).toEqual({
      markdown: '# Pure',
    });
  });

  it('keeps own __proto__, constructor, and prototype keys as plain data without mutating Object.prototype', () => {
    const rawContent = JSON.parse(
      '{"markdown":"# Slide 1","__proto__":{"polluted":true},"constructor":"keep-c","prototype":"keep-p","nested":{"__proto__":{"inner":1}}}'
    ) as Record<string, unknown>;

    const parsed = parseSlidesDeckContent(makeDeck({ content: rawContent }));
    expect(parsed.supported).toBe(true);
    if (!parsed.supported) return;

    const out = serializeSlidesContent('# Slide 1 edited', parsed.extraContent);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(out, '__proto__')?.value).toEqual({
      polluted: true,
    });
    expect(out['constructor']).toBe('keep-c');
    expect(out['prototype']).toBe('keep-p');
    const nested = out['nested'] as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(nested, '__proto__')).toBe(
      true
    );
    expect(Object.getOwnPropertyDescriptor(nested, '__proto__')?.value).toEqual(
      {
        inner: 1,
      }
    );
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    expect(({} as { inner?: unknown }).inner).toBeUndefined();
  });
});

describe('caret offsets, appendSlide, revision & URL checks', () => {
  it('computes slide offsets, slideIndexAtOffset, and appendSlide', () => {
    const deck = '# One\n---\n\n# Two\n---\n# Three';
    expect(slideStartOffsets(deck)).toHaveLength(3);
    expect(slideIndexAtOffset(deck, 0)).toBe(0);
    expect(slideIndexAtOffset(deck, deck.indexOf('Two'))).toBe(1);
    expect(slideIndexAtOffset(deck, deck.length)).toBe(2);

    expect(appendSlide('# One\n\n', 'Slide 2')).toEqual({
      text: '# One\n\n---\n\n# Slide 2\n',
      caretOffset: '# One\n\n---\n\n# Slide 2\n'.length,
    });
    expect(appendSlide('', 'Slide 1')).toEqual({
      text: '# Slide 1\n',
      caretOffset: '# Slide 1\n'.length,
    });
  });

  it('validates savable revisions, conflict errors, and https-only URLs', () => {
    expect(isSavableSlidesRevision(1)).toBe(true);
    expect(isSavableSlidesRevision(0)).toBe(false);
    expect(isSavableSlidesRevision(-2)).toBe(false);
    expect(isSavableSlidesRevision(1.5)).toBe(false);

    expect(isSlidesConflictError({ statusCode: 409 })).toBe(true);
    expect(isSlidesConflictError({ code: 'conflict' })).toBe(true);
    expect(isSlidesConflictError({ name: 'OfficeRevisionConflictError' })).toBe(
      true
    );
    expect(isSlidesConflictError({ statusCode: 500 })).toBe(false);

    expect(parseHttpsSlideUrl('https://docs.example.com/guide?a=1')).toEqual({
      href: 'https://docs.example.com/guide?a=1',
      host: 'docs.example.com',
    });
    expect(parseHttpsSlideUrl('http://docs.example.com/guide')).toBeNull();
    expect(parseHttpsSlideUrl('javascript:alert(1)')).toBeNull();
    expect(parseHttpsSlideUrl('data:text/html,<script>1</script>')).toBeNull();
    expect(parseHttpsSlideUrl('https://user:pass@example.com')).toBeNull();
    expect(parseHttpsSlideUrl('/relative/path')).toBeNull();
  });
});
