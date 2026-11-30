/**
 * Transcription models write a bracketed marker instead of words when a clip
 * holds no usable speech, in the meeting's language: `[No audible speech]`,
 * `[Không có lời nói nghe được]`, `(music)`, `[inaudible]`. Such a segment
 * carries nothing a reader or the notes model can use.
 */
export type TranscriptNoiseKind = 'silence' | 'music' | 'inaudible' | 'overlap';

/** Mixed markers read as the most specific kind present. */
const rank: Record<TranscriptNoiseKind, number> = {
  music: 3,
  overlap: 2,
  inaudible: 1,
  silence: 0,
};

const patterns: [TranscriptNoiseKind, RegExp][] = [
  [
    'silence',
    /^(no (audible )?speech( detected)?|silence|no audio|không (có )?(lời nói|tiếng nói|âm thanh)( nào)?( nghe (được|rõ))?|im lặng|yên lặng)$/,
  ],
  [
    'music',
    /^((background |instrumental )?music( playing)?|nhạc( nền)?|âm nhạc|tiếng nhạc)$/,
  ],
  [
    'inaudible',
    /^(inaudible|unintelligible|indistinct( speech| chatter)?|background noise|noise|static|không nghe rõ|không rõ( lời)?|tiếng ồn|tạp âm)$/,
  ],
  [
    'overlap',
    /^(crosstalk|cross talk|overlapping (speech|voices)|multiple speakers|nói chồng( lên nhau)?|nhiều người nói cùng lúc)$/,
  ],
];

/**
 * The kind of a noise-only segment, or null when it holds speech. Only a
 * text that is nothing but bracketed markers counts; speech around a marker
 * keeps the segment.
 */
export function transcriptNoiseKind(
  text: string | null | undefined
): TranscriptNoiseKind | null {
  // Models may write Vietnamese in decomposed form; match composed text.
  const source = text?.normalize('NFC').trim() ?? '';
  const markers = /^(?:[[(][^\])]{1,60}[\])]\s*)+$/u.test(source)
    ? source.match(/[[(]([^\])]{1,60})[\])]/gu)
    : null;
  if (!markers?.length) return null;
  let kind: TranscriptNoiseKind | null = null;
  for (const marker of markers) {
    const body = marker
      .slice(1, -1)
      .trim()
      .toLowerCase()
      .replace(/[.!…]+$/u, '');
    const match = patterns.find(([, pattern]) => pattern.test(body));
    if (!match) return null;
    if (kind === null || rank[match[0]] > rank[kind]) kind = match[0];
  }
  return kind;
}

export function isTranscriptNoise(text: string | null | undefined) {
  return transcriptNoiseKind(text) !== null;
}
