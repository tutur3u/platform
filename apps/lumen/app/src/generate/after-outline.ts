import { LumenError, NOT_HERE, stoppedHere } from '../errors';
import { stoppedBeforeSending } from './chosen-model';

/**
 * Why a research answer ends once its plan has come. The question and its records went to the model for that plan, so no
 * reason may say that nothing was sent. Until the plan is there every reason stays as it is: when its own request is held
 * back, nothing was sent, and the generator says so itself when a part of it had left.
 */
export function afterOutline(store: { readonly staysHere: boolean }) {
  const before = store.staysHere;
  let came = false;
  return {
    came: () => { came = true; },
    told: (error: unknown) => {
      if (!came || !(error instanceof LumenError)) return error;
      const { code } = error;
      if (code !== 'project_stays_here' && !stoppedBeforeSending(code)) return error;
      if (code === 'web_ours') return new LumenError('outline_sent_web', 409);
      if (code.startsWith('chat_tag_')) return new LumenError('outline_sent_tag', 409);
      if (code === 'record_erased') return new LumenError('answer_erased', 409);
      // A project that was told to stay on this computer has no cloud key and model any more. That is not a change of either.
      if (code === 'project_stays_here' || (!before && store.staysHere)) return stoppedHere();
      // Where the model runs can't be told any more. Asked again, Lumen says exactly why.
      return new LumenError(NOT_HERE.has(code) ? 'reply_stopped' : 'outline_sent', 409);
    },
  };
}
