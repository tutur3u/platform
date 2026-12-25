import {
  type Copied,
  type CopyFailure,
  type CopyOptions,
  copyLumen,
  failureOf,
} from './copy.ts';

export type CopyOrder = Pick<CopyOptions, 'from' | 'to' | 'place'>;
export type Answer = { copied: Copied } | { failure: CopyFailure };

/** A large copy takes a while, so it has a process of its own. */
process.parentPort.once('message', ({ data }: { data: CopyOrder }) => {
  let answer: Answer;
  try {
    answer = { copied: copyLumen(data) };
  } catch (error) {
    answer = { failure: failureOf(error).why };
  }
  process.parentPort.postMessage(answer);
});
