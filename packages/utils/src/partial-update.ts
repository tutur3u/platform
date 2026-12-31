import { z } from 'zod';

type WithoutDefaults<Shape extends z.ZodRawShape> = {
  [Key in keyof Shape]: Shape[Key] extends z.ZodDefault<
    infer Inner extends z.ZodType
  >
    ? Inner
    : Shape[Key];
};

/**
 * The schema for editing what `schema` creates: every field is optional, and a
 * field the request leaves out stays out of the result.
 *
 * `schema.partial()` keeps `.default(...)`, so an edit of one field would also
 * write the defaults over every other stored value.
 * `scripts/check-partial-update-schemas.js` fails on that pattern.
 */
export function partialUpdate<Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>
) {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [
      key,
      field instanceof z.ZodDefault ? field.unwrap() : field,
    ])
  );
  return z.object(shape as WithoutDefaults<Shape>).partial();
}
