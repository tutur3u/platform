type Row = Record<string, unknown> & { id: string };
interface Result {
  data: unknown;
  error: { code?: string; message: string } | null;
  count?: number;
}

/** Foreign keys of the forms tables: child, column, parent, delete rule. */
const FOREIGN_KEYS = [
  ['form_questions', 'section_id', 'form_sections', 'cascade'],
  ['form_question_options', 'question_id', 'form_questions', 'cascade'],
  ['form_logic_rules', 'source_question_id', 'form_questions', 'cascade'],
  ['form_logic_rules', 'source_section_id', 'form_sections', 'cascade'],
  ['form_logic_rules', 'target_section_id', 'form_sections', 'cascade'],
  ['form_response_answers', 'question_id', 'form_questions', 'set null'],
  ['form_response_answers', 'response_id', 'form_responses', 'cascade'],
] as const;

/**
 * In-memory stand-in for the private forms tables behind PostgREST.
 *
 * It keeps the behavior the save and export paths depend on: foreign key
 * cascades, primary key conflicts, `created_at` defaults that an upsert leaves
 * alone, results without an order coming back arbitrarily, and results cut
 * silently at the API row limit.
 */
export class FakeFormsDb {
  readonly tables = new Map<string, Row[]>();
  now = '2026-12-01T00:00:00+00:00';
  maxRows = 1000;
  failOn: ((table: string, operation: string) => boolean) | null = null;

  rows(table: string) {
    const rows = this.tables.get(table) ?? [];
    this.tables.set(table, rows);
    return rows;
  }

  /** Typed as `never` so it can stand in for the generated client type. */
  get client(): never {
    const schema = {
      from: (table: string) => this.from(table),
      rpc: (
        _name: string,
        args: { p_form_id: string; p_query: string | null }
      ) =>
        this.read(() =>
          this.rows('form_responses')
            .filter(
              (row) =>
                row.form_id === args.p_form_id &&
                (!args.p_query ||
                  this.rows('form_response_answers').some(
                    (answer) =>
                      answer.response_id === row.id &&
                      String(answer.answer_text).includes(args.p_query ?? '')
                  ))
            )
            .map((row) => ({ response_id: row.id }))
        ),
    };
    return { schema: () => schema } as never;
  }

  private from(table: string) {
    const write = (operation: string, run: () => Result) => async () =>
      this.failOn?.(table, operation)
        ? { data: null, error: { message: `${operation} ${table} failed` } }
        : run();

    return {
      select: () =>
        this.read(() => this.rows(table).map((row) => ({ ...row })), table),
      insert: (payload: Row | Row[]) =>
        write('insert', () => this.insert(table, [payload].flat() as Row[]))(),
      upsert: (payload: Row | Row[]) =>
        write('upsert', () => {
          for (const row of [payload].flat() as Row[]) {
            const stored = this.rows(table).find(({ id }) => id === row.id);
            if (stored) Object.assign(stored, row);
            else this.insert(table, [row]);
          }
          return { data: null, error: null };
        })(),
      delete: () => {
        const remove = (column: string, values: unknown[]) =>
          write('delete', () => {
            this.remove(
              table,
              this.rows(table).filter((row) => values.includes(row[column]))
            );
            return { data: null, error: null };
          })();
        return {
          eq: (column: string, value: unknown) => remove(column, [value]),
          in: remove,
        };
      },
    };
  }

  private insert(table: string, rows: Row[]): Result {
    const ids = new Set(this.rows(table).map(({ id }) => id));
    if (rows.some(({ id }) => ids.has(id))) {
      return { data: null, error: { code: '23505', message: 'duplicate key' } };
    }
    for (const row of rows) {
      this.rows(table).push({ created_at: this.now, ...row });
    }
    return { data: null, error: null };
  }

  private remove(table: string, removed: Row[]) {
    if (removed.length === 0) return;
    const ids = new Set(removed.map(({ id }) => id));
    this.tables.set(
      table,
      this.rows(table).filter(({ id }) => !ids.has(id))
    );
    for (const [child, column, parent, rule] of FOREIGN_KEYS) {
      if (parent !== table) continue;
      const children = this.rows(child).filter((row) =>
        ids.has(row[column] as string)
      );
      if (rule === 'cascade') this.remove(child, children);
      else for (const row of children) row[column] = null;
    }
  }

  private read(load: () => Record<string, unknown>[], table = 'rpc') {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let order: string | null = null;
    let window: [number, number] | null = null;

    const run = (): Result => {
      if (this.failOn?.(table, 'select')) {
        return { data: null, error: { message: `select ${table} failed` } };
      }
      const rows = load().filter((row) => filters.every((test) => test(row)));
      // Reversed so that code relying on insertion order fails.
      rows.reverse();
      const by = order;
      if (by) rows.sort((a, b) => (String(a[by]) < String(b[by]) ? -1 : 1));
      const [from, to] = window ?? [0, rows.length - 1];
      return {
        data: rows.slice(from, Math.min(to + 1, from + this.maxRows)),
        error: null,
        count: rows.length,
      };
    };

    const query = {
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return query;
      },
      order: (column: string) => {
        order = column;
        return query;
      },
      range: (from: number, to: number) => {
        window = [from, to];
        return query;
      },
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: (data as unknown[] | null)?.[0] ?? null, error };
      },
      then: <T>(resolve: (result: Result) => T) =>
        Promise.resolve(run()).then(resolve),
    };
    return query;
  }
}
