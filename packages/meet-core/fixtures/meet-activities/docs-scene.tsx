import type { MeetingDocumentTab } from '@tuturuuu/internal-api/meet-call';
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  Y,
} from '@tuturuuu/realtime/documents';
import { RichTextEditor } from '@tuturuuu/ui/text-editor/editor';
import {
  ToolbarLabelsProvider,
  toolbarLabelsFrom,
} from '@tuturuuu/ui/text-editor/toolbar-labels';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { DocumentAssist } from '../../src/features/call/components/document-assist';
import { DocumentLoadState } from '../../src/features/call/components/document-load-state';
import { DocumentPresence } from '../../src/features/call/components/document-presence';
import { DocumentStatus } from '../../src/features/call/components/document-status';
import { DocumentTabs } from '../../src/features/call/components/document-tabs';

// Real in-meeting document components with QA data and a local Yjs peer in
// place of the room transport. `state` picks ready, connecting, offline,
// unsaved or error (with `status` and `code`); `width` sizes the pane.
const FIELD = 'prosemirror';
const TABS: MeetingDocumentTab[] = [
  {
    id: 'primary',
    kind: 'doc',
    title: 'Workshop Prep',
    createdBy: 'u-qa-1',
  },
  { id: 'notes', kind: 'notes', title: null, createdBy: 'u-qa-1' },
  { id: 'rubric', kind: 'rubric', title: 'QA rubric', createdBy: 'u-qa-2' },
] as unknown as MeetingDocumentTab[];
const PEERS = [
  { id: 'u-qa-2', name: 'QA Tester 2', color: '#e11d48' },
  { id: 'u-qa-3', name: 'QA Tester 3', color: '#2563eb' },
];

function seed() {
  const doc = new Y.Doc();
  const blocks = [
    ['heading', 'Workshop prep'],
    ['paragraph', 'Agenda for the QA session, 45 minutes.'],
    ['paragraph', 'Warm-up: share one goal for the week.'],
    ['paragraph', 'Main task: review the sample lesson in pairs.'],
  ] as const;
  doc.getXmlFragment(FIELD).insert(
    0,
    blocks.map(([type, text]) => {
      const node = new Y.XmlElement(type);
      if (type === 'heading') node.setAttribute('level', '1');
      node.insert(0, [new Y.XmlText(text)]);
      return node;
    })
  );
  return doc;
}

function usePeers() {
  return useMemo(() => {
    const doc = seed();
    const awareness = new Awareness(doc);
    awareness.setLocalStateField('user', {
      id: 'u-qa-1',
      name: 'QA Tester 1',
      color: '#16a34a',
    });
    const state = Y.encodeStateAsUpdate(doc);
    const sync = () => {
      for (const [index, user] of PEERS.entries()) {
        const remoteDoc = new Y.Doc();
        Y.applyUpdate(remoteDoc, state);
        const remote = new Awareness(remoteDoc);
        const text = (
          remoteDoc.getXmlFragment(FIELD).get(index + 1) as Y.XmlElement
        ).get(0) as Y.XmlText;
        const cursor = Y.relativePositionToJSON(
          Y.createRelativePositionFromTypeIndex(text, 6 + index * 4)
        );
        remote.setLocalState({
          user,
          cursor: { anchor: cursor, head: cursor },
        });
        applyAwarenessUpdate(
          awareness,
          encodeAwarenessUpdate(remote, [remote.clientID]),
          'fixture'
        );
      }
    };
    return { doc, awareness, sync };
  }, []);
}

export function DocsScene({ params }: { params: URLSearchParams }) {
  const t = useTranslations('meet.collaboration');
  const toolbarLabels = useMemo(
    () => toolbarLabelsFrom((key) => t(`toolbar.${key}`)),
    [t]
  );
  const state = params.get('state') ?? 'ready';
  const width = params.get('width') ?? '460';
  const peers = usePeers();
  const [active, setActive] = useState('primary');
  useEffect(() => {
    peers.sync();
    const timer = window.setInterval(peers.sync, 10_000);
    return () => window.clearInterval(timer);
  }, [peers]);
  const error =
    state === 'error'
      ? new InternalApiError(
          'fixture',
          Number(params.get('status') ?? 503),
          params.get('code') ?? undefined
        )
      : null;
  const connected = state !== 'offline';
  return (
    <div className="flex h-dvh justify-center bg-muted/40 p-4">
      <section
        data-testid="docs-pane"
        style={{ width: width === 'full' ? '100%' : `${width}px` }}
        className="flex h-full min-h-0 max-w-full flex-col overflow-hidden rounded-xl border bg-background"
      >
        <DocumentTabs
          tabs={TABS}
          activeTabId={active}
          canCreate
          canClose={() => true}
          pending={false}
          onSelect={setActive}
          onCreate={() => {}}
          onRename={() => {}}
          onClose={() => {}}
        />
        <div className="min-h-0 flex-1">
          {state === 'connecting' || error ? (
            <DocumentLoadState
              error={error}
              isFetching={false}
              onRetry={() => {}}
              onRequestAccess={async () => {}}
            />
          ) : (
            <div className="h-full min-h-0 overflow-auto">
              <ToolbarLabelsProvider labels={toolbarLabels} slashCommands>
                <RichTextEditor
                  className="rounded-none! border-0! px-6 pb-12 outline-none sm:px-8"
                  fillHeight
                  content={null}
                  allowCollaboration
                  yjsDoc={peers.doc}
                  yjsProvider={{ awareness: peers.awareness }}
                  collaborationUser={{
                    id: 'u-qa-1',
                    name: 'QA Tester 1',
                    color: '#16a34a',
                  }}
                  toolbarToolsLabel={t('tools')}
                  writePlaceholder="Write together…"
                  toolbarLeadingContent={
                    <div className="flex items-center gap-2">
                      <DocumentStatus
                        connected={connected}
                        checkpoint={state === 'unsaved' ? 'unsaved' : 'saved'}
                        compact
                      />
                      <DocumentPresence
                        awareness={peers.awareness}
                        connected={connected}
                        showPeople={false}
                      />
                      <DocumentAssist
                        meetingId="qa-meeting"
                        tabId={active}
                        awareness={peers.awareness}
                        editor={() => null}
                        onInserted={() => {}}
                      />
                    </div>
                  }
                />
              </ToolbarLabelsProvider>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
