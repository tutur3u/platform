import type { FieldType } from '../domain/fields';

/** The most steps of this kind on one card. */
export const SETUP = { steps: 10 } as const;

/** A field as the card shows it, before it is there. */
export interface SetupField {
  label: string;
  type: FieldType;
  options?: string[];
  /** For a link: the dataset it links to. */
  target?: string;
  /** The person did not say this field, or not these choices. */
  suggested?: true;
}

/** A change to datasets instead of records. `id` is only unique on its card. */
export type SetupStep = { id: string; /** The message does not clearly name it, so nobody has chosen it yet. */ unsure?: true } & (
  | { do: 'dataset'; name: string; /** The name is not the person's own. */ suggested?: true; fields: SetupField[] }
  | { do: 'field'; collectionId: string; field: SetupField }
  /** A kind of connection between records, and how it reads from the other end. */
  | { do: 'type'; label: string; reverse?: string; suggested?: true }
  | { do: 'renameType'; from: string; to: string; reverse?: string; suggested?: true }
  | { do: 'renameDataset'; collectionId: string; from: string; to: string; suggested?: true }
  /** The dataset goes away with its entries until somebody takes it back. */
  | { do: 'archive'; collectionId: string; name: string }
  | { do: 'renameField'; collectionId: string; key: string; from: string; to: string; suggested?: true }
  | { do: 'moveField'; collectionId: string; key: string; label: string; after: string; afterLabel: string }
  | { do: 'removeField'; collectionId: string; key: string; label: string }
  | { do: 'addChoices'; collectionId: string; key: string; label: string; options: string[]; suggested?: true }
  | { do: 'renameChoice'; collectionId: string; key: string; label: string; from: string; to: string; suggested?: true }
  /** Another type for a field that is there. `field` is how it is then. */
  | { do: 'retype'; collectionId: string; key: string; from: SetupField; field: SetupField }
  | { do: 'removeChoices'; collectionId: string; key: string; label: string; options: string[] }
);

/** Why something that was asked for is not on the card. */
export type SetupReason =
  /** No dataset of this chat has the name. */
  | 'dataset'
  /** A built-in dataset keeps its name and the fields it has. */
  | 'keeps'
  /** There is a dataset of this name. */
  | 'exists'
  /** There is such a kind of connection. */
  | 'type'
  /** No connection is called that. */
  | 'noType'
  /** It has this field. */
  | 'there'
  /** It has no such field. */
  | 'field'
  /** The first field names each entry, so it stays where it is. */
  | 'first'
  /** The field has no such choice, or has no choices. */
  | 'choice'
  /** The entries say too many different things to make a choice of each. */
  | 'choices'
  /** It is so already. */
  | 'same'
  /** This chat is limited to some datasets or records. */
  | 'scope'
  | 'refused'
  | 'limit'
  /** What the message asks for besides. */
  | 'rest';
export interface SetupLeft { reason: SetupReason; collectionId?: string; /** Only words of the message, or of the dataset itself. */ label?: string }

/** What is kept with the card. */
export interface SetupPlan { steps: SetupStep[]; left: SetupLeft[] }
/** What the card shows of it. */
export interface SetupView extends SetupPlan {
  /** What Save has to say back for each step, so that it writes only what was on screen. */
  seen: Record<string, string>;
  late: string[];
  /** The names of the datasets on the card, by id, from the same moment as `seen`. */
  names: Record<string, string>;
  /** Steps that take something away. The card never chooses them by itself. */
  takes: string[];
  /** How many connections or entries a step touches. */
  counts: Record<string, number>;
  /** For a step that writes the values of a field in another way: how many there are, and which do not fit. Once saved only how many were emptied. */
  fits: Record<string, { total: number; lost: number; examples: { id: string; title: string; value: string }[] }>;
  /** Once saved: the dataset of each step, while it is there. */
  made: Record<string, string>;
}
