// Styles for the composed store images. The page script sets every pixel
// size; the sizes here are in `em` of the element the script sizes.
import { CHROME_CSS } from './device-chrome.mjs';
import { COLORS } from './template-layout.mjs';

export const FONT_CSS_URL =
  'https://fonts.googleapis.com/css2?family=Nunito:wght@800;900&display=block';

export const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden;background:${COLORS.field}}
body{position:relative;font-family:Nunito,ui-rounded,system-ui,sans-serif;color:${COLORS.ink};-webkit-font-smoothing:antialiased}
.wave{position:absolute;background:${COLORS.wave}}
.artwork{position:absolute;inset:0;overflow:hidden;background:linear-gradient(180deg,var(--calm) 0%,var(--fill) 100%)}
/* One soft light behind the device, the same on every frame. */
.artwork::before{content:'';position:absolute;left:50%;top:30%;width:140%;aspect-ratio:1;transform:translateX(-50%);border-radius:50%;background:radial-gradient(closest-side,rgba(255,251,250,.7),rgba(255,251,250,0));pointer-events:none}
.artwork .caption{z-index:4}
.caption{position:absolute;display:flex;flex-direction:column}
.headline{max-width:100%;font-weight:900;letter-spacing:-.04em;line-height:1;text-wrap:balance;color:var(--ink,${COLORS.ink})}
.card{position:absolute;overflow:hidden;background:${COLORS.white}}
.card .raw{display:block;width:100%;height:auto}
.strip{display:flex;align-items:center;background:${COLORS.white}}
.strip.win{justify-content:flex-end;color:#8f8996}
.strip.win b{display:block;position:relative;width:.4em;height:.4em;margin-right:1.1em}
.strip.win b.min{height:0;align-self:center;border-top:.045em solid currentColor}
.strip.win b.max{border:.045em solid currentColor;border-radius:.04em}
.strip.win b.close::before,.strip.win b.close::after{content:'';position:absolute;left:50%;top:50%;width:.56em;border-top:.045em solid currentColor;transform:translate(-50%,-50%) rotate(45deg)}
.strip.win b.close::after{transform:translate(-50%,-50%) rotate(-45deg)}
.strip i{display:block;border-radius:50%;background:${COLORS.windowDot}}
${CHROME_CSS}`;
