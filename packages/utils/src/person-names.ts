/** A trimmed name, or null when it is empty or an email address. */
export function nameWithoutEmail(value: string | null | undefined) {
  const name = value?.trim();
  return name && !name.includes('@') ? name : null;
}

export interface NamedPerson {
  id: string;
  name: string | null;
  nickname?: string | null;
}

const comparable = (value: string | null | undefined) =>
  (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

function ownNickname({ name, nickname }: NamedPerson) {
  return comparable(nickname) === comparable(name)
    ? null
    : nickname?.trim() || null;
}

function countBy(
  people: NamedPerson[],
  getKey: (person: NamedPerson) => string
) {
  const counts = new Map<string, number>();
  for (const person of people) {
    const key = getKey(person);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Short texts, by person id, that help tell people in one list apart: the
 * nickname when it differs from the name, and the start of the id when two
 * people still look the same. With `sameNameOnly`, only people who share their
 * name with someone else in the list get one.
 */
export function describePeople(
  people: NamedPerson[],
  { sameNameOnly = false } = {}
) {
  const nameKey = (person: NamedPerson) => comparable(person.name);
  const lookKey = (person: NamedPerson) =>
    JSON.stringify([nameKey(person), comparable(ownNickname(person))]);
  const names = countBy(people, nameKey);
  const looks = countBy(people, lookKey);
  const texts = new Map<string, string>();

  for (const person of people) {
    if (!nameKey(person)) continue;
    if (sameNameOnly && names.get(nameKey(person)) === 1) continue;
    const code =
      looks.get(lookKey(person)) === 1 ? null : `#${person.id.slice(0, 8)}`;
    const text = [ownNickname(person), code].filter(Boolean).join(' · ');
    if (text) texts.set(person.id, text);
  }
  return texts;
}
