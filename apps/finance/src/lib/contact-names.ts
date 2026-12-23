/**
 * Contacts created without a name store the email as their name. Returns the
 * first name that is not one of the person's emails, or null.
 */
export function firstNameWithoutEmail(
  names: (string | null | undefined)[],
  emails: (string | null | undefined)[]
) {
  const known = new Set(
    emails.flatMap((email) => (email ? [email.trim().toLowerCase()] : []))
  );
  return (
    names.find((name) => name && !known.has(name.trim().toLowerCase())) ?? null
  );
}
