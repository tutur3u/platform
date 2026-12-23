const {allowed} = require('./policy.cjs')

/** How long a press lasts: from the button to the request, and from the request to Chromium's question. */
const PRESS_MS = 5_000
const KEYS = new Set(['Enter',' ','Space'])

/**
 * Lets Lumen's own page use the microphone, once, after a press. The page asks through
 * `arm` as Dictate or Talk starts. That only counts when the window has just received a
 * real press, which page scripts cannot imitate: any left click, tap, Enter or Space in
 * the window. This process cannot tell which button was pressed, so "only after Dictate
 * or Talk" is kept by the page, not here. Another page starts without a press. Every other
 * permission, page, frame and device is refused. macOS asks the person the first time.
 *
 * The only other thing the page may do is write to the clipboard: once per press, for the
 * Copy buttons. They write plain text, but the permission also covers formatted text and
 * pictures. Chromium asks for each write through the request handler, and only calls it
 * `clipboard-sanitized-write` after a click or key. Without one it asks for `clipboard-read`,
 * like reading does, and that is always refused. No write goes through the check handler,
 * so that keeps refusing everything.
 */
function guard({ses,wc,origin,askSystem,now=Date.now}) {
  let pressed=-Infinity, armed=-Infinity, copying=-Infinity
  wc.on('input-event',(_event,input)=>{
    if((input.type==='mouseUp' && input.button==='left') || input.type==='gestureTap' ||
      (['keyDown','rawKeyDown'].includes(input.type) && KEYS.has(input.key ?? input.keyCode))) pressed=copying=now()
  })
  wc.on('did-start-navigation',({isMainFrame,isSameDocument})=>{
    if(isMainFrame && !isSameDocument) pressed=armed=-Infinity
  })
  // A press can still reach the old page while the new one loads.
  wc.on('did-navigate',()=>{pressed=armed=-Infinity})
  ses.setPermissionCheckHandler(()=>false)
  ses.setPermissionRequestHandler((contents,name,answer,details)=>{
    const own=contents===wc && details?.isMainFrame===true && allowed(details.requestingUrl,origin)
    const copied=name==='clipboard-sanitized-write' && own && now()-copying<=PRESS_MS
    if(name==='clipboard-sanitized-write') copying=-Infinity
    const granted=name==='media' && own &&
      details.mediaTypes?.length===1 && details.mediaTypes[0]==='audio' &&
      now()-armed<=PRESS_MS
    // One press, one answer, whatever the answer is.
    armed=-Infinity
    if(!granted) return answer(copied)
    Promise.resolve().then(askSystem).then(yes=>answer(yes===true),()=>answer(false))
  })
  return {
    arm(event) {
      if(event.sender!==wc || event.senderFrame!==wc.mainFrame || !allowed(event.senderFrame.url,origin)) throw Error('Untrusted caller')
      const recent=now()-pressed<=PRESS_MS
      pressed=-Infinity
      armed=recent ? now() : -Infinity
      return recent
    }
  }
}
module.exports = {guard,PRESS_MS}
