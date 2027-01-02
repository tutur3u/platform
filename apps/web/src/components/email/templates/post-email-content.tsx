import {
  type MessageBlock,
  type MessageContent,
  type MessageInline,
  youTubeLink,
} from '@tuturuuu/users-core/lib/message-content';
import type { CSSProperties, ReactNode } from 'react';

/** The column of the email is 448 px wide with 24 px on each side. */
const WIDTH = 400;
const line: CSSProperties = { margin: '8px 0', whiteSpace: 'pre-line' };
const picture: CSSProperties = {
  borderRadius: 6,
  display: 'block',
  height: 'auto',
  maxWidth: '100%',
};
const link: CSSProperties = { color: '#1d4ed8', textDecoration: 'underline' };

export type PostEmailWords = { image: string; video: string };

function inline(node: MessageInline, key: number): ReactNode {
  if (node.type === 'hardBreak') return <br key={key} />;
  return (
    <span key={key}>
      {(node.marks ?? []).reduce<ReactNode>((inner, mark) => {
        switch (mark.type) {
          case 'bold':
            return <strong>{inner}</strong>;
          case 'italic':
            return <em>{inner}</em>;
          case 'underline':
            return <u>{inner}</u>;
          case 'link':
            return (
              <a href={mark.attrs.href} style={link}>
                {inner}
              </a>
            );
        }
      }, node.text)}
    </span>
  );
}

function Block({
  mediaUrl,
  node,
  words,
}: {
  mediaUrl: (mediaId: string) => string;
  node: MessageBlock;
  words: PostEmailWords;
}) {
  switch (node.type) {
    case 'paragraph':
      return (
        <div style={line}>
          {node.content ? node.content.map(inline) : <>&nbsp;</>}
        </div>
      );
    case 'heading':
      return (
        <div style={{ ...line, fontSize: 16, fontWeight: 600 }}>
          {node.content?.map(inline)}
        </div>
      );
    case 'bulletList':
    case 'orderedList': {
      const items = node.content.map((item, index) => (
        <li key={index}>
          {item.content.map((child, row) => (
            <Block key={row} mediaUrl={mediaUrl} node={child} words={words} />
          ))}
        </li>
      ));
      const style = { margin: '8px 0', paddingLeft: 24 };
      return node.type === 'bulletList' ? (
        <ul style={{ ...style, listStyleType: 'disc' }}>{items}</ul>
      ) : (
        <ol
          start={node.attrs.start}
          style={{ ...style, listStyleType: 'decimal' }}
        >
          {items}
        </ol>
      );
    }
    case 'media': {
      const url = mediaUrl(node.attrs.mediaId);
      // Mail apps do not play video, so it opens in the browser.
      return node.attrs.kind === 'video' ? (
        <div style={line}>
          <a href={url} style={link}>
            {words.video}
          </a>
        </div>
      ) : (
        <div style={{ margin: '12px 0' }}>
          <a href={url}>
            <img
              alt={words.image}
              src={url}
              style={picture}
              width={Math.min(WIDTH, node.attrs.width)}
            />
          </a>
        </div>
      );
    }
    case 'youtube': {
      const url = youTubeLink(node.attrs.videoId);
      return (
        <div style={{ margin: '12px 0' }}>
          <a href={url} style={link}>
            <img
              alt=""
              src={`https://i.ytimg.com/vi/${node.attrs.videoId}/hqdefault.jpg`}
              style={picture}
              width={WIDTH}
            />
            {words.video}
          </a>
        </div>
      );
    }
  }
}

/** The formatted text of a class post, in markup mail apps can show. */
export function PostEmailContent({
  content,
  mediaUrl,
  words,
}: {
  content: MessageContent;
  mediaUrl: (mediaId: string) => string;
  words: PostEmailWords;
}) {
  return (
    <div className="text-sm">
      {content.content.map((node, index) => (
        <Block key={index} mediaUrl={mediaUrl} node={node} words={words} />
      ))}
    </div>
  );
}
