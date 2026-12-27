/**
 * What a value has to look like. Each check gives back a new value made only
 * of what it knows, or throws. Pages and the engine are both read this way.
 */
export type Check<Value = unknown> = (value: unknown) => Value;

/** What a page gets back: a value, or a short code and nothing else. */
export type Answer =
  | { ok: true; value: unknown }
  | { ok: false; status: number; code: string };

export class Refused extends Error {}
const refuse = (): never => {
  throw new Refused();
};

export const yesNo: Check<boolean> = (value) =>
  typeof value === 'boolean' ? value : refuse();

export const words =
  (most: number, form?: RegExp): Check<string> =>
  (value) =>
    typeof value === 'string' &&
    value.length <= most &&
    (!form || form.test(value))
      ? value
      : refuse();

export const oneOf = <Name extends string>(
  ...names: readonly Name[]
): Check<Name> => {
  return (value) => names.find((name) => name === value) ?? refuse();
};

export const whole =
  (least = 0, most = Number.MAX_SAFE_INTEGER): Check<number> =>
  (value) =>
    Number.isSafeInteger(value) &&
    (value as number) >= least &&
    (value as number) <= most
      ? (value as number)
      : refuse();

export const amount: Check<number> = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? value : refuse();

export const orNull =
  <Value>(check: Check<Value>): Check<Value | null> =>
  (value) =>
    value === null ? null : check(value);

export const list =
  <Value>(check: Check<Value>, most: number, least = 0): Check<Value[]> =>
  (value) =>
    Array.isArray(value) && value.length >= least && value.length <= most
      ? Array.from(value, check)
      : refuse();

/** A field that may be left out. */
export type Maybe<Value> = { maybe: Check<Value> };
export const maybe = <Value>(check: Check<Value>): Maybe<Value> => ({
  maybe: check,
});

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const kind = Object.getPrototypeOf(value);
  return kind === Object.prototype || kind === null;
};

type Shape = Record<string, Check | Maybe<unknown>>;

function fields(shape: Shape, value: unknown, isExact: boolean) {
  if (!isPlain(value)) return refuse();
  if (isExact && Reflect.ownKeys(value).some((name) => !hasOwn(shape, name)))
    return refuse();
  const made: Record<string, unknown> = {};
  for (const [name, check] of Object.entries(shape)) {
    const given = hasOwn(value, name) ? value[name] : undefined;
    if (typeof check === 'function') made[name] = check(given);
    else if (given !== undefined) made[name] = check.maybe(given);
  }
  return made;
}
const hasOwn = (value: object, name: PropertyKey) =>
  Object.prototype.hasOwnProperty.call(value, name);

/** From a page: a field too many is refused as well. */
export const exactly =
  (shape: Shape): Check<Record<string, unknown>> =>
  (value) =>
    fields(shape, value, true);

/** From the engine: what is not named here is left behind. */
export const only =
  (shape: Shape): Check<Record<string, unknown>> =>
  (value) =>
    fields(shape, value, false);

/** Any names of this form, each with the same kind of value. */
export const named =
  <Value>(
    form: RegExp,
    check: Check<Value>,
    most: number
  ): Check<Record<string, Value>> =>
  (value) => {
    if (!isPlain(value)) return refuse();
    const names = Reflect.ownKeys(value);
    if (names.length > most) return refuse();
    return Object.fromEntries(
      names.map((name) => {
        if (typeof name !== 'string' || !form.test(name)) return refuse();
        return [name, check(value[name])];
      })
    );
  };
