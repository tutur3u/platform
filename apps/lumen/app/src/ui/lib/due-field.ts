import type { Field } from '../../domain/fields';

const KEY = /^(due|due_date|deadline)$/;
const LABEL = /^(due|due date|deadline|hạn|hạn chót|ngày đến hạn)$/i;
/** The date field that says when something has to be done. */
export const dueField = (fields: Field[]) => fields.find((field) => field.type === 'date' && (KEY.test(field.key) || LABEL.test(field.label.trim())));
