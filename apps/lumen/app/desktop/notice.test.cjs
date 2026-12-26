const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {generateKeyPairSync,sign}=require('node:crypto')
const {spawnSync}=require('node:child_process')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {keepNotice,readNotice}=require('./notice.cjs')

const pair=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519')
const key=pair.publicKey.export({type:'spki',format:'der'}).toString('base64')
const good={number:3,until:'2027-01-24',systems:['mac-arm64','linux-x64'],data:'stays'}
const signed=(text,{by=pair,prefix='lumen-notice 1\n'}={})=>({text,signature:sign(null,Buffer.from(prefix+text),by.privateKey).toString('base64')})
const notice=(change={},how)=>signed(JSON.stringify({...good,...change}),how)
const until=Date.parse('2027-01-25T00:00:00Z')

function setup(t) {
  const root=fs.mkdtempSync(join(tmpdir(),'notice-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file=join(root,'notice.json')
  let now=until-1000
  return {root,file,at:value=>{now=value},open:(system='mac-arm64')=>keepNotice(file,{key,system,now:()=>now})}
}

test('only a notice signed as a notice, and of exactly the known form, says anything',()=>{
  assert.deepEqual(readNotice(notice(),key),good)
  assert.deepEqual(readNotice(notice({systems:[]}),key).systems,[])
  const text=JSON.stringify(good)
  for(const [what,value] of Object.entries({
    nothing:undefined,'no object':'x',null:null,'no signature':{text},'an empty signature':{text,signature:''},
    'another key':notice({},{by:other}),'signed as a release':notice({},{prefix:'lumen 0.6.6\n'}),'signed without a prefix':notice({},{prefix:''}),
    'a changed text':{...notice(),text:text.replace('stays','move')},'a changed signature':{text,signature:'A'.repeat(86)+'=='},
    'no JSON':signed('stays'),'a list':signed('[]'),'null inside':signed('null'),'too long':signed(text+' '.repeat(512)),
    'a text of its own':notice({words:'Hello'}),'an address of its own':notice({url:'https://example.com'}),'a field missing':signed('{"number":1}'),
    'an unknown text':notice({data:'gone'}),'an unknown system':notice({systems:['mac-arm64','mac-x64']}),'a system twice':notice({systems:['mac-arm64','mac-arm64']}),
    'systems as a word':notice({systems:'mac-arm64'}),'number 0':notice({number:0}),'a broken number':notice({number:1.5}),'a number as text':notice({number:'3'}),
    'no day':notice({until:'soon'}),'a day that is none':notice({until:'2027-02-30'}),'a day with a time':notice({until:'2027-01-24T10:00:00Z'}),
  })) assert.equal(readNotice(value,key),undefined,what)
  assert.equal(readNotice(notice()),undefined,'the pinned key is not the test key')
})

test('a notice is for its systems and until its last day, is shown once per version, and stays after a restart',t=>{
  const {open,at,file}=setup(t),mac=open()
  assert.equal(mac.status('0.6.6'),null)
  mac.shown('0.6.6')
  assert.equal(fs.existsSync(file),false,'nothing is kept without a notice')
  mac.take(notice())
  assert.deepEqual(mac.status('0.6.6'),{data:'stays',shown:false})
  assert.equal(fs.statSync(file).mode&0o777,0o600)
  mac.shown('0.6.6')
  assert.deepEqual(open().status('0.6.6'),{data:'stays',shown:true})
  assert.deepEqual(open().status('0.6.7'),{data:'stays',shown:false})
  assert.deepEqual(open('linux-x64').status('0.6.7'),{data:'stays',shown:false})
  assert.equal(open('windows-x64').status('0.6.6'),null)
  at(until)
  assert.equal(mac.status('0.6.6'),null,'also while Lumen stays open')
  assert.equal(open().status('0.6.6'),null)
  assert.deepEqual(fs.readdirSync(join(file,'..')),['notice.json'])
})

test('only a higher number changes it, so an old notice never comes back after it was taken back',t=>{
  const {open,file}=setup(t),mac=open()
  mac.take(notice())
  mac.shown('0.6.6')
  for(const value of [notice({number:2,data:'move'}),notice({data:'move'}),notice({number:9,data:'move'},{by:other}),undefined,{}]) mac.take(value)
  assert.equal(mac.status('0.6.6').data,'stays')
  mac.take(notice({number:4,data:'move'}))
  assert.deepEqual(mac.status('0.6.6'),{data:'move',shown:true},'a new number is no reason to show it again')
  mac.take(notice({number:5,systems:[]}))
  assert.equal(mac.status('0.6.6'),null)
  for(const kept of [mac,open()]) {
    kept.take(notice())
    assert.equal(kept.status('0.6.6'),null)
  }
  for(const text of ['','null','[]','{"text":1}',JSON.stringify({...notice({number:8}),text:JSON.stringify({...good,number:8,data:'move'})})]) {
    fs.writeFileSync(file,text)
    assert.equal(open().status('0.6.6'),null,'a changed file says nothing: '+text)
  }
})

test('the signing script makes what the app accepts, and refuses mistakes',async t=>{
  const {planNotice,signNotice}=await import('../release/notice.mjs')
  const {root,open}=setup(t),now=Date.parse('2026-12-25T01:00:00Z')
  const feed={currentRelease:'0.6.6',releases:[{version:'0.6.6'}]},on={number:'1',until:'2027-01-24',systems:'mac-arm64',data:'stays'}
  const first=signNotice(feed,planNotice(feed,on,key,now),pair.privateKey,key)
  assert.deepEqual([first.currentRelease,first.releases],[feed.currentRelease,feed.releases])
  const mac=open()
  mac.take(first.notice)
  assert.deepEqual(mac.status('0.6.6'),{data:'stays',shown:false})
  mac.take(signNotice(first,planNotice(first,{...on,number:'2',systems:'none'},key,now),pair.privateKey,key).notice)
  assert.equal(mac.status('0.6.6'),null)
  for(const [change,reason] of [
    [{number:'1'},/already out/],[{number:'0'},/--number/],[{number:undefined},/--number/],[{number:'2',systems:undefined},/--systems/],[{number:'2',systems:'mac'},/--systems/],
    [{number:'2',data:'Hello'},/--data/],[{number:'2',until:'tomorrow'},/--until/],[{number:'2',until:'2027-02-30'},/--until/],[{number:'2',until:'2026-12-24'},/90 days/],[{number:'2',until:'2027-06-01'},/90 days/],
  ]) assert.throws(()=>planNotice(first,{...on,...change},key,now),reason)
  assert.throws(()=>planNotice({...first,notice:notice({},{by:other})},{...on,number:'2'},key,now),/not valid/)
  assert.throws(()=>planNotice({version:'0.6.6'},on,key,now),/not a releases\.json/)
  assert.throws(()=>signNotice(feed,planNotice(feed,on,key,now),other.privateKey,key),/release key/)

  const file=join(root,'releases.json'),out=join(root,'new.json'),pem=join(root,'key')
  fs.writeFileSync(file,JSON.stringify(feed))
  fs.writeFileSync(pem,pair.privateKey.export({type:'pkcs8',format:'pem'}))
  const soon=new Date(Date.now()+864e6).toISOString().slice(0,10)
  const linked=join(root,'linked')
  fs.symlinkSync(join(__dirname,'..'),linked)
  const run=(...args)=>spawnSync(process.execPath,[join(linked,'release/notice.mjs'),file,'--number','1','--until',soon,'--systems','mac-arm64','--data','stays',...args],{encoding:'utf8',env:{PATH:process.env.PATH,LUMEN_RELEASE_KEY:pem}})
  const dry=run()
  assert.deepEqual([dry.status,dry.stdout.includes('Would sign {"number":1')],[0,true],dry.stderr)
  assert.deepEqual(fs.readdirSync(root).sort(),['key','linked','notice.json','releases.json'],'a dry run writes nothing')
  const wrong=run('--write',out)
  assert.match(wrong.stderr,/Is this the release key/)
  assert.equal(fs.existsSync(out),false,'the test key is not the release key')

  // Mac apps before 0.7.3 read releases.json, so nothing above 0.7.3 gets that name.
  const newer=JSON.stringify({...feed,currentRelease:'0.7.4'})
  fs.writeFileSync(file,newer)
  assert.match(run().stderr,/never names a version above 0\.7\.3/)
  const second=join(root,'releases-2.json')
  fs.writeFileSync(second,newer)
  const ask=(...args)=>spawnSync(process.execPath,[join(linked,'release/notice.mjs'),second,'--number','1','--until',soon,'--systems','mac-arm64','--data','stays',...args],{encoding:'utf8',env:{PATH:process.env.PATH,LUMEN_RELEASE_KEY:pem}})
  assert.equal(ask().status,0)
  fs.mkdirSync(join(root,'new'))
  assert.match(ask('--write',join(root,'new/releases.json')).stderr,/never names a version above 0\.7\.3/)
  assert.deepEqual(fs.readdirSync(join(root,'new')),[])
  assert.match(ask('--write',join(root,'new/releases-2.json')).stderr,/Is this the release key/)
})
