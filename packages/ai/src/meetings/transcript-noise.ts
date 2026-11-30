/**
 * Transcription models write a bracketed marker instead of words when a clip
 * holds no usable speech, in the meeting's language: `[No audible speech]`,
 * `[Không có lời nói nghe được]`, `(music)`, `[inaudible]`. Such a segment
 * carries nothing a reader or the notes model can use.
 */
export type TranscriptNoiseKind = 'silence' | 'music' | 'inaudible' | 'overlap';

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
  const markers = text?.trim().match(/^(?:[[(][^\])]{1,60}[\])]\s*)+$/u)
    ? text.trim().match(/[[(]([^\])]{1,60})[\])]/gu)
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
    // Mixed markers read as the first one; silence never hides music.
    kind ??= match[0];
  }
  return kind;
}

export function isTranscriptNoise(text: string | null | undefined) {
  return transcriptNoiseKind(text) !== null;
}
