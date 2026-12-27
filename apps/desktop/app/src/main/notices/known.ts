import { CHOICES, type Choices } from '../../shared/notices/calls.ts';
import { KnownAnswer } from '../known-answer.ts';

const readChoices = (saved: unknown): Choices | null => {
  if (typeof saved !== 'object' || saved === null) return null;
  const values = saved as Record<string, unknown>;
  if (CHOICES.some((choice) => typeof values[choice] !== 'boolean'))
    return null;
  return Object.fromEntries(
    CHOICES.map((choice) => [choice, values[choice]])
  ) as Choices;
};

/** Yes and no for each choice, as the account said it last. */
export class KnownChoices extends KnownAnswer<Choices> {
  constructor(path: string) {
    super(path, readChoices);
  }
}
