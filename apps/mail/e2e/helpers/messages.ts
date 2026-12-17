/** Stores one synthetic received message in a local mailbox. */
export async function seedReceivedMessage({
  mailboxId,
  subject,
  supabaseUrl,
}: {
  mailboxId: string;
  subject: string;
  supabaseUrl: string;
}) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error('Missing SUPABASE_SECRET_KEY for Mail E2E');
  const insert = async (table: string, row: Record<string, unknown>) => {
    const response = await fetch(`${supabaseUrl}/rest/v1/${table}`, {
      body: JSON.stringify(row),
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        'content-profile': 'private',
        'content-type': 'application/json',
        prefer: 'return=representation',
      },
      method: 'POST',
    });
    if (!response.ok) {
      throw new Error(`Seeding ${table} failed with ${response.status}`);
    }
    const [created] = (await response.json()) as { id: string }[];
    if (!created) throw new Error(`Seeding ${table} returned no row`);
    return created.id;
  };
  const threadId = await insert('mail_threads', {
    mailbox_id: mailboxId,
    normalized_subject: subject.toLowerCase(),
    subject,
  });
  return insert('mail_messages', {
    body_text: 'Synthetic message.',
    direction: 'inbound',
    from_address: 'sender@example.com',
    mailbox_id: mailboxId,
    received_at: new Date().toISOString(),
    snippet: 'Synthetic message.',
    subject,
    thread_id: threadId,
  });
}
