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
const subscribePhoneBar = (onChange: () => void) => {
  const query = window.matchMedia?.(PHONE_BAR_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
};
const readPhoneBar = () =>
  window.matchMedia?.(PHONE_BAR_QUERY).matches ?? false;

/**
 * True below `md`, where the call uses its phone layout: five controls in the
 * bottom bar and a slim header for the title, status and Chat and People.
 */
export function usePhoneCallBar() {
  return useSyncExternalStore(subscribePhoneBar, readPhoneBar, () => false);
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
 * takes no room, until the call bar fills it below `md`.
 */
export function CallPhoneHeaderSlot() {
  const slot = useContext(PhoneHeaderSlot);
  if (!slot) return null;
  return (
    <header
      ref={slot.set}
      className="flex shrink-0 items-center gap-2 border-b px-[max(0.5rem,env(safe-area-inset-left))] pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 empty:hidden md:hidden"
      data-slot="call-phone-header"
    />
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
 * the title) on the leading side and one pill of controls on the trailing
 * side.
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
        className="flex shrink-0 items-center gap-1 rounded-full border border-border bg-card p-0.5"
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
