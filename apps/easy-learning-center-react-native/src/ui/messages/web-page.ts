import applicationIdentity from '../../../distribution/identity.json';

/**
 * YouTube plays a video only for a page that says who it is, and asks apps to
 * give their own identifier as an address.
 */
export const PLAYER_ORIGIN = `https://${applicationIdentity.baseId}`;
const PLAYER = 'https://www.youtube-nocookie.com/embed/';

export const youTubePage = (videoId: string) => `https://youtu.be/${videoId}`;
export const youTubePicture = (videoId: string) =>
  `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

const escaped = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const page = (zoom: number, body: string) => `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=${zoom}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body{margin:0;height:100%;background:#000}body{display:flex;align-items:center;justify-content:center}
video,iframe{width:100%;height:100%;border:0}img{max-width:100%;max-height:100%}</style>
</head><body>${body}</body></html>`;

/** The part after # shows the first picture instead of an empty box. */
export const videoPage = (url: string) =>
  page(
    1,
    `<video controls playsinline preload="metadata" src="${escaped(url)}#t=0.1"></video>`
  );

/** Two fingers zoom in on both platforms. */
export const imagePage = (url: string) =>
  page(5, `<img alt="" src="${escaped(url)}">`);

/** `videoId` was checked when the message was read. */
export const playerPage = (videoId: string) =>
  page(
    1,
    `<iframe src="${PLAYER}${videoId}?playsinline=1&amp;autoplay=1&amp;rel=0" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>`
  );

/** What the page itself may load; anything else would replace it. */
export const staysInPage = (url: string) =>
  url.startsWith('about:') ||
  url.replace(/\/$/, '') === PLAYER_ORIGIN ||
  url.startsWith(PLAYER);
