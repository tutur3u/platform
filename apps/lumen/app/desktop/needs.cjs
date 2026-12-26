const fs=require('node:fs')
const {execFile}=require('node:child_process')
const {randomUUID}=require('node:crypto')
const {join}=require('node:path')
const {atLeast}=require('./offer.cjs')

const PLIST='Lumen.app/Contents/Info.plist'
/** From this macOS on, an update that can't be read is taken. */
const SURE='13.0'
const MACOS=/^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/
/** Runs one program of macOS, never through a shell, and gives back what it says. */
const tool=(file,args)=>new Promise((done,failed)=>execFile(file,args,{timeout:60000,encoding:'utf8',env:{PATH:'/usr/bin:/bin'}},
  (error,out)=>error?failed(error):done(out)))

/** The lowest macOS that the app in a checked update names for itself, or nothing when it names none. Throws when that can't be read. */
async function needed(zip,folder) {
  const at=join(folder,'needs')
  try {
    fs.mkdirSync(at,{mode:0o700})
    await tool('/usr/bin/tar',['-x','-f',zip,'-C',at,PLIST])
    const text=await tool('/usr/bin/plutil',['-convert','xml1','-o','-',join(at,PLIST)])
    if(!text.includes('<key>LSMinimumSystemVersion</key>')) return
    const says=/<key>LSMinimumSystemVersion<\/key>\s*<string>([^<]*)<\/string>/.exec(text)?.[1]
    if(!MACOS.test(says)) throw Error('The update names no macOS that makes sense')
    return says
  } finally {fs.rmSync(at,{recursive:true,force:true})}
}

/**
 * Keeps an update away from a Mac whose system is too old for it, as macOS would put it in place without a word and then
 * not open it. The version and what it needs are kept in one file, so it is downloaded once and not at every look. After
 * macOS itself was updated it is taken. An update that doesn't say what it needs is taken as before. One that can't be
 * read is taken only from macOS 13 on: before that it may be one that this Mac can't open, so the look fails.
 */
function keepNeeds(file,macos=()=>process.getSystemVersion()) {
  let kept
  try {
    const {version,needs}=JSON.parse(fs.readFileSync(file,'utf8'))
    if(typeof version==='string' && MACOS.test(needs)) kept={version,needs}
  } catch {}
  return {
    held:version=>kept?.version===version && !atLeast(macos(),kept.needs),
    /** The macOS that this update needs when this Mac has an older one, or nothing. */
    async tooNew(version,zip,folder) {
      let needs
      try {needs=await needed(zip,folder)} catch(error) {if(!atLeast(macos(),SURE)) throw error}
      if(!needs || atLeast(macos(),needs)) return
      kept={version,needs}
      const temp=file+'.'+randomUUID()+'.new'
      try {
        fs.writeFileSync(temp,JSON.stringify(kept),{mode:0o600,flag:'wx'})
        fs.renameSync(temp,file)
      } catch {fs.rmSync(temp,{force:true})}
      return needs
    }
  }
}
module.exports={keepNeeds}
