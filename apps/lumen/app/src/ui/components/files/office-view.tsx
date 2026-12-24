import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { officeQuery } from '../../chat-files';
import { useI18n } from '../../i18n';
import { TableView } from './table-view';
import { PlainView, useWordsView } from './words-view';
import { WordView } from './word-view';
import './files.css';
import './office.css';

/** A Word or Excel file, or an email or another document that is not saved yet. `words` is the text that was read out of it, for when nothing else can be shown. */
export function OfficeView({ from, words }: { from: Parameters<typeof officeQuery>[0]; words?: ReactNode }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery(officeQuery(from));
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 1_000); return () => clearTimeout(timer); }, []);
  if (error && words) return words;
  if (!data) {
    const heavy = error && 'code' in error && error.code === 'data_file_heavy';
    return <div className="file-stage"><p role="status">{error ? heavy ? errorMessage(error) : t('files.noShow') : slow && t('files.slow')}</p></div>;
  }
  if (data.kind === 'mail') return <Mail text={data.text} name={from.name} />;
  if (data.kind === 'words') return data.text ? <Written text={data.text} name={from.name} /> : <div className="file-stage"><p role="status">{t('files.noText')}</p></div>;
  if (data.kind === 'sheet') return <TableView table={data} name={from.name} />;
  // One that is not saved, or stays in its folder, has no button for a copy.
  return <WordView file={data} name={from.name} cut={t(from.file || from.address ? 'files.officeCutHere' : 'files.officeCut')} />;
}

const Mail = ({ text, name }: { text: string; name: string }) => useWordsView({ text, name, cut: false });
/** PowerPoint has a form of its own. The words of any other document stand as they are. */
const Written = ({ text, name }: { text: string; name: string }) => useWordsView({ text, name, cut: false }) ?? <PlainView text={text} name={name} />;
