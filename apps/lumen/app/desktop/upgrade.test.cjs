const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const fs=require('node:fs')
const {createHash,generateKeyPairSync,sign}=require('node:crypto')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const Module=require('node:module')
const {atLeast,fitting,readOffer}=require('./offer.cjs')

let asked=[],answer=1,during
const electron={app:{getVersion:()=>'0.7.1',getLocale:()=>'en'},net:{fetch:async()=>{throw Error('Not in this test')}},
  dialog:{showMessageBox:async(_win,words)=>{asked.push(words);during?.();return {response:answer}}}}
const load=Module._load
Module._load=function(name,...rest) {return name==='electron'?electron:load.call(this,name,...rest)}
const {contained,offerUpgrade}=require('./upgrade.cjs')
Module._load=load

const pair=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519')
const key=pair.publicKey.export({type:'spki',format:'der'}).toString('base64')
const zip=Buffer.alloc(300000,'tuturuuu')
const sum=bytes=>createHash('sha256').update(bytes).digest('hex')
const mac={version:'1.2.3',size:zip.length,sha256:sum(zip),macos:'12.0',formats:[20,24]}
const good={number:3,until:'2027-01-24',systems:{'mac-arm64':mac}}
const signed=(text,{by=pair,prefix='lumen-upgrade 1\n'}={})=>({text,signature:sign(null,Buffer.from(prefix+text),by.privateKey).toString('base64')})
const offer=(change={},how)=>signed(JSON.stringify({...good,...change}),how)
const forMac=change=>offer({systems:{'mac-arm64':{...mac,...change}}})
const day=Date.parse('2026-12-25T05:00:00Z')
const TO={address:'https://tuturuuu.com/desktop/download/{version}/Tuturuuu-macos-arm64.zip',name:'Tuturuuu (Try).app',app:'com.example.tuturuuu',signer:'anchor apple generic'}
/** The facts about Tuturuuu. `upgrade-to.json` leaves out the address while the upgrade is off. */
const REAL={address:'https://tuturuuu.com/desktop/download/{version}/Tuturuuu-macos-arm64.zip',name:'Tuturuuu.app',app:'com.tuturuuu.desktop',
  signer:'anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "8H6TTBD6T8"'}
const OFFER='https://tuturuuu.com/lumen/download/upgrade.json',ZIP=TO.address.replace('{version}','1.2.3')
const CHECKS=['codesign','spctl','plutil','plutil']
const wait=ms=>new Promise(done=>setTimeout(done,ms))

test('only an offer signed as an offer, and of exactly the known form, says anything',()=>{
  assert.deepEqual(readOffer(offer(),key),good)
  assert.deepEqual(readOffer(offer({systems:{}}),key).systems,{})
  const text=JSON.stringify(good)
  for(const [what,value] of Object.entries({
    nothing:undefined,null:null,'no signature':{text},'another key':offer({},{by:other}),'signed as a notice':offer({},{prefix:'lumen-notice 1\n'}),
    'signed as a release':offer({},{prefix:'lumen 1\n'}),'signed without a prefix':offer({},{prefix:''}),'a changed text':{...offer(),text:text.replace('1.2.3','1.2.4')},
    'too long':signed(text+' '.repeat(1024)),'a list':signed('[]'),'null inside':signed('null'),'a field missing':signed('{"number":1,"until":"2027-01-24"}'),
    'an address of its own':offer({url:'https://example.com'}),'an address for a system':forMac({url:'https://example.com'}),'a text of its own':forMac({words:'Hello'}),
    'another system':offer({systems:{'windows-x64':mac}}),'systems as a list':offer({systems:[mac]}),'no systems':offer({systems:null}),'a system without anything':offer({systems:{'mac-arm64':null}}),
    'number 0':offer({number:0}),'a number as text':offer({number:'3'}),'no day':offer({until:'2027-02-30'}),
    'a version with a path':forMac({version:'1.2.3/../9.9.9'}),'a version with a word':forMac({version:'1.2.3-beta'}),
    'no size':forMac({size:0}),'a huge size':forMac({size:2**31}),'a short sum':forMac({sha256:'ab'}),'a sum in capitals':forMac({sha256:mac.sha256.toUpperCase().replace(/\d/g,'A')}),
    'macOS as a number':forMac({macos:12}),'macOS as a word':forMac({macos:'Tahoe'}),'formats the wrong way round':forMac({formats:[24,20]}),'one format':forMac({formats:[24]}),
  })) assert.equal(readOffer(value,key),undefined,what)
  assert.equal(readOffer(offer()),undefined,'the pinned key is not the test key')
})

test('an offer fits only its system, macOS, data and time',()=>{
  const here={system:'mac-arm64',macos:'12.0',format:20,now:day}
  assert.deepEqual(fitting(good,here),mac)
  for(const fits of [{format:24},{macos:'12.0.1'},{macos:'27.2'},{now:Date.parse('2027-01-24T23:59:59Z')}]) assert.deepEqual(fitting(good,{...here,...fits}),mac,JSON.stringify(fits))
  for(const not of [{system:'mac-x64'},{system:'linux-arm64'},{system:'toString'},{macos:'11.7.10'},{format:19},{format:25},{format:undefined},{now:Date.parse('2027-01-25T00:00:00Z')}])
    assert(!fitting(good,{...here,...not}),JSON.stringify(not))
  assert(!fitting(undefined,here))
  for(const [now,least,enough] of [['15.10','15.9',true],['15.9','15.10',false],['15','15.0.0',true],['15.0','15.0.1',false],['26.0','15.6',true]]) assert.equal(atLeast(now,least),enough,`${now} ${least}`)
})

/** Lumen with an invented data folder. `mac` is what the programs of macOS say and do. */
function setup(t,{to=TO,mac:change={},files={},format=23,macos='26.1',room=1e12,places=['Applications','Own']}={}) {
  asked=[];answer=1;during=undefined
  const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'upgrade-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  fs.mkdirSync(join(root,'data'))
  fs.writeFileSync(join(root,'data/lumen.db'),'invented')
  fs.mkdirSync(join(root,'Applications'))
  const did=[],aborts=[],engine=[],sent=[],fetched=[],handlers={},page={busy:'',text:''}
  const programs={
    tar(args) {
      const at=join(args.at(-1),to.name,'Contents')
      fs.mkdirSync(join(at,'MacOS'),{recursive:true})
      fs.writeFileSync(join(at,'Info.plist'),'')
      fs.writeFileSync(join(at,'MacOS/Tuturuuu'),fs.readFileSync(args[args.indexOf('-f')+1]))
      fs.symlinkSync('MacOS',join(at,'Current'))
    },
    codesign() {},spctl() {},plutil:args=>(args[1]==='CFBundleIdentifier'?to.app:'1.2.3')+'\n',open() {},...change}
  const run=async(file,args,signal)=>{
    signal?.throwIfAborted()
    const name=file.split('/').at(-1)
    did.push(name)
    aborts.push(signal)
    return await programs[name](args) ?? ''
  }
  const served={[OFFER]:JSON.stringify(offer()),[ZIP]:zip,...files}
  const fetch=async(url,init)=>{
    fetched.push(url)
    assert.deepEqual([init.redirect,init.credentials,init.headers],['error','omit',undefined])
    const body=served[url]
    return typeof body==='function'?body():body===undefined?new Response(null,{status:404}):new Response(body)
  }
  const open=()=>{
    const win=Object.assign(new EventEmitter(),{isDestroyed:()=>false,webContents:{executeJavaScript:async code=>code.includes('beforeunload')?page.text:page.busy}})
    const upgrade=offerUpgrade({win,root,engine:async path=>{engine.push(path);return {format}},bind:(name,fn)=>{handlers[name]=fn},tell:(channel,value)=>sent.push([channel,value]),
      finish:async(...args)=>{did.push('finish '+args.join())}},
    {to,key,run,fetch,macos:()=>macos,system:'mac-arm64',now:()=>day,room:()=>room,places:places.map(name=>join(root,name)),theirs:join(root,'Theirs/lumen.db'),source:{init:{redirect:'error',credentials:'omit'},small:500,pace:500,least:1}})
    return {win,...upgrade}
  }
  return {root,folder:join(root,'upgrade'),did,aborts,engine,sent,served,fetched,page,programs,open,call:(name,...args)=>handlers[name](...args)}
}
const untouched=({root,folder,did},what)=>{
  assert.equal(fs.existsSync(folder),false,what+': nothing is left')
  assert.deepEqual(fs.readdirSync(join(root,'Applications')),[],what+': nothing was installed')
  assert(!did.includes('open') && !did.some(step=>step.startsWith('finish')),what+': nothing opened and Lumen stays')
  assert.deepEqual(fs.readdirSync(join(root,'data')),['lumen.db'],what)
  assert.equal(fs.readFileSync(join(root,'data/lumen.db'),'utf8'),'invented',what)
}

test('data that Lumen inside Tuturuuu may have is only looked at, and stops nothing',async t=>{
  const lumen=setup(t),app=lumen.open(),place=join(lumen.root,'Theirs'),file=join(place,'lumen.db')
  await app.look()
  const says=()=>lumen.call('upgrade').mayHave
  assert.equal(says(),false,'no folder')
  fs.mkdirSync(file,{recursive:true})
  assert.equal(says(),false,'a folder of that name')
  fs.rmdirSync(file)
  fs.symlinkSync(join(lumen.root,'data/lumen.db'),file)
  assert.equal(says(),false,'a link')
  fs.rmSync(file)
  fs.writeFileSync(file,'')
  assert.equal(says(),false,'an empty file')
  fs.writeFileSync(file,'theirs')
  // Nobody may read it, and Lumen does not try to.
  fs.chmodSync(file,0)
  const before=fs.lstatSync(file,{bigint:true})
  assert.equal(says(),true)
  lumen.call('upgrade-start')
  await app.going()
  assert(lumen.did.includes('open'),'Tuturuuu decides, so it is opened all the same')
  const after=fs.lstatSync(file,{bigint:true})
  for(const name of ['ino','size','mode','mtimeNs','ctimeNs','atimeNs']) assert.equal(after[name],before[name],name)
  assert.deepEqual(fs.readdirSync(place),['lumen.db'])
})

test('without the fixed facts about Tuturuuu nothing is asked, offered or done',async t=>{
  for(const to of [{...TO,address:''},{...TO,name:''},{...TO,app:''},{...TO,signer:' '},{...TO,address:'https://example.com/{version}.zip'},{...TO,address:'https://tuturuuu.com/app.zip'},{...TO,name:'../Tuturuuu.app'},{...TO,app:'a" or true'}]) {
    const lumen=setup(t,{to}),app=lumen.open()
    await app.look()
    assert.equal(lumen.call('upgrade'),null)
    assert.equal(lumen.call('upgrade-start'),null)
    assert.equal(lumen.call('upgrade-shown'),null)
    assert.equal(await lumen.call('upgrade-open'),false)
    assert.deepEqual([lumen.fetched,lumen.did,fs.readdirSync(lumen.root).sort()],[[],[],['Applications','data']],JSON.stringify(to))
  }
})

test('this Lumen is packed without the address, so it never offers the upgrade, whatever is signed and out',async t=>{
  const packed=require('./upgrade-to.json')
  assert.deepEqual(packed,{...REAL,address:''})
  for(const files of [undefined,{[OFFER]:JSON.stringify(offer({systems:{'mac-arm64':{...mac,macos:'11.0'}}}))}]) {
    // The same offer switches the upgrade on as soon as the address is filled in.
    const on=setup(t,{to:{...packed,address:REAL.address},...(files && {files})}),filled=on.open()
    await filled.look()
    assert.equal(on.call('upgrade').phase,'offered')
    const lumen=setup(t,{to:packed,...(files && {files})}),app=lumen.open()
    await app.look()
    for(const name of ['upgrade','upgrade-start','upgrade-shown']) assert.equal(lumen.call(name),null)
    assert.equal(await lumen.call('upgrade-open'),false)
    assert.deepEqual([lumen.fetched,lumen.did,lumen.engine,lumen.sent,fs.readdirSync(lumen.root).sort()],[[],[],[],[],['Applications','data']])
  }
})

test('with all four real facts and no offer out, Lumen says nothing, asks its engine nothing and writes nothing',async t=>{
  const real=REAL
  for(const [what,now] of Object.entries({'404':undefined,'a web page':'<html>','another form':'{"text":"{}"}','another key':JSON.stringify(offer({},{by:other})),
    'no network':()=>{throw Error('offline')},'silence':()=>new Promise(()=>{})})) {
    const lumen=setup(t,{to:real,files:{[OFFER]:now}}),app=lumen.open()
    // Another Tuturuuu that is there already changes nothing.
    fs.mkdirSync(join(lumen.root,'Applications/Tuturuuu.app'))
    await app.look()
    await app.look()
    for(const name of ['upgrade','upgrade-start','upgrade-shown']) assert.equal(lumen.call(name),null,what)
    assert.equal(await lumen.call('upgrade-open'),false)
    assert.deepEqual([lumen.fetched,lumen.did,lumen.engine,lumen.sent,fs.readdirSync(lumen.root).sort()],[[OFFER,OFFER],[],[],[],['Applications','data']],what)
  }
})

test('one click downloads, checks, hands over, opens and quits, in this order',async t=>{
  const lumen=setup(t),app=lumen.open()
  assert.equal(lumen.call('upgrade'),null)
  await app.look()
  assert.deepEqual(lumen.call('upgrade'),{phase:'offered',done:0,missing:0,size:zip.length,shown:false,notCopied:false,mayHave:false})
  assert.deepEqual([lumen.fetched,lumen.did],[[OFFER],[]],'nothing starts by itself')
  assert.equal(lumen.call('upgrade-shown').shown,true)
  assert.equal(lumen.call('upgrade-start').phase,'checking')
  await app.going()
  assert.deepEqual(lumen.did,['tar',...CHECKS,...CHECKS,'open','finish 0,false,true'])
  assert.deepEqual([...new Set(lumen.sent.map(([,status])=>status?.phase))],['offered','downloading','checking','waiting','opening'])
  assert(lumen.sent.some(([,status])=>status?.done===100))
  const file=join(lumen.folder,'handover/from-lumen.json'),given=JSON.parse(fs.readFileSync(file,'utf8'))
  assert.match(given.id,/^[0-9a-f-]{36}$/)
  assert.deepEqual({...given,id:''},{form:1,id:'',lumen:'0.7.1',data:join(lumen.root,'data'),format:23,made:'2026-12-25T05:00:00.000Z'})
  assert.equal(fs.statSync(file).mode&0o777,0o600)
  assert.deepEqual(fs.readdirSync(join(lumen.root,'Applications')),[TO.name])
  assert.deepEqual(fs.readdirSync(join(lumen.folder,'handover')),['from-lumen.json'])
  for(const place of [lumen.folder,join(lumen.folder,'handover')]) assert.equal(fs.statSync(place).mode&0o777,0o700)
  assert.equal(fs.readFileSync(join(lumen.root,'data/lumen.db'),'utf8'),'invented')
  await lumen.open().look()
  assert.equal(lumen.call('upgrade').shown,true,'the line comes once, also after a restart')
})

test('whatever is wrong with the download or the app, nothing opens and nothing is left',{timeout:60000},async t=>{
  const inApp=(args,...path)=>join(args.at(-1),TO.name,...path)
  const {tar}=setup(t).programs
  const cases={
    'one byte less':{files:{[ZIP]:zip.subarray(1)}},'one byte more':{files:{[ZIP]:Buffer.concat([zip,Buffer.from('x')])}},
    'the same size and another sum':{files:{[ZIP]:Buffer.alloc(zip.length,'other')}},'no file':{files:{[ZIP]:undefined}},
    'no connection':{files:{[ZIP]:()=>{throw Error('offline')}}},
    'a file that stops':{files:{[ZIP]:()=>new Response(new ReadableStream({start(to) {to.enqueue(zip.subarray(0,1000))}}))}},
    'a zip that does not open':{mac:{tar() {throw Error('damaged')}}},
    'another name':{mac:{tar(args) {fs.mkdirSync(join(args.at(-1),'Other.app'))}}},
    'something beside the app':{mac:{tar(args) {tar(args);fs.writeFileSync(join(args.at(-1),'run.sh'),'')}}},
    'the app as a link':{mac:{tar(args) {fs.symlinkSync('/Applications',inApp(args))}}},
    'a link to another place':{mac:{tar(args) {tar(args);fs.symlinkSync('/etc/hosts',inApp(args,'hosts'))}}},
    'a link out of the app':{mac:{tar(args) {tar(args);fs.symlinkSync('../../../data',inApp(args,'data'))}}},
    'a wrong signature or signer':{mac:{codesign() {throw Error('does not satisfy its requirement')}}},
    'an app that Apple has not checked':{mac:{spctl() {throw Error('rejected')}}},
    'another app id':{mac:{plutil:args=>args[1]==='CFBundleIdentifier'?'com.tuturuuu.desktop.canary\n':'1.2.3\n'}},
    'another version':{mac:{plutil:args=>args[1]==='CFBundleIdentifier'?TO.app+'\n':'1.2.2\n'}},
    'macOS does not open it':{mac:{open() {throw Error('refused')}}},
  }
  for(const [what,how] of Object.entries(cases)) {
    const lumen=setup(t,how),app=lumen.open()
    await app.look()
    lumen.call('upgrade-start')
    await app.going()
    assert.equal(lumen.call('upgrade').phase,'failed',what)
    if(what==='macOS does not open it') lumen.did.splice(lumen.did.indexOf('open'),1)
    untouched(lumen,what)
  }
})

test('macOS is asked for exactly this signer and this app, about the folder that is then opened',async t=>{
  const seen=[]
  const lumen=setup(t,{to:{...TO,signer:'anchor apple generic or anchor apple'},mac:{codesign(args) {seen.push(args)},open(args) {seen.push(args)}}}),app=lumen.open()
  await app.look()
  lumen.call('upgrade-start')
  await app.going()
  const target=join(lumen.root,'Applications/Tuturuuu (Try).app')
  const check=path=>['--verify','--deep','--strict','-R','=identifier "com.example.tuturuuu" and (anchor apple generic or anchor apple)',path]
  assert.deepEqual(seen,[check(join(lumen.folder,'app/Tuturuuu (Try).app')),check(target),['-a',target]])
})

test('links may only stay inside the app',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'links-')),app=join(root,'A.app')
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  fs.mkdirSync(join(app,'V/A'),{recursive:true})
  fs.writeFileSync(join(app,'V/A/file'),'')
  fs.symlinkSync('A',join(app,'V/Current'))
  fs.symlinkSync('V/Current/file',join(app,'file'))
  contained(app)
  fs.mkdirSync(join(root,'A.app-other'))
  for(const target of ['/etc','..','../A.app-other','V/../../A.app-other','gone',join(app,'V')]) {
    fs.symlinkSync(target,join(app,'bad'))
    assert.throws(()=>contained(app),undefined,target)
    fs.rmSync(join(app,'bad'))
  }
  fs.writeFileSync(join(app,'V/A/rights'),'')
  fs.chmodSync(join(app,'V/A/rights'),0o4755)
  assert.throws(()=>contained(app),/does not belong/)
  fs.rmSync(join(app,'V/A/rights'))
  fs.linkSync(join(app,'V/A/file'),join(root,'twin'))
  assert.throws(()=>contained(app),/does not belong/)
})

test('without a valid offer that fits there is no button, and an old one never comes back',async t=>{
  for(const [what,how] of Object.entries({
    'no offer':{files:{[OFFER]:undefined}},'a wrong signature':{files:{[OFFER]:JSON.stringify(offer({},{by:other}))}},'no JSON':{files:{[OFFER]:'<html>'}},
    'too large':{files:{[OFFER]:JSON.stringify(offer())+' '.repeat(2048)}},'silence':{files:{[OFFER]:()=>new Promise(()=>{})}},
    'an offer that is over':{files:{[OFFER]:JSON.stringify(offer({until:'2026-12-24'}))}},'macOS too old':{macos:'11.7'},'data too new':{format:25},'data too old':{format:19},'unknown data':{format:null},
  })) {
    const lumen=setup(t,how),app=lumen.open()
    await app.look()
    assert.equal(lumen.call('upgrade'),null,what)
    assert.equal(lumen.call('upgrade-start'),null,what)
    assert.equal(app.going(),undefined,what)
    untouched(lumen,what)
  }
  const lumen=setup(t),app=lumen.open()
  await app.look()
  lumen.served[OFFER]=JSON.stringify(offer({number:4,systems:{}}))
  await app.look()
  assert.equal(lumen.call('upgrade'),null,'taken back')
  lumen.served[OFFER]=JSON.stringify(offer())
  await app.look()
  assert.equal(lumen.call('upgrade'),null,'an older number')
  const again=lumen.open()
  await again.look()
  assert.equal(lumen.call('upgrade'),null,'also after a restart')
})

test('the click asks for the offer again: one that was taken back or cannot be read starts nothing',async t=>{
  for(const [what,now,phase] of [['cannot be read',undefined,'later'],['damaged',JSON.stringify(offer({number:9},{by:other})),'later'],['taken back',JSON.stringify(offer({number:4,systems:{}})),undefined]]) {
    const lumen=setup(t),app=lumen.open()
    await app.look()
    lumen.served[OFFER]=now
    lumen.call('upgrade-start')
    await app.going()
    assert.equal(lumen.call('upgrade')?.phase,phase,what)
    assert(!lumen.fetched.includes(ZIP),what)
    untouched(lumen,what)
  }
})

test('a second click joins the first',async t=>{
  // macOS opens Tuturuuu only after the last click, so that one also comes while the upgrade runs, however quick this Mac is.
  let opens
  const opening=new Promise(done=>{opens=done}),lumen=setup(t,{mac:{open:()=>opening}}),app=lumen.open()
  await app.look()
  for(const click of [1,2,3]) assert.equal(lumen.call('upgrade-start').phase,'checking','click '+click)
  for(let tries=0;tries<1000 && !lumen.did.includes('open');tries++) await wait(5)
  assert.equal(lumen.call('upgrade-start').phase,'opening','click 4')
  opens()
  await app.going()
  const fetched=url=>lumen.fetched.filter(one=>one===url).length
  assert.deepEqual([fetched(OFFER),fetched(ZIP),lumen.did.filter(step=>step==='open').length],[2,1,1])
})

test('quitting halfway removes the download at once, and what a crash left goes at the next start',async t=>{
  const lumen=setup(t,{files:{[ZIP]:()=>new Response(new ReadableStream({start(to) {to.enqueue(zip.subarray(0,1000))}}))}}),app=lumen.open()
  await app.look()
  lumen.call('upgrade-start')
  for(let tries=0;tries<100 && !fs.existsSync(join(lumen.folder,'download/app.zip'));tries++) await wait(5)
  assert(fs.existsSync(join(lumen.folder,'download/app.zip')))
  app.win.emit('closed')
  assert.equal(fs.existsSync(lumen.folder),false)
  await app.going()
  untouched(lumen,'quit')
  for(const name of ['download','app/Tuturuuu (Try).app','handover']) fs.mkdirSync(join(lumen.folder,name),{recursive:true})
  lumen.open()
  assert.deepEqual(fs.readdirSync(lumen.folder),['handover'])
})

test('a running answer is finished first, and unsaved text is asked about before anything opens',{timeout:20000},async t=>{
  const lumen=setup(t),app=lumen.open()
  await app.look()
  lumen.page.busy='answer'
  lumen.call('upgrade-start')
  for(let tries=0;tries<200 && lumen.call('upgrade').phase!=='waiting';tries++) await wait(5)
  await wait(50)
  assert.equal(lumen.call('upgrade').phase,'waiting')
  assert(!lumen.did.includes('open'))
  assert.deepEqual(fs.readdirSync(join(lumen.root,'Applications')),[],'not installed while Lumen is busy')
  lumen.page.busy=''
  await app.going()
  assert(lumen.did.indexOf('open')>0)
  assert.equal(asked.length,0)
  for(const choice of [0,1]) {
    const next=setup(t),again=next.open()
    await again.look()
    next.page.text='text'
    answer=choice
    next.call('upgrade-start')
    await again.going()
    assert.equal(asked.length,1)
    assert.equal(next.did.includes('open'),choice===1)
    if(!choice) {
      assert.equal(next.call('upgrade').phase,'offered')
      untouched(next,'going back')
    }
  }
})

test('while the question is open nothing lies in Applications, and an app that changed meanwhile is not opened',async t=>{
  const upgrade=async(lumen,then)=>{
    const app=lumen.open(),shared=join(lumen.root,'Applications')
    await app.look()
    lumen.page.text='text'
    during=()=>then(shared)
    lumen.call('upgrade-start')
    await app.going()
    return lumen.call('upgrade').phase
  }
  const back=setup(t)
  let seen
  answer=0
  assert.equal(await upgrade(back,shared=>{seen=fs.readdirSync(shared)}),'offered')
  assert.deepEqual([seen,asked.length],[[],1])
  assert.equal(back.did.filter(step=>step==='codesign').length,1,'it was never put there, so never checked there')
  untouched(back,'going back')

  // Its files are other ones, or it is a version that was not offered.
  for(const what of ['files','version']) {
    let changed=false
    const lumen=setup(t,{mac:{codesign() {if(changed && what==='files') throw Error('changed')},
      plutil:args=>args[1]==='CFBundleIdentifier'?TO.app:changed && what==='version'?'1.2.2':'1.2.3'}})
    assert.equal(await upgrade(lumen,()=>{changed=true}),'failed',what)
    assert.equal(asked.length,1)
    untouched(lumen,what)
  }

  // The same for one that was there before. It is not Lumen's to remove.
  let version='1.2.3'
  const mine=setup(t,{mac:{plutil:args=>args[1]==='CFBundleIdentifier'?TO.app:version}}),path=join(mine.root,'Applications',TO.name)
  fs.mkdirSync(path)
  assert.equal(await upgrade(mine,()=>{version='1.2.2'}),'failed')
  assert.deepEqual([mine.did.includes('open'),fs.existsSync(path)],[false,true])
})

test('text typed during the last check is asked about, and the app leaves Applications for that time',async t=>{
  for(const choice of [0,1]) {
    let seen
    const lumen=setup(t,{mac:{codesign(args) {if(args.at(-1).startsWith(join(lumen.root,'Applications'))) lumen.page.text='text'}}}),app=lumen.open()
    await app.look()
    answer=choice
    during=()=>{seen=fs.readdirSync(join(lumen.root,'Applications'))}
    lumen.call('upgrade-start')
    await app.going()
    assert.deepEqual([seen,asked.length,lumen.did.includes('open')],[[],1,choice===1])
    if(!choice) untouched(lumen,'going back')
    else assert.deepEqual(lumen.did,['tar',...CHECKS,...CHECKS,...CHECKS,'open','finish 0,false,true'],'checked again after the question')
  }
})

test('quitting while macOS opens the app removes nothing, and stops nothing',async t=>{
  let app
  const lumen=setup(t,{mac:{async open() {
    app.win.emit('closed')
    await wait(20)
  }}})
  app=lumen.open()
  await app.look()
  lumen.call('upgrade-start')
  await app.going()
  const given=fs.readdirSync(join(lumen.folder,'handover'))
  assert.deepEqual([given,fs.readdirSync(join(lumen.root,'Applications'))],[['from-lumen.json'],[TO.name]])
  assert.equal(lumen.aborts.at(-1),undefined,'macOS is not interrupted either')
})

test('after a copy the upgrade can be done again only once Tuturuuu is gone',async t=>{
  let id=TO.app
  const lumen=setup(t,{mac:{plutil:args=>args[1]!=='CFBundleIdentifier'?'1.2.3':args.at(-1).includes('/upgrade/') || args.at(-1).includes('/Own/')?TO.app:id}}),app=lumen.open()
  await app.look()
  lumen.call('upgrade-start')
  await app.going()
  const given=JSON.parse(fs.readFileSync(join(lumen.folder,'handover/from-lumen.json'),'utf8'))
  fs.writeFileSync(join(lumen.folder,'handover/result.json'),JSON.stringify({form:1,id:given.id,state:'copied',records:1,at:'2026-12-25T06:00:00.000Z'}))
  const next=lumen.open(),phase=()=>lumen.call('upgrade').phase
  await next.look()
  assert.equal(phase(),'copied')
  // Another app took its name.
  id='com.example.other'
  assert.equal(phase(),'copied','not known yet')
  await next.look()
  assert.equal(phase(),'offered')
  id=TO.app
  await next.look()
  assert.equal(phase(),'copied')
  fs.rmSync(join(lumen.root,'Applications',TO.name),{recursive:true})
  assert.equal(phase(),'offered')
  assert.equal(await lumen.call('upgrade-open'),false)
  lumen.did.length=0
  lumen.call('upgrade-start')
  await next.going()
  assert.deepEqual([phase(),lumen.did.includes('open'),fs.readdirSync(join(lumen.root,'Applications'))],['opening',true,[TO.name]])
  assert.notEqual(JSON.parse(fs.readFileSync(join(lumen.folder,'handover/from-lumen.json'),'utf8')).id,given.id)
  // Without an offer it still says when the data was copied.
  const last=setup(t),alone=last.open()
  await alone.look()
  last.call('upgrade-start')
  await alone.going()
  const {id:one}=JSON.parse(fs.readFileSync(join(last.folder,'handover/from-lumen.json'),'utf8'))
  fs.writeFileSync(join(last.folder,'handover/result.json'),JSON.stringify({form:1,id:one,state:'copied',records:1,at:'2026-12-25T06:00:00.000Z'}))
  fs.rmSync(join(last.root,'Applications',TO.name),{recursive:true})
  last.served[OFFER]=JSON.stringify(offer({number:4,systems:{}}))
  await last.open().look()
  assert.equal(last.call('upgrade').phase,'copied')
})

test('the result counts only with the id that was handed over, and after a copy a click copies nothing again',async t=>{
  const lumen=setup(t),app=lumen.open()
  await app.look()
  lumen.call('upgrade-start')
  await app.going()
  const result=join(lumen.folder,'handover/result.json')
  const {id}=JSON.parse(fs.readFileSync(join(lumen.folder,'handover/from-lumen.json'),'utf8'))
  const at='2026-12-25T06:00:00.000Z',right={form:1,id,state:'copied',records:12,at}
  const next=lumen.open()
  await next.look()
  const says=()=>{const {phase,notCopied}=lumen.call('upgrade');return [phase,notCopied]}
  assert.deepEqual(says(),['offered',false],'missing: the button is there again')
  for(const wrong of [{...right,id:'other'},{...right,id:undefined},{...right,form:2},{...right,at:'soon'},{...right,state:'done'},{...right,words:'x'.repeat(9000)},[],null]) {
    fs.writeFileSync(result,JSON.stringify(wrong))
    assert.deepEqual(says(),['offered',false],JSON.stringify(wrong)?.slice(0,200))
  }
  fs.writeFileSync(result,JSON.stringify({...right,state:'failed'}))
  assert.deepEqual(says(),['offered',true])
  fs.rmSync(result)
  fs.writeFileSync(join(lumen.root,'elsewhere'),JSON.stringify(right))
  fs.symlinkSync('../../elsewhere',result)
  assert.deepEqual(says(),['offered',false],'a link')
  assert.equal(await lumen.call('upgrade-open'),false)
  fs.rmSync(result)
  fs.writeFileSync(result,JSON.stringify(right))
  assert.deepEqual(lumen.call('upgrade'),{phase:'copied',at:Date.parse(at)})
  const before=lumen.did.length
  lumen.call('upgrade-start')
  assert.equal(next.going(),undefined)
  assert.equal(lumen.did.length,before)
  assert.equal(await lumen.call('upgrade-open'),true)
  lumen.programs.codesign=()=>{throw Error('changed')}
  assert.equal(await lumen.call('upgrade-open'),false,'the signature is checked here too')
})

test('a Tuturuuu that is there already is used or left, and never replaced',async t=>{
  for(const [version,phase,opens] of [['1.2.3','opening',true],['1.10.0','opening',true],['1.2.2','older',false],['one','failed',false]]) for(const at of ['Applications','Own']) {
    const lumen=setup(t,{mac:{plutil:args=>args[1]==='CFBundleIdentifier'?TO.app:version}}),app=lumen.open()
    const file=join(lumen.root,at,TO.name,'mine')
    fs.mkdirSync(join(file,'..'),{recursive:true})
    fs.writeFileSync(file,version)
    await app.look()
    lumen.call('upgrade-start')
    await app.going()
    assert.deepEqual([lumen.call('upgrade').phase,lumen.did.includes('open'),lumen.fetched.includes(ZIP),fs.readFileSync(file,'utf8')],[phase,opens,false,version],version+' '+at)
  }
  // Another app under the same name is not Tuturuuu. It stays, and Tuturuuu goes to the next place that is free.
  for(const both of [false,true]) {
    const lumen=setup(t,{mac:{plutil:args=>args[1]!=='CFBundleIdentifier'?'1.2.3':args.at(-1).includes('/upgrade/') || fs.existsSync(join(args.at(-1),'../MacOS'))?TO.app:'com.example.other'}}),app=lumen.open()
    const taken=(both?['Applications','Own']:['Applications']).map(name=>join(lumen.root,name,TO.name))
    for(const path of taken) fs.mkdirSync(path,{recursive:true})
    await app.look()
    lumen.call('upgrade-start')
    await app.going()
    assert.deepEqual([lumen.call('upgrade').phase,lumen.did.includes('open'),lumen.fetched.includes(ZIP)],both?['failed',false,false]:['opening',true,true])
    for(const path of taken) assert.deepEqual(fs.readdirSync(path),[])
    assert.equal(fs.existsSync(join(lumen.root,'Own',TO.name,'Contents')),!both)
  }
  const lumen=setup(t,{mac:{codesign() {throw Error('another signer')}}}),app=lumen.open()
  fs.mkdirSync(join(lumen.root,'Applications',TO.name))
  await app.look()
  lumen.call('upgrade-start')
  await app.going()
  assert.deepEqual([lumen.call('upgrade').phase,lumen.did.includes('open'),fs.existsSync(join(lumen.root,'Applications',TO.name))],['failed',false,true],'the same id from another signer')
})

test('it goes into the own Applications folder when the shared one is closed, and starts only with enough room',async t=>{
  const lumen=setup(t,{places:['nowhere/Applications','Own']}),app=lumen.open()
  await app.look()
  lumen.call('upgrade-start')
  await app.going()
  assert.deepEqual([lumen.call('upgrade').phase,fs.readdirSync(join(lumen.root,'Own'))],['opening',[TO.name]])
  const needs=zip.length*7+Math.ceil('invented'.length*1.2)+2*1024**3
  for(const [room,phase,missing] of [[needs,'opening',0],[needs-1,'space',1]]) {
    const next=setup(t,{room}),again=next.open()
    await again.look()
    next.call('upgrade-start')
    await again.going()
    assert.deepEqual([next.call('upgrade').phase,next.call('upgrade').missing,next.fetched.includes(ZIP)],[phase,missing,!missing])
    if(missing) untouched(next,'no room')
  }
})

test('updates say and do the same, whatever happens to the offer',async t=>{
  const said={}
  const silent=()=>new Promise(()=>{})
  for(const [what,to,small] of [['off',{address:'',name:'',app:'',signer:''},silent],['missing',TO,async()=>{throw Error('Release 404')}],['broken',TO,async()=>'<html>'],['slow',TO,silent]]) {
    const root=fs.mkdtempSync(join(tmpdir(),'beside-'))
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
    const handlers=new Map(),sent=[],origin='http://127.0.0.1:50100',updater=Object.assign(new EventEmitter(),{setFeedURL(){},checkForUpdates(){sent.push('system updater')}})
    const wc={mainFrame:{url:origin+'/'},isDestroyed:()=>false,send:(channel,value)=>{if(channel==='lumen:update') sent.push(value)},executeJavaScript:async()=>''}
    const win=Object.assign(new EventEmitter(),{isDestroyed:()=>false,webContents:wc})
    const fake={...electron,autoUpdater:updater,shell:{},ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},Notification:class{static isSupported(){return false}},Menu:{setApplicationMenu(){},buildFromTemplate:value=>value}}
    const given={electron:fake,'./upgrade-to.json':to,'./release-feed.cjs':{...require('./release-feed.cjs'),small,findUpdate:async(_fetch,_installed,_folder,{begun})=>{begun();return {version:'0.7.2',file:'update.zip'}},serveUpdate:async()=>({url:'http://127.0.0.1/',close(){}})},'./needs.cjs':{keepNeeds:()=>({held:()=>false,tooNew:async()=>null})}}
    for(const name of ['./release.cjs','./upgrade.cjs']) delete require.cache[require.resolve(name)]
    Module._load=function(name,...rest) {return Object.hasOwn(given,name)?given[name]:load.call(this,name,...rest)}
    try {require('./release.cjs').install(win,root,origin,async()=>{sent.push('finish')},async()=>({format:23}))} finally {Module._load=load}
    const call=name=>handlers.get('lumen:'+name)({sender:wc,senderFrame:wc.mainFrame})
    sent.push(call('status'),call('check'))
    await wait(20)
    updater.emit('update-downloaded',{},'','0.7.2')
    sent.push(call('install'))
    await wait(20)
    assert.throws(()=>handlers.get('lumen:upgrade-start')({sender:{},senderFrame:wc.mainFrame}),/Untrusted/)
    assert.equal(call('upgrade'),null,what)
    win.emit('closed')
    said[what]=sent
  }
  assert(said.off.includes('finish') && said.off.includes('system updater'))
  for(const what of ['missing','broken','slow']) assert.deepEqual(said[what],said.off,what)
})

test('every file that the packed app needs is packed, and nothing for trials',()=>{
  const list=fs.readFileSync(join(__dirname,'../release/package-mac.mjs'),'utf8')
  const seen=new Set()
  ;(function follow(name) {
    if(seen.has(name) || name==='native.cjs') return
    seen.add(name)
    if(name!=='package.json') assert(list.includes(`'${name}'`),name)
    if(name.endsWith('.cjs')) for(const [,next] of fs.readFileSync(join(__dirname,name),'utf8').matchAll(/'\.\/([\w-]+\.(?:cjs|json))'/g)) follow(next)
  })('main.cjs')
  for(const name of ['upgrade.cjs','offer.cjs','upgrade-to.json','release-key.json']) assert(seen.has(name),name)
  assert(!/stand-in|test\/upgrade/.test(list))
})
