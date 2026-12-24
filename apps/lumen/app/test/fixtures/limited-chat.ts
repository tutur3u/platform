// Plans of an invented workshop. They are linked with records of three other datasets in every way Lumen knows: a linked
// field, a connection with a word, a link from the other side, and an organization they belong to.
import type { ChatScope } from '../../src/chat/types';
import { RelationshipStore } from '../../src/db/relationships';
import { ORGANIZATIONS } from '../../src/profile/types';
import { talk } from '../talk';

export const cleanup: (() => void)[] = [];
export const cleanUp = () => { while (cleanup.length) cleanup.pop()!(); };
/** Every word of the records outside, of their datasets and of the connections to them. None is a word of the plans. */
export const OUTSIDE = /Maple|Oduya|amber|Birch|Halloran|copper|Quillfeather|velvet|Gannet|harpoon|Fernlight|bankrolled|Crew|Ledger|Shifts/i;

/** With `few`, only one person and the grant are linked: Lumen takes two records whose words the question does not have, so both always go along. */
export function limitedWorkshop(room?: Parameters<typeof talk>[1], filler = 0, few = false) {
  const own = talk(cleanup, room);
  const { app: { store, db, mind }, chats } = own;
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const crew = store.createCollection({ name: 'Crew', fields: [text('name', 'Name'), text('skill', 'Skill')] }).id;
  const ledger = store.createCollection({ name: 'Ledger', fields: [text('name', 'Name'), text('note', 'Note')] }).id;
  const plans = store.createCollection({ name: 'Plans', fields: [text('title', 'Title'), text('body', 'Body'), { key: 'due', label: 'Due', type: 'date' }, { key: 'made_by', label: 'Made by', type: 'relation', target: crew },
    { key: 'whose', label: 'Whose', type: 'relation', target: ORGANIZATIONS }] }).id;
  store.updateFields(plans, [...store.getCollection(plans).fields, { key: 'after', label: 'After', type: 'relation', target: plans }]);
  const shifts = store.createCollection({ name: 'Shifts', fields: [text('name', 'Name'), { key: 'plan', label: 'Plan', type: 'relation', target: plans }] }).id;
  const add = (collection: string, records: Record<string, string>[]) => store.createRecords(collection, records, 'user').map(({ id }) => id);
  const [maple, birch] = add(crew, [{ name: 'Maple Oduya', skill: 'Blows amber glass.' }, { name: 'Birch Halloran', skill: 'Lays copper wiring.' }]) as [string, string];
  const [grant] = add(ledger, [{ name: 'Quillfeather grant', note: 'Paid in velvet.' }]) as [string];
  const { id: organization } = mind.profiles.organizations.create({ name: 'Fernlight Studio' });
  const [kiln] = add(plans, [{ title: 'Kiln repair', body: 'The door sticks.' }]) as [string];
  const [lantern] = add(plans, [{ title: 'Lantern workshop', body: 'Paper lanterns for the river evening.', due: '2020-02-03', made_by: few ? maple : `${maple},${birch}`, ...few ? {} : { whose: organization }, after: kiln }]) as [string];
  const [shift] = add(shifts, [{ name: 'Gannet harpoon shift', ...few ? {} : { plan: lantern } }]) as [string];
  if (filler) add(plans, Array.from({ length: filler }, (_, n) => ({ title: `Filler ${n}`, body: `Crate number ${n} stands in the hall. ${'Nothing else is known. '.repeat(12)}` })));
  const relationships = new RelationshipStore(db, store.links);
  relationships.create({ sourceId: lantern, targetId: grant, label: 'bankrolled' });
  relationships.create({ sourceId: lantern, targetId: kiln, label: 'waits for' });
  const limited: ChatScope = { kind: 'collections', ids: [plans] };
  const include = (chat: string, linked = true) => chats.update(chat, { linked });
  return { ...own, store, relationships, crew, ledger, plans, shifts, maple, birch, grant, organization, lantern, kiln, shift, limited, include };
}
/** What stays out for the plan about lanterns: two people, a grant, a shift and an organization. */
export const LEFT = ({ crew, ledger, shifts }: ReturnType<typeof limitedWorkshop>) => ({ [crew]: 2, [ledger]: 1, [shifts]: 1, [ORGANIZATIONS]: 1 });
