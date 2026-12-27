import './chat-opening.css';

/** The first message of a reply, before anything was read. Plain words only: it never becomes links, images or HTML. */
export function ChatOpening({ text }: { text?: string }) {
  return text ? <p className="chat-bubble chat-opening">{text}</p> : null;
}

/** The same while the answer is still on its way. A screen reader says it when it comes. */
export function LiveOpening({ text }: { text?: string }) {
  return <div role="status" className="chat-opening-place"><ChatOpening text={text} /></div>;
}
