import { CANVAS_FILES } from './place';
import { Excalidraw, MainMenu } from '@excalidraw/excalidraw';
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  UIOptions,
} from '@excalidraw/excalidraw/types';
import { toast } from '@tuturuuu/ui/sonner';
import {
  type DragEvent,
  type KeyboardEvent,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useI18n } from '../../i18n';
import {
  type Board,
  type BoardElement,
  boardMark,
  takeBoard,
  webLink,
} from '../../office/forms';
import type { EditorProps } from '../../office/item-page';

/** Pictures wait for the encrypted files. The app itself saves the board, so no file leaves from here. */
const OPTIONS: Partial<UIOptions> = {
  tools: { image: false },
  canvasActions: {
    export: false,
    loadScene: false,
    saveToActiveFile: false,
    saveAsImage: false,
    toggleTheme: false,
    // Its shortcut works without the menu. The types leave this name out.
    ...({ saveFileToDisk: false } as object),
  },
};
const LIBRARY = 'application/vnd.excalidrawlib+json';

/** The canvas would open an empty window first and then send it to the address. The app opens addresses only. */
function openLink({ link }: { link: string | null }, event: Event) {
  event.preventDefault();
  const address = webLink(link);
  if (address) window.open(address, '_blank', 'noopener,noreferrer');
}

const isPicture = ({ type, isDeleted }: BoardElement) =>
  type === 'image' && !isDeleted;

const root = document.documentElement;
function watchMode(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(root, {
    attributes: true,
    attributeFilter: ['class', 'data-theme'],
  });
  return () => observer.disconnect();
}
const mode = () => (root.classList.contains('dark') ? 'dark' : 'light');

export default function Canvas({ initial, onDraft }: EditorProps<Board>) {
  const { language, t } = useI18n();
  const theme = useSyncExternalStore(watchMode, mode);
  const [data] = useState(
    () =>
      ({
        elements: structuredClone(initial.elements),
        appState: {
          viewBackgroundColor: initial.background,
          gridSize: initial.grid ?? undefined,
        },
        scrollToContent: true,
      }) as unknown as ExcalidrawInitialDataState
  );
  const last = useRef<string>(undefined);
  const api = useRef<ExcalidrawImperativeAPI>(undefined);
  const [known] = useState(
    () => new Set(initial.elements.filter(isPicture).map(({ id }) => id))
  );
  const changed = useCallback(
    (
      elements: readonly BoardElement[],
      {
        viewBackgroundColor: background,
        gridSize,
      }: { viewBackgroundColor: string; gridSize: number | null }
    ) => {
      // Pasted shapes, and diagrams made from text, can bring pictures. They would be gone when the board is opened again.
      const isLost = (one: BoardElement) =>
        isPicture(one) && !known.has(one.id);
      if (api.current && elements.some(isLost)) {
        toast.error(t('whiteboards.noFiles'));
        return api.current.updateScene({
          elements: elements.filter((one) => !isLost(one)) as never,
        });
      }
      const grid = gridSize ?? null;
      const mark = boardMark(elements, background, grid);
      // It also reports each move of the pointer. And the first report is the board as it was opened.
      if (last.current !== undefined && mark !== last.current)
        onDraft(takeBoard(elements, background, grid));
      last.current = mark;
    },
    [onDraft, known, t]
  );
  // The canvas would put a board from a file in the place of this one.
  const drop = (event: DragEvent) => {
    const { types } = event.dataTransfer;
    if (!types.includes('Files') && !types.includes(LIBRARY)) return;
    event.preventDefault();
    event.stopPropagation();
    toast.error(t('whiteboards.noFiles'));
  };
  // "Save as" means nothing here, and the canvas would take it for its colour picker.
  const press = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey) return;
    if (event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <>
      <link
        rel="stylesheet"
        href={`${CANVAS_FILES}index.css`}
        precedence="default"
      />
      {/* A web page inside a board needs a frame, which the app's own pages don't allow. The canvas's own library, and its
          diagrams from text below the laser, keep things outside the encrypted store or lose them. */}
      <div
        className="h-full [&_.sidebar-trigger]:hidden! [&_.sidebar-triggers]:hidden! [&_[data-testid=addToLibrary]]:hidden! [&_[data-testid=toolbar-embeddable]]:hidden! [&_[data-testid=toolbar-laser]~*]:hidden!"
        onDropCapture={drop}
        onKeyDownCapture={press}
      >
        <Excalidraw
          initialData={data}
          onChange={changed}
          excalidrawAPI={(it) => {
            api.current = it;
          }}
          theme={theme}
          langCode={language === 'vi' ? 'vi-VN' : 'en'}
          UIOptions={OPTIONS}
          aiEnabled={false}
          validateEmbeddable={false}
          onLinkOpen={openLink}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.DefaultItems.Help />
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
        </Excalidraw>
      </div>
    </>
  );
}
