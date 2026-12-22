import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';
import { getPrivateFormsClient } from './client';
import { fetchAllRows, fetchAllRowsByIds } from './pagination';

type FormRowTable =
  | 'form_sections'
  | 'form_questions'
  | 'form_question_options'
  | 'form_logic_rules';

type Rows = readonly ({ id: string } & Record<string, unknown>)[];

export interface FormRowSet {
  sections: Rows;
  questions: Rows;
  options: Rows;
  logicRules: Rows;
}

type StoredFormRowIds = Record<keyof FormRowSet, Set<string>>;

const DELETE_CHUNK_SIZE = 100;

export async function fetchStoredFormRowIds(
  supabase: SupabaseClient<Database>,
  formId: string
): Promise<StoredFormRowIds> {
  const client = getPrivateFormsClient(supabase);
  const idsOfForm = async (table: FormRowTable) => {
    const rows = await fetchAllRows<{ id: string }>((from, to) =>
      client
        .from(table)
        .select('id', { count: 'exact' })
        .eq('form_id', formId)
        .order('id')
        .range(from, to)
    );
    return new Set(rows.map((row) => row.id));
  };

  const [sections, questions, logicRules] = await Promise.all([
    idsOfForm('form_sections'),
    idsOfForm('form_questions'),
    idsOfForm('form_logic_rules'),
  ]);
  const options = await fetchAllRowsByIds<{ id: string }>(
    [...questions],
    (chunk, from, to) =>
      client
        .from('form_question_options')
        .select('id', { count: 'exact' })
        .in('question_id', chunk)
        .order('id')
        .range(from, to)
  );

  return {
    sections,
    questions,
    options: new Set(options.map((row) => row.id)),
    logicRules,
  };
}

/**
 * Brings a form's child rows to the saved definition without replacing the ones
 * that stay. Deleting a question sets `question_id` to null on every answer it
 * has, so a question row must survive as long as the question does.
 *
 * Everything is written before anything is removed: a save that fails midway
 * can leave removed blocks behind, but never loses one that should stay.
 * Questions also leave a removed section before its delete can cascade to them.
 *
 * Only rows already stored under this form are updated. A row ID the form does
 * not own is inserted and fails on the primary key, so a payload cannot take
 * over another form's rows.
 */
export async function syncFormRows(
  supabase: SupabaseClient<Database>,
  stored: StoredFormRowIds,
  next: FormRowSet
) {
  const client = getPrivateFormsClient(supabase);
  const write = async (table: FormRowTable, rows: Rows, ids: Set<string>) => {
    const kept = rows.filter((row) => ids.has(row.id));
    const added = rows.filter((row) => !ids.has(row.id));

    if (kept.length > 0) {
      const { error } = await client.from(table).upsert(kept);
      if (error) throw new Error(error.message);
    }
    if (added.length > 0) {
      const { error } = await client.from(table).insert(added);
      if (error) throw new Error(error.message);
    }
  };
  const removeMissing = async (
    table: FormRowTable,
    rows: Rows,
    ids: Set<string>
  ) => {
    const nextIds = new Set(rows.map((row) => row.id));
    const removed = [...ids].filter((id) => !nextIds.has(id));

    for (let index = 0; index < removed.length; index += DELETE_CHUNK_SIZE) {
      const { error } = await client
        .from(table)
        .delete()
        .in('id', removed.slice(index, index + DELETE_CHUNK_SIZE));
      if (error) throw new Error(error.message);
    }
  };

  await write('form_sections', next.sections, stored.sections);
  await write('form_questions', next.questions, stored.questions);
  await write('form_question_options', next.options, stored.options);
  await write('form_logic_rules', next.logicRules, stored.logicRules);

  await removeMissing('form_logic_rules', next.logicRules, stored.logicRules);
  await removeMissing('form_question_options', next.options, stored.options);
  await removeMissing('form_questions', next.questions, stored.questions);
  await removeMissing('form_sections', next.sections, stored.sections);
}
