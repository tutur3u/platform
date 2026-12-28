/**
 * What Lumen can do with whole records. Once a card offers one of these, set it to true: everything a model is told about it
 * follows from here. Archiving is not in it, as a dataset can have a status "Archived", which a card can set like any choice.
 */
const CAN: { merge: boolean; move: boolean } = { merge: false, move: false };

/** What stands about merging in other rules: the words as long as it cannot be done, and nothing after that. */
export const untilMerging = (words: string) => CAN.merge ? '' : words;

const lacking = [...(CAN.merge ? [] : ['merge records']), ...(CAN.move ? [] : [`move ${CAN.merge ? 'records' : 'them'} to another dataset`])].join(' or ');
/**
 * Models answered "merge them" with a list of steps and asked the person to paste what Lumen has. A small model repeats the first
 * sentence word for word, so it has to be one a person can be told. It has to deny the card: without that, the same model
 * offered to merge on one, as the rule before promises cards for changes.
 */
export const CANNOT_YET = lacking ? [`${CAN.merge ? 'Moving' : 'Merging'} is different: Lumen cannot ${lacking} yet, and no card offers it. Only if asked for that, say so in one sentence${untilMerging(', after what the records show: which may be the same, what agrees and differs, or that there is only one and nothing to merge. A same name is no proof')}.`] : [];
