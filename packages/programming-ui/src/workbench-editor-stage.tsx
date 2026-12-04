'use client';
import { MousePointer2 } from '@tuturuuu/icons';
import type {
  CollaborationPresence,
  ProgrammingCollaborationClient,
} from '@tuturuuu/realtime';
import { replaceProgrammingText } from '@tuturuuu/realtime';
import type { ProgrammingMiraPresence } from '@tuturuuu/realtime/meet';
import type * as Y from 'yjs';
import type { EditorSelectionHandle } from './format/selection';
import { ProgrammingEditor } from './programming-editor';

const REMOTE_STYLES = `.programming-remote-selection{background:color-mix(in srgb,var(--primary) 20%,transparent)}.programming-remote-caret{border-left:2px solid var(--primary)}.programming-remote-label{background:var(--primary);color:var(--primary-foreground);font-size:10px;border-radius:3px}`;

/** The editor fills whatever space the workbench leaves it; remote pointers float above. */
export function WorkbenchEditorStage({
  roomKey,
  file,
  language,
  editable,
  client,
  presence,
  actorId,
  mira,
  jump,
  onSelection,
  onRunShortcut,
  onFormatShortcut,
  onEditor,
  scriptDiagnostics,
  fontSize,
  shareCursor = true,
}: {
  roomKey: string;
  file: { path: string; content: string } | undefined;
  language: string;
  editable: boolean;
  client: ProgrammingCollaborationClient;
  presence: CollaborationPresence[];
  actorId: string | undefined;
  mira?: ProgrammingMiraPresence;
  jump?: { line: number; request: number };
  onSelection?: (
    selection: NonNullable<CollaborationPresence['selection']>
  ) => void;
  onRunShortcut?: () => void;
  onFormatShortcut?: () => void;
  onEditor?: (handle: EditorSelectionHandle | null) => void;
  scriptDiagnostics?: boolean;
  fontSize?: number;
  /** View-only participants keep their pointer to themselves. */
  shareCursor?: boolean;
}) {
  const others = presence.filter((person) => person.userId !== actorId);
  const ratio = (value: number, min: number, size: number) =>
    Math.max(0, Math.min(1, (value - min) / size));
  return (
    <div
      className="relative min-h-40 min-w-0 flex-1"
      onPointerMove={(event) => {
        if (!shareCursor) return;
        const box = event.currentTarget.getBoundingClientRect();
        client.presence({
          file: file?.path ?? null,
          pointer: {
            x: ratio(event.clientX, box.left, box.width),
            y: ratio(event.clientY, box.top, box.height),
          },
        });
      }}
      onPointerLeave={() =>
        client.presence({ file: file?.path ?? null, pointer: null })
      }
    >
      <style>{REMOTE_STYLES}</style>
      {file && (
        <ProgrammingEditor
          path={`${roomKey}/${file.path}`}
          language={language}
          value={file.content}
          readOnly={!editable}
          onRunShortcut={onRunShortcut}
          onFormatShortcut={onFormatShortcut}
          onEditor={onEditor}
          scriptDiagnostics={scriptDiagnostics}
          fontSize={fontSize}
          mira={mira}
          jump={jump}
          onChange={(value) => {
            const text = client.doc.getMap<Y.Text>('files').get(file.path);
            if (text) replaceProgrammingText(text, value);
          }}
          presence={others.map((person) => ({
            ...person,
            file: person.file ? `${roomKey}/${person.file}` : null,
          }))}
          onSelection={(selection) => {
            onSelection?.(selection);
            client.presence(
              shareCursor ? { file: file.path, selection } : { file: file.path }
            );
          }}
          onCursor={(line, column) =>
            client.presence(
              shareCursor
                ? { file: file.path, cursor: { line, column } }
                : { file: file.path }
            )
          }
        />
      )}
      {others
        .filter((person) => person.pointer && person.file === file?.path)
        .map((person) => (
          <div
            key={person.connectionId}
            className="pointer-events-none absolute z-20 flex items-center gap-1 text-primary text-xs"
            style={{
              left: `${person.pointer!.x * 100}%`,
              top: `${person.pointer!.y * 100}%`,
            }}
          >
            <MousePointer2 className="size-4" />
            {person.displayName}
          </div>
        ))}
    </div>
  );
}
