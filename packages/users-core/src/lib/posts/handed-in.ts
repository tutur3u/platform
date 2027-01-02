export const HANDED_IN = 'homework_handed_in';

/** The database keeps a question, and its post, once work was handed in. */
export const isHandedInError = (
  error: { code?: string; message?: string } | null
) => error?.code === 'PT409' && error.message === HANDED_IN;
