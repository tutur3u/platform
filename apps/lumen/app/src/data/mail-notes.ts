/** One email, as mail programs save it. */
export const MAIL = 'message/rfc822';

/**
 * Stands before words that may be out of sight for a person, at the start of their line and again in a long one, because a
 * model often gets only a part of a text. It has no end, since a sender could write that one.
 */
export const MAY_BE_HIDDEN = '[may be hidden]';

/** What can be missing from the text of an email. Lumen writes these sentences on top of it, and a preview says them in its own language. */
export const MAIL_NOTES = {
  twice: 'This email names its sender, its people, its date or its subject more than once. The first is here, as mail programs show it.',
  parts: 'This email has more parts than Lumen reads, or too many inside one another.',
  built: 'This email is not built as it should be, so some of its words can be missing here or stand in the wrong place.',
  marks: 'The parts of this email are not marked as they should be, so their text is not here.',
  ends: 'This email ends before its last part does.',
  outside: 'There is more text outside of its parts or behind their end. It is not here.',
  coded: 'A part of this email is written in a way that Lumen cannot read. It is not here.',
  letters: 'Some letters can be wrong here, because the email does not say correctly how they are written.',
  hidden: 'This email holds words that people do not see. They are not here.',
  unsure: 'Some words here may be out of sight for people who open this email. They are marked.',
  leads: 'A link in this email goes to another address than the one it shows.',
  differs: 'This email comes in versions with different words. Only one of them is here.',
  page: 'Only the beginning of a very long page is here.',
  pictures: 'Pictures in this email are not here.',
  names: 'Not all attachments are named here.',
  long: 'The end of this very long text is not here.',
} as const;
export type MailNote = keyof typeof MAIL_NOTES;
