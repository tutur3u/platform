'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';

const PHONE_BAR_QUERY = '(max-width: 767px)';
// The wide bar needs 48 root ems: 768 px at normal text size. Large text or
// zoom grows the root em, so the phone layout reaches wider windows too.
const WIDE_BAR_EMS = 48;
// Below 20 root ems (320 px at normal text size) the phone row tightens its
// padding, so Mic, More and Leave fit with large text.
const TIGHT_BAR_EMS = 20;
const rootEm = () =>
  Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
// The layout viewport, as width media queries see it. Pinch zoom shrinks
// `innerWidth` in some browsers but leaves this width alone.
const layoutWidth = () =>
  document.documentElement.clientWidth || window.innerWidth;
const subscribeWidth = (onChange: () => void) => {
  const query = window.matchMedia?.(PHONE_BAR_QUERY);
  query?.addEventListener('change', onChange);
  window.addEventListener('resize', onChange);
  return () => {
    query?.removeEventListener('change', onChange);
    window.removeEventListener('resize', onChange);
  };
};
const readPhoneBar = () =>
  (window.matchMedia?.(PHONE_BAR_QUERY).matches ?? false) ||
  layoutWidth() / rootEm() < WIDE_BAR_EMS;
const readTightBar = () => layoutWidth() / rootEm() < TIGHT_BAR_EMS;

/**
 * True where the call uses its phone layout: below 48 root ems (`md` at
 * normal text size). Five controls sit in the bottom bar and a slim header
 * holds the title, status and Chat and People.
 */
export function usePhoneCallBar() {
  return useSyncExternalStore(subscribeWidth, readPhoneBar, () => false);
}

/**
 * True below 20 root ems, where the phone row tightens its padding. At normal
 * text size that is only under 320 px.
 */
export function useTightPhoneBar() {
  return useSyncExternalStore(subscribeWidth, readTightBar, () => false);
}

type Slot = {
  node: HTMLElement | null;
  set: (node: HTMLElement | null) => void;
};

const PhoneHeaderSlot = createContext<Slot | null>(null);
/** True inside the phone header, so the status cluster shows the title. */
const InPhoneHeader = createContext(false);

/** Holds the phone header's slot for the call frame. */
export function CallPhoneHeaderProvider({ children }: { children: ReactNode }) {
  const [node, set] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ node, set }), [node]);
  return (
    <PhoneHeaderSlot.Provider value={value}>
      {children}
    </PhoneHeaderSlot.Provider>
  );
}

/**
 * The phone header's place at the top of the call frame. It is empty, and
 * takes no room, until the call bar fills it in the phone layout.
 */
export function CallPhoneHeaderSlot() {
  const slot = useContext(PhoneHeaderSlot);
  if (!slot) return null;
  return (
    <header
      className="shrink-0 border-b has-[>div:empty]:hidden"
      data-slot="call-phone-header"
    >
      <div
        className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5"
        ref={slot.set}
      />
    </header>
  );
}

/** True when the phone header has a slot to fill on this screen. */
export function usePhoneCallHeader() {
  const slot = useContext(PhoneHeaderSlot);
  const phone = usePhoneCallBar();
  return phone && !!slot?.node;
}

/**
 * Renders the phone header's content into its slot: the status cluster (with
 * the title) on the leading side and the controls on the trailing side. With
 * large text the controls stop growing before they outgrow the screen, and
 * move below the title when both no longer fit on one line.
 */
export function CallPhoneHeaderContent({
  status,
  controls,
}: {
  status: ReactNode;
  controls: ReactNode;
}) {
  const slot = useContext(PhoneHeaderSlot);
  if (!slot?.node) return null;
  return createPortal(
    <InPhoneHeader.Provider value>
      {status}
      <div
        className="ms-auto flex shrink-0 items-center gap-2"
        data-slot="call-phone-header-controls"
      >
        {controls}
      </div>
    </InPhoneHeader.Provider>,
    slot.node
  );
}

/** True inside the phone header. */
export function useInPhoneHeader() {
  return useContext(InPhoneHeader);
}

/** Tells the status cluster whether it sits in the phone header. */
export function InPhoneHeaderScope({
  value,
  children,
}: {
  value: boolean;
  children: ReactNode;
}) {
  return (
    <InPhoneHeader.Provider value={value}>{children}</InPhoneHeader.Provider>
  );
}

/**
 * A detached node to portal into, which `MovableMount` places in the page.
 * Its React subtree stays mounted while the node moves between the call bar
 * and the phone header, so dialogs, consent prompts and live sessions inside
 * keep their state when the layout changes.
 */
export function useMovableNode() {
  const [node, setNode] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = document.createElement('div');
    element.className = 'contents';
    setNode(element);
  }, []);
  return node;
}

/** Where a `useMovableNode` node sits in the current layout. */
export function MovableMount({ node }: { node: HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host || !node) return;
    host.appendChild(node);
    return () => {
      if (node.parentNode === host) host.removeChild(node);
    };
  }, [node]);
  return <div className="contents" ref={ref} />;
}
