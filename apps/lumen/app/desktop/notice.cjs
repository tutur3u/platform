const fs=require('node:fs')
const {createPublicKey,randomUUID,verify}=require('node:crypto')
const pinned=require('./release-key.json').ed25519

/** What the release key signs in front of a notice. A release starts with "lumen" and its version, so neither passes as the other. */
const PREFIX='lumen-notice 1\n'
const SYSTEMS=['mac-arm64','windows-x64','linux-x64','linux-arm64']
/** Which of the app's own fixed texts applies. A notice never brings a text or an address of its own. */
const DATA=['stays','move']
const MOST=512
const DAY=24*60*60*1000

/** The JSON inside a text that the key has signed behind this prefix. Throws for anything else. */
function signedText({text,signature},prefix,most,key=pinned) {
  if(typeof text!=='string' || text.length>most || typeof signature!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) throw Error('Not a signed text')
  if(!verify(null,Buffer.from(prefix+text),createPublicKey({key:Buffer.from(key,'base64'),type:'spki',format:'der'}),Buffer.from(signature,'base64'))) throw Error('Not signed')
  return JSON.parse(text)
}
/** A whole number from 1, and a day that exists. */
const numbered=(number,until)=>Number.isSafeInteger(number) && number>0 &&
  typeof until==='string' && new Date(until+'T00:00:00Z').toISOString().slice(0,10)===until

/** What a signed notice says: `{number,until,systems,data}`. Nothing for one that is unsigned, damaged or not exactly of this form. */
function readNotice(value,key=pinned) {
  try {
    const notice=signedText(value,PREFIX,MOST,key)
    if(Object.keys(notice).sort().join()!=='data,number,systems,until') return
    const {number,until,systems,data}=notice
    if(!numbered(number,until) || !DATA.includes(data)) return
    if(!Array.isArray(systems) || new Set(systems).size!==systems.length || !systems.every(name=>SYSTEMS.includes(name))) return
    return {number,until,systems,data}
  } catch {}
}
/** The last day counts in full, in UTC. */
const over=(until,now)=>now>=Date.parse(until+'T00:00:00Z')+DAY

const SYSTEM=`${process.platform==='darwin'?'mac':process.platform}-${process.arch}`

/** Keeps the newest notice in one file, and which version of Lumen has shown it. What is kept is checked again at every start.
 * `read` is for another signed text with a number. */
function keepNotice(file,{key=pinned,system=SYSTEM,now=Date.now,read=readNotice}={}) {
  let kept={}
  try {kept=JSON.parse(fs.readFileSync(file,'utf8')) ?? {}} catch {}
  let notice=read(kept,key)
  function save(next) {
    const temp=file+'.'+randomUUID()+'.new'
    try {
      fs.writeFileSync(temp,JSON.stringify(next),{mode:0o600,flag:'wx'})
      fs.renameSync(temp,file)
    } catch(error) {fs.rmSync(temp,{force:true});throw error}
    kept=next
  }
  return {
    /** Takes a notice with a higher number than the one that is kept. */
    take(value) {
      const next=read(value,key)
      if(!next || next.number<=(notice?.number ?? 0)) return
      save({text:value.text,signature:value.signature,shown:kept.shown})
      notice=next
    },
    /** What to say on this system now, or null. */
    status:version=>notice && notice.systems.includes(system) && !over(notice.until,now())?{data:notice.data,shown:kept.shown===version}:null,
    newest:()=>notice,
    seen:()=>kept.shown,
    shown(version) {if(notice && kept.shown!==version) save({...kept,shown:version})}
  }
}
module.exports={DATA,keepNotice,numbered,over,PREFIX,readNotice,signedText,SYSTEM,SYSTEMS}
