/**
 * Builds the `mailto:` link that invites people to a plan. Each line becomes a
 * paragraph; every part is percent-encoded so names containing `&`, `#` or `?`
 * cannot truncate or reshape the message.
 */
export function buildPlanInviteMailto({
  subject,
  lines,
}: {
  subject: string;
  lines: string[];
}) {
  const body = lines.join('\n\n');
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
