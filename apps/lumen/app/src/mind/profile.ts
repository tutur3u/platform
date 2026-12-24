import type { Store } from '../db/store';
import type { Field, RecordData } from '../domain/fields';
import { ORGANIZATION_FIELDS, Organizations } from '../profile/organizations';
import { isOwn } from '../profile/types';
import { redactStoredText } from '../secrets/redact';
import { ME, PROFILES, type ProfileKind } from './types';

const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const long = (key: string, label: string): Field => ({ key, label, type: 'longtext' });

export const PROFILE_FIELDS: Field[] = [
  text('name', 'Name'), text('role', 'Role'), long('about', 'About'), long('goals', 'Goals'),
  long('focus', 'Current focus'), long('people', 'Important people'), long('preferences', 'Preferences'),
];
const FILLED = PROFILE_FIELDS.slice(1).map((field) => field.key);
/** Everything here is an organization of the person, and a link is only an id. */
const ABOUT = ORGANIZATION_FIELDS.filter(({ key, type }) => key !== 'relationship' && type !== 'relation');
/** Other organizations a prompt names, so a model can tell them apart. */
const OTHERS = 8;

const known = (fields: Field[], data: RecordData, max = 700) =>
  Object.fromEntries(fields.flatMap(({ key }) => data[key] ? [[key, redactStoredText(String(data[key])).slice(0, max)]] : []));

/**
 * What the person says about themselves, and the organization this project is about. The profile is an ordinary record, so
 * links, history, search and the graph treat it like any other. So is each organization. Clients and partners are records
 * a question finds like any other. They are never given here, where everything is the person's own.
 */
export class Profiles {
  readonly organizations: Organizations;
  constructor(private readonly store: Store) { this.organizations = new Organizations(store); }

  private record(kind: ProfileKind) {
    if (kind === 'organization') return this.organizations.here().current?.data ?? null;
    const row = this.store.db.query('SELECT data FROM records WHERE id = ? AND deleted = 0').get(ME) as { data: string } | null;
    return row && JSON.parse(row.data) as RecordData;
  }

  get(kind: ProfileKind): RecordData {
    return this.record(kind) ?? Object.fromEntries(PROFILE_FIELDS.map((field) => [field.key, null]));
  }

  /** The person's own profile, or the organization in use here, which is made when there is none. */
  save(kind: ProfileKind, input: unknown) {
    const { store } = this;
    if (kind === 'organization') {
      const { organizations, current, primary } = this.organizations.state();
      const data = input as RecordData;
      // A project that uses none still has them, so this never makes another one beside them.
      const id = current ?? primary ?? organizations.find(isOwn)?.id;
      return id ? this.organizations.save(id, data) : this.organizations.create({ ...data, name: String(data.name || 'My organization') });
    }
    const row = store.db.query('SELECT deleted, data FROM records WHERE id = ?').get(ME) as { deleted: number; data: string } | null;
    if (!store.listCollections().some((item) => item.id === PROFILES)) {
      // A deleted dataset keeps its id. Bring it back instead of making a second one.
      if (store.db.query('UPDATE collections SET deleted = 0 WHERE id = ?').run(PROFILES).changes === 0) {
        store.createCollection({ id: PROFILES, name: 'Profiles', icon: 'UserRound', fields: PROFILE_FIELDS });
      }
    }
    if (!row) store.importRecords(PROFILES, [{ name: 'Me' }], [ME]);
    else if (row.deleted) store.restoreRecord(ME, { name: 'Me' });
    return store.updateRecord(ME, { ...store.getRecord(ME).data, ...(input as RecordData) });
  }

  /** Percent of the personal profile that is filled in. */
  complete() {
    const data = this.record('me');
    return data ? Math.round(FILLED.filter((key) => String(data[key] ?? '').trim()).length / FILLED.length * 100) : 0;
  }

  goals() {
    return (['me', 'organization'] as const).flatMap((kind) => String(this.record(kind)?.goals ?? '').split('\n')
      .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((line) => line.length > 3)
      .slice(0, 12).map((goal) => ({ kind, goal })));
  }

  /** What the profiles are about, for ranking what to show first. */
  words() {
    return (['me', 'organization'] as const).map((kind) => {
      const data = this.record(kind);
      return data ? ['goals', 'focus', 'people', 'role'].map((key) => data[key] ?? '').join(' ') : '';
    }).join(' ');
  }

  /**
   * A bounded description for a model. The organization this project is about is described. The others are given by name,
   * the person's role and what they are working on, each apart, so a question about everything can cover them and nothing
   * said about one is taken for another. Contact details and keys are redacted like any stored text. With `only`, the
   * organizations a question names, the rest are left out, and with `may` every record it refuses.
   */
  context(only?: ReadonlySet<string>) { return this.background(only).text; }

  /** The same with the records it was written from. */
  background(only?: ReadonlySet<string>, may: (id: string) => boolean = () => true): { text: string; records: string[] } {
    const me = may(ME) ? this.record('me') : null;
    const here = this.organizations.here();
    const wanted = ({ id }: { id: string }) => (!only?.size || only.has(id)) && may(id);
    const current = here.current && wanted(here.current) ? here.current : null;
    const others = here.others.filter(wanted);
    const said = (fields: Field[], data: RecordData) => fields.slice(1).some(({ key }) => key !== 'status' && data[key]);
    const parts = [
      ...(me && said(PROFILE_FIELDS, me) ? [{ user: known(PROFILE_FIELDS, me) }] : []),
      ...(current && said(ABOUT, current.data) ? [{ organization: known(ABOUT, current.data) }] : []),
      ...(others.length ? [{ other_organizations_of_the_user: others.slice(0, OTHERS).map(({ data }) => known(ORGANIZATION_FIELDS.filter(({ key }) => key === 'name' || key === 'my_role' || key === 'focus'), data, 200)) }] : []),
    ];
    return { text: parts.map((line) => JSON.stringify(line)).join('\n'),
      records: [...(me ? [ME] : []), ...(current ? [current.id] : []), ...others.slice(0, OTHERS).map(({ id }) => id)] };
  }
}
