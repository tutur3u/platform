import { AT_ONCE } from '../chat/runs';
import { LumenError } from '../errors';

/** Who is asking a model right now. Answers in chats may be written beside each other; anything else a person starts has the place alone. */
export class Places {
  alone = false;
  private readonly answers = { local: 0, online: 0 };

  get busy() { return this.alone || this.answers.local + this.answers.online > 0; }

  /** Gives back how to leave again. */
  take(answer?: keyof typeof AT_ONCE) {
    if (answer ? this.alone || this.answers[answer] >= AT_ONCE[answer] : this.busy) throw new LumenError('generation_busy', 409);
    if (answer) this.answers[answer] += 1;
    else this.alone = true;
    return () => { if (answer) this.answers[answer] -= 1; else this.alone = false; };
  }
}
