/**
 * Parts that can be left out of a version, each in one place. They are set here and nowhere else: no setting, link,
 * request or message turns one on. Where a part has a request or an address of its own, the server refuses that too.
 */
export const SWITCHES: Readonly<Record<Switch, boolean>> = {
  /** A PDF, sound or video goes to a model as the file itself, where the model takes it. Off: its words only. */
  nativeFiles: true,
  /** The pages of a PDF are drawn. Off: the words Lumen read in it. */
  pdfPages: true,
  /** A short first message while the records are still looked for. Off: no request is made for it. */
  opening: true,
  /** A sample collection can be saved into a folder. */
  packSave: true,
  /** Questions to go on with stand under an answer. */
  nextQuestions: true,
  /** A missing field or choice is added while filling in a record. Off: in the dataset's own window, as before. */
  growInPlace: true,
};
export type Switch = 'nativeFiles' | 'pdfPages' | 'opening' | 'packSave' | 'nextQuestions' | 'growInPlace';
