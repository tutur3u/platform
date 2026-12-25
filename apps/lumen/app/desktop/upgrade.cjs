const {app,dialog,net}=require('electron')
const fs=require('node:fs')
const {execFile}=require('node:child_process')
const {createHash,randomUUID}=require('node:crypto')
const {homedir}=require('node:os')
const {dirname,isAbsolute,join,resolve,sep}=require('node:path')
const {pipeline}=require('node:stream/promises')
const {bytes,LONGEST,newer,small}=require('./release-feed.cjs')
const {answered,mayLeave,typed,writing}=require('./leave.cjs')
const {keepNotice}=require('./notice.cjs')
const {fitting,readOffer}=require('./offer.cjs')

const OFFER='https://tuturuuu.com/lumen/download/upgrade.json'
/** Our own address answers without a redirect and gets no cookies. A slow line is fine, one that stands still is not. */
const SOURCE={init:{redirect:'error',credentials:'omit'},small:10000,pace:60000,least:1}
const RESULT_MOST=8192
const GB=1024*1024*1024

/** Runs one program of macOS, never through a shell, and gives back what it says. */
const tool=(file,args,signal)=>new Promise((done,failed)=>execFile(file,args,{signal,timeout:300000,maxBuffer:16*1024*1024,encoding:'utf8',env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin'}},
  (error,out)=>error?failed(error):done(out)))

/** The four fixed facts about Tuturuuu in upgrade-to.json. While one is empty or odd there is no upgrade at all. */
const known=({address,name,app:id,signer})=>[address,name,id,signer].every(value=>typeof value==='string') &&
  /^https:\/\/tuturuuu\.com\/[\w./-]*\{version\}[\w./-]*\.zip$/.test(address) && /^[\w ()-]+\.app$/.test(name) && /^[\w-]+(?:\.[\w-]+)+$/.test(id) && signer.trim()!==''

/** An app is only folders, ordinary files, and links that stay inside it. Throws for anything else. */
function contained(folder) {
  if(!fs.lstatSync(folder).isDirectory()) throw Error('Not an app')
  const root=fs.realpathSync(folder)
  const inside=path=>path===root || path.startsWith(root+sep)
  ;(function walk(at) {
    for(const entry of fs.readdirSync(at,{withFileTypes:true})) {
      const path=join(at,entry.name)
      if(entry.isDirectory()) walk(path)
      else if(entry.isSymbolicLink()) {
        const target=fs.readlinkSync(path)
        if(isAbsolute(target) || !inside(resolve(dirname(path),target)) || !inside(fs.realpathSync(path))) throw Error('A link leads out of the app')
      } else {
        const {mode,nlink}=fs.lstatSync(path)
        if(!entry.isFile() || nlink!==1 || mode&0o6000) throw Error('A file that does not belong in an app')
      }
    }
  })(root)
}

/** What the app says about itself. */
const says=async(run,path,name,signal)=>(await run('/usr/bin/plutil',['-extract',name,'raw','-o','-',join(path,'Contents/Info.plist')],signal)).trim()
/** Asks macOS whether nothing in the app was changed, whether it is exactly this app from exactly this signer, and whether Apple has checked it. Gives back its version. */
async function genuine(run,path,to,signal) {
  contained(path)
  await run('/usr/bin/codesign',['--verify','--deep','--strict','-R',`=identifier "${to.app}" and (${to.signer})`,path],signal)
  await run('/usr/sbin/spctl',['--assess','--type','execute',path],signal)
  if(await says(run,path,'CFBundleIdentifier',signal)!==to.app) throw Error('Another app')
  return await says(run,path,'CFBundleShortVersionString',signal)
}
/**
 * Whether Lumen inside Tuturuuu may have data already. Opening it once is enough for this file to be there, so it proves
 * nothing and stops nothing. Lumen only asks whether it is there and how large it is, and never opens it.
 */
function mayHave(path) {
  try {
    const st=fs.lstatSync(path)
    return st.isFile() && st.size>0
  } catch {return false}
}
const there=path=>Boolean(fs.lstatSync(path,{throwIfNoEntry:false}))

/** How many bytes the files in a folder have. */
function sizeOf(folder) {
  let size=0
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})) {
    const path=join(folder,entry.name)
    if(entry.isDirectory()) size+=sizeOf(path)
    else size+=fs.lstatSync(path,{throwIfNoEntry:false})?.size ?? 0
  }
  return size
}

/** Downloads the app, and returns its file only when size and sum are those of the offer. */
async function download({fetch,to,offer,folder,signal,source,progress}) {
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  const file=join(folder,'app.zip'),hash=createHash('sha256')
  const fd=fs.openSync(file,'wx',0o600)
  let size=0
  await pipeline(async function*() {
    for await(const chunk of bytes(fetch,source,to.address.replaceAll('{version}',offer.version),offer.size,LONGEST,source.pace)) {
      signal.throwIfAborted()
      hash.update(chunk)
      size+=chunk.length
      progress(Math.floor(size/offer.size*100))
      yield chunk
    }
  },fs.createWriteStream(file,{fd}),{signal})
  if(size!==offer.size || hash.digest('hex')!==offer.sha256) throw Error('The download differs from the offer')
  return file
}

/** Unpacks it into a folder of its own. The system's tar refuses paths and links that lead out of that folder. */
async function unpack(run,file,folder,to,signal) {
  fs.mkdirSync(folder,{mode:0o700})
  await run('/usr/bin/tar',['-x','-p','-f',file,'-C',folder],signal)
  if(fs.readdirSync(folder).join('/')!==to.name) throw Error('More than the app')
  fs.rmSync(file)
  return join(folder,to.name)
}

/** A small file of the person's own, not reached through a link. */
function readOwn(file) {
  const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=fs.constants
  const fd=fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK)
  try {
    const st=fs.fstatSync(fd)
    if(!st.isFile() || st.nlink!==1 || st.size>RESULT_MOST || st.uid!==process.getuid()) throw Error('Not a file of Lumen')
    return JSON.parse(fs.readFileSync(fd,'utf8'))
  } finally {fs.closeSync(fd)}
}
/** What Tuturuuu says became of the copy, or nothing. It must name the id that Lumen gave it. */
function resultOf(folder) {
  try {
    const {id}=readOwn(join(folder,'from-lumen.json')),result=readOwn(join(folder,'result.json'))
    if(result.form!==1 || typeof id!=='string' || result.id!==id) return
    if(result.state==='failed') return {failed:true}
    const at=typeof result.at==='string'?Date.parse(result.at):NaN
    if(result.state==='copied' && Number.isFinite(at)) return {at}
  } catch {}
}

/**
 * Offers the upgrade to Tuturuuu, and does it on the person's click: download, check, wait for an answer and ask about
 * unsaved text, put Tuturuuu into Applications, check it there, open it, quit. A signed offer switches the button on and
 * brings neither an address nor a text. An app that is there already is never replaced. A failure removes everything this
 * has brought.
 */
function offerUpgrade({win,root,finish,engine,bind,tell},{to=require('./upgrade-to.json'),key,run=tool,fetch=(...args)=>net.fetch(...args),source=SOURCE,
  system,macos=()=>process.getSystemVersion(),now=Date.now,places=['/Applications',join(homedir(),'Applications')],
  theirs=join(dirname(root),'Tuturuuu Desktop/Lumen/data/lumen.db'),
  room=path=>{const {bavail,bsize}=fs.statfsSync(path);return bavail*bsize}}={}) {
  const folder=join(root,'upgrade'),handover=join(folder,'handover'),apps=join(folder,'app'),loads=join(folder,'download')
  const on=known(to)
  const keep=on && keepNotice(join(root,'upgrade.json'),{key,read:readOffer})
  let phase='offered',done=0,missing=0,format,going,placed,opened=false
  /** Places where another app has the name of Tuturuuu. */
  const others=new Set()
  const control=new AbortController(),{signal}=control
  function fit() {
    const offer=keep.newest()
    return offer && fitting(offer,{system,macos:macos(),format,now:now()})
  }
  function status() {
    if(!on) return null
    const result=resultOf(handover),offer=fit()
    if(result?.at!==undefined && !going && (installed() || !offer)) return {phase:'copied',...result}
    return offer || going?{phase,done,missing,size:offer?.size ?? null,shown:Boolean(keep.seen()),notCopied:Boolean(!going && result?.failed),mayHave:mayHave(theirs)}:null
  }
  /** Whether Tuturuuu still seems to be in Applications. Once it is gone the upgrade can be done again. */
  const installed=()=>places.map(at=>join(at,to.name)).some(path=>there(path) && !others.has(path))
  function set(value) {
    phase=value
    tell('lumen:upgrade',status())
  }
  /** Removes all that this has brought, also the app when it was put into Applications but never opened. */
  function clear() {
    fs.rmSync(folder,{recursive:true,force:true})
    if(placed) fs.rmSync(placed,{recursive:true,force:true})
    placed=undefined
  }
  /** The engine knows best which form the data has: the file itself can lag behind while Lumen runs. */
  async function learn() {
    // Until the first offer is out nobody is asked, and the page hears nothing.
    if(!keep.newest()) return
    try {format??=(await engine('/meta')).format} catch {}
    if(resultOf(handover)?.at!==undefined) await existing().catch(()=>{})
    if(!going) tell('lumen:upgrade',status())
  }
  /** Fetches the offer. An app without it, or with a damaged one, goes on with the one it has. `must` is for the click. */
  async function look(must=false) {
    if(!on) return
    try {
      const value=JSON.parse(await small(fetch,source,OFFER,2048))
      if(!readOffer(value,key)) throw Error('Not a valid offer')
      keep.take(value)
    } catch(error) {if(must) throw error}
    await learn()
  }
  // What an earlier run left halfway. The handover and its result stay.
  if(on) for(const left of [loads,apps]) try {fs.rmSync(left,{recursive:true,force:true})} catch {}

  /** The Tuturuuu that is installed, or nothing. Another app under its name is left alone, but one place has to be free. */
  async function existing() {
    let taken=0
    for(const path of places.map(at=>join(at,to.name)).filter(there)) {
      if(await says(run,path,'CFBundleIdentifier',signal).catch(()=>'')===to.app) {
        others.delete(path)
        return path
      }
      others.add(path)
      taken++
    }
    if(taken===places.length) throw Error('No place for the app')
  }
  /** Puts the checked app into Applications in one step, or into the person's own when that is not possible. Replaces nothing. */
  function place(path) {
    for(const at of places) try {
      const target=join(at,to.name)
      if(there(target)) throw Error('Something is there already')
      if(at!==places[0]) fs.mkdirSync(at,{recursive:true})
      fs.renameSync(path,target)
      return target
    } catch(error) {if(at===places.at(-1)) throw error}
  }
  /** Waits until nothing is being written, and asks about text that is not saved. Says 'back' when the person goes back, and 'agreed' when that text may be lost. */
  async function free() {
    for(;;) {
      if(!await answered(win,{late:true})) throw Error('Lumen is still busy')
      let asked=false
      const ask={showMessageBox:(...words)=>{asked=true;return dialog.showMessageBox(...words)}}
      if(await mayLeave(win,ask,app.getLocale().startsWith('vi'),{update:true})) return asked?'agreed':'free'
      if(!await writing(win)) return 'back'
    }
  }
  /** One look without waiting: nothing is being written, and no text is unsaved that the person has not given up. */
  const quiet=async agreed=>await answered(win,{late:true,most:0}) && (agreed || !await typed(win))
  async function go() {
    // An offer that was taken back must not be used any more, so one that can't be read now counts as none.
    try {await look(true)} catch {return 'later'}
    const offer=fit()
    if(!offer) return 'offered'
    clear()
    signal.throwIfAborted()
    let path=await existing(),fresh
    if(path && newer(offer.version,await genuine(run,path,to,signal))) return 'older'
    // The zip, the app twice, which is up to three times as large, and what Tuturuuu needs for its copy.
    const needs=(path?0:offer.size*7)+Math.ceil(sizeOf(join(root,'data'))*1.2)+2*GB
    missing=Math.max(0,needs-room(root))
    if(missing) return 'space'
    if(!path) {
      set('downloading')
      const file=await download({fetch,to,offer,folder:loads,signal,source,progress(value) {
        if(value===done) return
        done=value
        set('downloading')
      }})
      set('checking')
      fresh=await unpack(run,file,apps,to,signal)
      if(await genuine(run,fresh,to,signal)!==offer.version) throw Error('Another version')
    }
    for(;;) {
      set('waiting')
      const said=await free()
      if(said==='back') {
        clear()
        return 'offered'
      }
      signal.throwIfAborted()
      if(fit()?.sha256!==offer.sha256) throw Error('Another offer by now')
      if(fresh) path=placed=place(fresh)
      // Where it is opened, and after every wait, as that can be long.
      const version=await genuine(run,path,to,signal)
      if(fresh?version!==offer.version:newer(offer.version,version)) throw Error('Another version by now')
      const still=await quiet(said==='agreed')
      signal.throwIfAborted()
      if(still) break
      // Something was begun during the check. While Lumen waits or asks, the app does not lie in Applications.
      if(fresh) {
        fs.renameSync(placed,fresh)
        placed=undefined
      }
    }
    set('opening')
    fs.mkdirSync(handover,{recursive:true,mode:0o700})
    const note=join(handover,'from-lumen.json')
    fs.writeFileSync(note+'.new',JSON.stringify({form:1,id:randomUUID(),lumen:app.getVersion(),
      data:fs.realpathSync(join(root,'data')),format,made:new Date(now()).toISOString()}),{mode:0o600,flag:'wx'})
    fs.renameSync(note+'.new',note)
    // From here on Tuturuuu may be running, so quitting Lumen neither stops this nor removes anything. Only a refusal does.
    opened=true
    try {await run('/usr/bin/open',['-a',path])} catch(error) {
      opened=false
      throw error
    }
    placed=undefined
    // The person was asked already. Tuturuuu copies once this Lumen is gone.
    await finish(0,false,true)
    return 'opening'
  }
  function start() {
    if(!on || going || !fit() || resultOf(handover)?.at!==undefined && installed()) return status()
    done=0
    opened=false
    phase='checking'
    going=go().catch(()=>{
      if(!opened) clear()
      return 'failed'
    }).catch(()=>'failed').then(end=>{going=undefined;set(end)})
    return status()
  }
  /** Opens the Tuturuuu that is there now, after the same check of its signature. */
  async function open() {
    if(!on || resultOf(handover)?.at===undefined) return false
    for(const path of places.map(at=>join(at,to.name)).filter(there)) try {
      await genuine(run,path,to,signal)
      await run('/usr/bin/open',['-a',path],signal)
      return true
    } catch {}
    await existing().catch(()=>{})
    tell('lumen:upgrade',status())
    return false
  }
  bind('upgrade',status)
  bind('upgrade-start',start)
  bind('upgrade-shown',()=>{if(on) keep.shown('yes');return status()})
  bind('upgrade-open',open)
  win.once('closed',()=>{
    control.abort()
    if(going && !opened) try {clear()} catch {}
  })
  return {look,going:()=>going}
}
module.exports={contained,offerUpgrade}
