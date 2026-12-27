import type { Field, RecordValue } from '../types';

export { sameValue } from '../../domain/fields';

const AS_OF_KEY = /^(correct_|valid_|true_)?as_of(_date)?$/;
const AS_OF_LABEL = /^((correct|valid|true) )?as of$|^(đúng|chính xác) (tính )?(đến|tại|vào)( ngày)?$/i;

/** A field that says on which day the record was known to be right. */
export const isAsOf = (field: Pick<Field, 'key' | 'label'>) => AS_OF_KEY.test(field.key) || AS_OF_LABEL.test(field.label.trim());

export const isEmpty = (value: RecordValue | undefined) => value === null || value === undefined || value === '';
