import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, Sparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { useId } from 'react';
import type { SetupField, SetupLeft as Left, SetupStep, SetupView } from '../../plan-setup/types';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';

/** The words for datasets and fields on a card. The names come with the card, so that nobody saves under one that this page still has from before. */
export function useSetupWords(names: SetupView['names'] = {}) {
  const { t, collectionName, optionLabel } = useI18n();
  const dataset = (id: string | undefined) => { const name = id && names[id]; return name ? collectionName({ id, name }) : t('setup.gone'); };
  /** "Choice: Open, Done", "Link to records: Contacts". */
  const kind = ({ type, options, target }: SetupField) => [t(`type.${type}`), options?.map((option) => optionLabel(undefined, option)).join(', ') ?? (target && dataset(target))].filter(Boolean).join(': ');
  /** What a step does, in the words before and after Save. */
  const line = (step: SetupStep, saved = false) => {
    const word = (key: Line, values: Record<string, string>) => t(saved ? `${key}Saved` : key, values);
    switch (step.do) {
      case 'type': return word('setup.newType', { name: step.label });
      case 'renameType': return word('setup.renameType', { from: step.from, to: step.to });
      case 'dataset': return word('setup.newDataset', { name: step.name });
      case 'renameDataset': return word('setup.renameDataset', { from: step.from, to: step.to });
      case 'archive': return word('setup.archive', { name: step.name });
      case 'field': return word('setup.newField', { name: step.field.label, dataset: dataset(step.collectionId) });
      case 'renameField': return word('setup.renameField', { from: step.from, to: step.to, dataset: dataset(step.collectionId) });
      case 'moveField': return word('setup.moveField', { name: step.label, after: step.afterLabel, dataset: dataset(step.collectionId) });
      case 'removeField': return word('setup.removeField', { name: step.label, dataset: dataset(step.collectionId) });
      case 'addChoices': return word('setup.addChoices', { names: step.options.join(', '), name: step.label, dataset: dataset(step.collectionId) });
      case 'retype': return word('setup.retype', { name: step.from.label, from: kind(step.from), to: kind(step.field), dataset: dataset(step.collectionId) });
      case 'removeChoices': return word('setup.removeChoices', { names: step.options.join(', '), name: step.label, dataset: dataset(step.collectionId) });
      case 'renameChoice': return word('setup.renameChoice', { from: step.from, to: step.to, name: step.label, dataset: dataset(step.collectionId) });
    }
  };
  /** How much a step touches. */
  const touches = (step: SetupStep, count: number) => step.do === 'renameType' ? t(counted('setup.connections', count), { n: count }) : step.do === 'archive' ? t(counted('setup.withEntries', count), { n: count })
    : step.do === 'removeField' ? t(counted('setup.hides', count), { n: count }) : t(counted('setup.changes', count), { n: count });
  /** One step in one line, for a label that is read out. */
  const said = (step: SetupStep) => [line(step), ...(step.do === 'dataset' ? [`${t(counted('setup.fields', step.fields.length), { n: step.fields.length })}: ${step.fields.map(({ label }) => label).join(', ')}`]
    : step.do === 'field' ? [kind(step.field)] : 'reverse' in step && step.reverse ? [t('setup.reverse', { name: step.reverse })] : [])].join(', ');
  return { dataset, kind, line, touches, said };
}
type Words = ReturnType<typeof useSetupWords>;
type Line = `setup.${'newType' | 'renameType' | 'newDataset' | 'renameDataset' | 'archive' | 'newField' | 'renameField' | 'moveField' | 'removeField' | 'addChoices' | 'renameChoice' | 'retype' | 'removeChoices'}`;

function Suggested({ saved }: { saved: boolean }) {
  const { t } = useI18n();
  return <Badge variant="outline" className="plan-suggested"><Sparkles aria-hidden="true" />{t(saved ? 'planCard.suggestedSaved' : 'setup.suggested')}</Badge>;
}

/** What becomes of the values in a field that changes. Those that do not fit are named, so that nobody loses one unseen. */
function Fits({ total, lost, examples, saved }: SetupView['fits'][string] & { saved: boolean }) {
  const { t } = useI18n();
  const more = lost - examples.length;
  if (saved) return <p className="plan-line change-small"><span>{t(counted('setup.emptied', lost), { n: lost })}</span></p>;
  if (!lost) return total > 0 && <p className="plan-line change-small"><span>{t(counted('setup.allFit', total), { n: total })}</span></p>;
  return (
    <>
      <p className="plan-line change-small"><span className="plan-warn">{t(counted('setup.lost', lost), { n: lost, total })}</span></p>
      <ul className="setup-fields change-small" aria-label={t('setup.lostList')}>
        {examples.map(({ id, title, value }) => <li key={id} className="plan-line"><span>{title || t('records.untitled')}</span><span className="change-label">{value}</span></li>)}
        {more > 0 && <li className="plan-line change-label">{t('setup.lostMore', { n: more })}</li>}
      </ul>
    </>
  );
}

/** What a step does: its line, and below it the fields, the type, the other direction or how much it touches. */
function Made({ step, words, saved, count, fits }: { step: SetupStep; words: Words; saved: boolean; count?: number; fits?: SetupView['fits'][string] }) {
  const { t } = useI18n();
  return (
    <>
      <p className="plan-line"><span>{words.line(step, saved)}</span>{'suggested' in step && step.suggested && <Suggested saved={saved} />}</p>
      {'reverse' in step && step.reverse && <p className="plan-line change-small"><span>{t('setup.reverse', { name: step.reverse })}</span></p>}
      {step.do === 'field' && <p className="plan-line change-small"><span>{words.kind(step.field)}</span>{step.field.suggested && <Suggested saved={saved} />}</p>}
      {count !== undefined && <p className="plan-line change-small"><span>{words.touches(step, count)}</span></p>}
      {fits && <Fits {...fits} saved={saved} />}
      {step.do === 'dataset' && (
        <ul className="setup-fields" aria-label={t('setup.fieldsOf', { name: step.name })}>
          {step.fields.map((field, index) => (
            <li key={field.label} className="plan-line">
              <span>{field.label}</span><span className="change-label">{words.kind(field)}{index === 0 && `, ${t('setup.first')}`}</span>{field.suggested && <Suggested saved={saved} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The changes to datasets on a card, each with a box as long as nothing is saved. */
export function SetupSteps({ setup, words, open, busy, chosen, onPick }: { setup: SetupView; words: Words; open: boolean; busy: boolean; chosen: readonly string[]; onPick: (step: string, on: boolean) => void }) {
  const { t } = useI18n();
  const id = useId();
  const navigate = useNavigate();
  return setup.steps.map((step) => {
    const late = open && setup.late.includes(step.id);
    const takes = setup.takes.includes(step.id);
    const made = setup.made[step.id];
    return (
      <li key={step.id} className="plan-group">
        <div className="plan-step" data-late={late || undefined}>
          {open && <Checkbox id={`${id}-${step.id}`} aria-label={words.said(step)} checked={chosen.includes(step.id)} disabled={busy || late} onCheckedChange={(on) => onPick(step.id, on === true)} />}
          <div className="change-text">
            <Made step={step} words={words} saved={!open} count={setup.counts[step.id]} fits={setup.fits[step.id]} />
            {open && (late || takes || step.unsure) && <div className="plan-notes change-small"><span className="plan-warn">{t(late ? 'setup.late' : takes ? 'setup.takes' : 'planCard.unsure')}</span></div>}
            {!open && made && <Button type="button" size="sm" variant="ghost" className="setup-open" onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: made } })}>{t('setup.open', { name: words.dataset(made) })}<ArrowRight aria-hidden="true" /></Button>}
          </div>
        </div>
      </li>
    );
  });
}

/** One thing that was asked for and is not on the card. */
export function SetupLeft({ left: { reason, collectionId, label }, words }: { left: Left; words: Words }) {
  const { t } = useI18n();
  const names = [...(collectionId ? [words.dataset(collectionId)] : []), ...(label ? [label] : [])].join(', ');
  return <li>{names && <strong>{names}: </strong>}{t(`setup.left.${reason}`)}</li>;
}
