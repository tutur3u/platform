const {allowed} = require('./policy.cjs')

/** How long a press lasts: from the button to the request, and from the request to Chromium's question. */
const PRESS_MS = 5_000
const KEYS = new Set(['Enter',' ','Space'])

/**
 * Lets Lumen's own page use the microphone, once, after a press. The page asks through
 * `arm` as Dictate or Talk starts. That only counts when the window has just received a
 * real click or key, which page scripts cannot imitate. Every other permission, page,
 * frame and device is refused, as before. macOS then asks the person itself.
 */
function guard({ses,wc,origin,askSystem,now=Date.now}) {
  let pressed=-Infinity, armed=-Infinity
  wc.on('input-event',(_event,input)=>{
    if((input.type==='mouseUp' && (input.button===undefined || input.button==='left')) || input.type==='gestureTap' ||
      (['keyDown','rawKeyDown'].includes(input.type) && KEYS.has(input.key ?? input.keyCode))) pressed=now()
  })
  ses.setPermissionCheckHandler(()=>false)
  ses.setPermissionRequestHandler((contents,name,answer,details)=>{
    const granted=name==='media' && contents===wc && details?.isMainFrame===true &&
      details.mediaTypes?.length===1 && details.mediaTypes[0]==='audio' &&
      allowed(details.requestingUrl,origin) && now()-armed<=PRESS_MS
    // One press, one answer, whatever the answer is.
    armed=-Infinity
    if(!granted) return answer(false)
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
