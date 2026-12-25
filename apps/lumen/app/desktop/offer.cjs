const {newer}=require('./release-feed.cjs')
const {numbered,over,signedText,SYSTEM}=require('./notice.cjs')

/** What the release key signs in front of an offer, so a release, a notice and an offer never pass as each other. */
const PREFIX='lumen-upgrade 1\n'
/** The only system on which Lumen has an app of its own. */
const SYSTEMS=['mac-arm64']
const MOST=1024
const LARGEST=1024*1024*1024
const parts=version=>version.split('.').map(Number)
/** Whether this macOS is at least the one that is needed. A part that is missing counts as 0. */
function atLeast(macos,least) {
  const [now,needs]=[parts(macos),parts(least)]
  for(const at of [0,1,2]) if((now[at]??0)!==(needs[at]??0)) return (now[at]??0)>(needs[at]??0)
  return true
}
const fields=(value,names)=>value!==null && typeof value==='object' && !Array.isArray(value) && Object.keys(value).sort().join()===names
function complete(app) {
  if(!fields(app,'formats,macos,sha256,size,version')) return false
  const {version,size,sha256,macos,formats}=app
  newer(version,'0.0.0')
  return Number.isSafeInteger(size) && size>0 && size<=LARGEST && typeof sha256==='string' && /^[0-9a-f]{64}$/.test(sha256) &&
    typeof macos==='string' && /^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/.test(macos) &&
    Array.isArray(formats) && formats.length===2 && formats.every(format=>Number.isSafeInteger(format) && format>0) && formats[0]<=formats[1]
}

/** What a signed offer says: `{number,until,systems}`. Nothing for one that is unsigned, damaged or not exactly of this form. */
function readOffer(value,key) {
  try {
    const offer=signedText(value,PREFIX,MOST,key)
    if(!fields(offer,'number,systems,until') || !numbered(offer.number,offer.until)) return
    const {number,until,systems}=offer
    if(systems===null || typeof systems!=='object' || Array.isArray(systems)) return
    if(!Object.entries(systems).every(([name,app])=>SYSTEMS.includes(name) && complete(app))) return
    return {number,until,systems}
  } catch {}
}

/** The app that this offer has for this computer and this data now, or nothing. */
function fitting(offer,{system=SYSTEM,macos,format,now}) {
  const app=offer && !over(offer.until,now) && Object.hasOwn(offer.systems,system) && offer.systems[system]
  if(app && Number.isSafeInteger(format) && format>=app.formats[0] && format<=app.formats[1] && atLeast(macos,app.macos)) return app
}
module.exports={atLeast,fitting,PREFIX,readOffer,SYSTEMS}
