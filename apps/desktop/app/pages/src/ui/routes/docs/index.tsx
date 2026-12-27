import type { Editor as TextEditor } from '@tiptap/react';
import { FileText } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef } from 'react';
import type { ColumnProps } from '../../app/pages';
import { FormattedText, toStored } from '../../components/formatted-text';
import { fromMarkdown } from '../../components/formatted-text/markdown';
import { useI18n } from '../../i18n';
import type { ItemApp } from '../../office/calls';
import { type EditorProps, ItemPage } from '../../office/item-page';
import { DocsList } from './docs-column';
import { DocsSide } from './docs-side';
import { SavePage } from './save-page';
import {
  docMark,
  type DocText,
  isDocBlank,
  newDoc,
  openDoc,
  written,
} from './text';

const DOCS: ItemApp<DocText> = {
  app: 'docs',
  kind: 'doc',
  list: 'docs',
  longestTitle: 255,
  open: openDoc,
  write: (text) => text.json(),
  same: (a, b) => a === b,
  mark: docMark,
  isBlank: isDocBlank,
};

export const DocsColumn = (props: ColumnProps) => (
  <DocsList of={DOCS} {...props} />
);
export const DocsView = () => (
  <DocsSide of={DOCS}>
    <ItemPage
      of={DOCS}
      icon={FileText}
      editor={Editor}
      blank={newDoc}
      tools={SavePage}
    />
  </DocsSide>
);

function Editor({ initial, onDraft }: EditorProps<DocText>) {
  const { t } = useI18n();
  const editor = useRef<TextEditor>(null);
  return (
    <div className="h-full overflow-y-auto px-4">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col">
        {initial.page && (
          <FormattedText
            page={initial.page}
            label={t('docs.text')}
            placeholder={t('docs.write')}
            editorRef={editor}
            onWrite={(read) => {
              // The state of this moment. Later letters make another one, and never change what is being saved.
              const doc = editor.current?.state.doc;
              onDraft(
                written(() =>
                  JSON.stringify(doc ? toStored(doc.toJSON()) : read())
                )
              );
            }}
            readText={fromMarkdown}
            onFile={() => toast(t('text.noFiles'))}
          />
        )}
      </div>
    </div>
  );
}
