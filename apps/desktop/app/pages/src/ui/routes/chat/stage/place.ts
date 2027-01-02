/** The column of text is 43rem wide. Beside it the figure needs 14rem. */
const BESIDE = { width: 1_136, height: 420 };
/** Above the field it takes room from the conversation, so only a high window has it there. */
const ABOVE = { height: 640 };

/** Where the figure stands, so that it never lies over a text or the field. */
export const placeFor = (
  width: number,
  height: number
): 'beside' | 'above' | 'none' =>
  width >= BESIDE.width && height >= BESIDE.height
    ? 'beside'
    : height >= ABOVE.height
      ? 'above'
      : 'none';
