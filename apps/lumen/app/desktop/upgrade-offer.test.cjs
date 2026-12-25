const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const {createHash,generateKeyPairSync}=require('node:crypto')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {readOffer}=require('./offer.cjs')

const pair=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519')
const publicOf=({publicKey})=>publicKey.export({type:'spki',format:'der'}).toString('base64'),pemOf=({privateKey})=>privateKey.export({type:'pkcs8',format:'pem'})
const key=publicOf(pair),sum=text=>createHash('sha256').update(text).digest('hex')
const TO={address:'https://tuturuuu.com/{version}/T.zip',name:'T.app',app:'com.example.t',signer:'anchor apple generic'}
const now=Date.parse('2026-12-26T01:00:00Z'),on={number:'1',until:'2027-01-08'}
function folder(t) {
  const root=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'offer-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}

test('everything about the app comes from the zip, and only one that Lumen would accept is offered',async t=>{
  const {readApp}=await import('../release/upgrade-offer.mjs')
  const zip=join(folder(t),'T.zip')
  fs.writeFileSync(zip,'zip')
  let at
  const mac=(change={})=>{
    const programs={
      tar(args) {
        at=args.at(-1)
        fs.mkdirSync(join(at,'T.app/Contents/Resources'),{recursive:true})
        fs.writeFileSync(join(at,'T.app/Contents/Resources/lumen-takeover.json'),'{"formats":[21,23]}')
      },
      codesign() {},spctl() {},plutil:args=>({CFBundleIdentifier:TO.app,CFBundleShortVersionString:'1.2.3',LSMinimumSystemVersion:'13.0'})[args[1]]+'\n',...change}
    return (file,args)=>programs[file.split('/').at(-1)](args) ?? ''
  }
  assert.deepEqual(await readApp(zip,TO,mac()),{version:'1.2.3',size:3,sha256:sum('zip'),macos:'13.0',formats:[21,23]})
  assert.equal(fs.existsSync(at),false,'the unpacked app goes again')
  const unpack=(args,more)=>{mac()('/usr/bin/tar',args);more(args.at(-1))}
  for(const [what,change,reason] of [
    ['a wrong signer',{codesign() {throw Error('requirement')}},/requirement/],['not approved by Apple',{spctl() {throw Error('rejected')}},/rejected/],
    ['another app',{plutil:()=>'com.example.other'},/another app/],['more than the app',{tar:args=>unpack(args,to=>fs.writeFileSync(join(to,'more'),''))},/exactly/],
    ['nothing about the data',{tar:args=>unpack(args,to=>fs.rmSync(join(to,'T.app/Contents/Resources/lumen-takeover.json')))},/which data/],
    ['a zip that changes',{spctl() {fs.appendFileSync(zip,'x')}},/changed/],
  ]) {
    await assert.rejects(readApp(zip,TO,mac(change)),reason,what)
    assert.equal(fs.existsSync(at),false,what)
  }
  await assert.rejects(readApp(zip,{...TO,signer:''},mac()),/not filled in/)
})

test('only the text whose sum was given is signed, with the release key and a higher number',async()=>{
  const {planOffer,signOffer}=await import('../release/upgrade-offer.mjs')
  const app={version:'1.2.3',size:3,sha256:sum('zip'),macos:'13.0',formats:[21,23]}
  const text=planOffer(app,on,key,now),first=signOffer(text,sum(text),()=>pemOf(pair),key)
  assert.deepEqual(readOffer(first,key),{number:1,until:'2027-01-08',systems:{'mac-arm64':app}})
  const back=planOffer(undefined,{...on,number:'2',before:first},key,now)
  assert.deepEqual(readOffer(signOffer(back,sum(back),()=>pemOf(pair),key),key).systems,{})
  let opened=0
  for(const agreed of [undefined,'',sum(back),sum(text).toUpperCase()]) assert.throws(()=>signOffer(text,agreed,()=>{opened++},key),/Nothing was signed/)
  assert.equal(opened,0,'the key is not even opened')
  assert.throws(()=>signOffer(text,sum(text),()=>pemOf(other),key),/not the release key/)
  assert.throws(()=>signOffer(text,sum(text),()=>'SECRET WORDS',key),error=>/cannot be read/.test(error.message) && !/SECRET/.test(String(error.stack)))
  for(const bad of [{...app,version:'1.2'},{...app,macos:''},{...app,formats:[23,21]},{...app,formats:undefined}]) {
    const plan=planOffer(bad,on,key,now)
    assert.throws(()=>signOffer(plan,sum(plan),()=>pemOf(pair),key),/not accept/,JSON.stringify(bad))
  }
  for(const [change,reason] of [[{number:'1',before:first},/already out/],[{number:'0'},/--number/],[{number:undefined},/--number/],[{until:'2027-02-30'},/--until/],
    [{until:'2026-12-25'},/30 days/],[{until:'2027-03-01'},/30 days/],[{number:'2',before:{...first,signature:'x'}},/not valid/]]) assert.throws(()=>planOffer(app,{...on,...change},key,now),reason)
})

test('the command signs nothing by accident, and never shows the key',t=>{
  // A small copy of Lumen that trusts the test key.
  const root=folder(t),put=(name,text)=>{fs.mkdirSync(join(root,name,'..'),{recursive:true});fs.writeFileSync(join(root,name),text)}
  for(const name of ['release/upgrade-offer.mjs','desktop/offer.cjs','desktop/notice.cjs','desktop/release-feed.cjs','desktop/upgrade-to.json']) put(name,fs.readFileSync(join(__dirname,'..',name)))
  put('desktop/release-key.json',JSON.stringify({ed25519:key}))
  put('key',pemOf(pair))
  put('other-key',pemOf(other))
  const until=new Date(Date.now()+864e6).toISOString().slice(0,10),out=join(root,'out.json')
  const run=(...args)=>{
    const {status,stdout,stderr}=spawnSync(process.execPath,[join(root,'release/upgrade-offer.mjs'),...args],{encoding:'utf8',env:{PATH:process.env.PATH}})
    for(const name of ['key','other-key']) assert(!(stdout+stderr).includes(fs.readFileSync(join(root,name),'utf8').split('\n')[1]),'the key is never shown')
    return {status,said:stdout+stderr}
  }
  const plan=['--take-back','--number','2','--until',until,'--first']
  const dry=run(...plan)
  assert.equal(dry.status,0,dry.said)
  const [,text]=/^Text: +(.+)$/m.exec(dry.said),[,agreed]=/^SHA-256: ([0-9a-f]{64})$/m.exec(dry.said)
  assert.equal(agreed,sum(text))
  assert.equal(fs.existsSync(out),false)
  const signing=(sha,name='key')=>['--sign',sha,'--key',join(root,name),'--write',out]
  for(const args of [[...plan,...signing('0'.repeat(64))],[...plan,...signing(agreed,'other-key')],[...plan,...signing(agreed).slice(0,4)],[...plan,'--sign',agreed],plan.slice(0,-1),[...plan,'T.zip'],plan.slice(1),[...plan,'--after','x']]) {
    const {status,said}=run(...args)
    assert.notEqual(status,0,said)
    assert.equal(fs.existsSync(out),false)
  }
  const done=run(...plan,...signing(agreed))
  assert.equal(done.status,0,done.said)
  assert.deepEqual(readOffer(JSON.parse(fs.readFileSync(out,'utf8')),key),{number:2,until,systems:{}})
  assert.notEqual(run(...plan,...signing(agreed)).status,0,'it writes over nothing')
})
