const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {createServer,request}=require('node:http')
const {createHash,generateKeyPairSync,sign}=require('node:crypto')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {findUpdate,newer,serveUpdate,SOURCES}=require('./release-feed.cjs')

const OURS='https://tuturuuu.com/lumen/download/',GITHUB='https://github.com/tutur3u/platform/releases/download/'
const pair=generateKeyPairSync('ed25519')
const key=pair.publicKey.export({type:'spki',format:'der'}).toString('base64')
const zip=Buffer.alloc(300000,'lumen')
const ourZip=Buffer.alloc(300000,'ours!')
const sumsOf=bytes=>createHash('sha256').update(bytes).digest('hex')+'  Lumen-macos-arm64.zip\n'
const sums=sumsOf(zip)
const signed=(version,text)=>sign(null,Buffer.from(`lumen ${version}\n${text}`),pair.privateKey).toString('base64')
const short=[{...SOURCES[0],small:200,pace:200},SOURCES[1]]

/** Both places with version 0.6.0. A change is an answer, a function that makes one, or undefined for a missing file. */
function places(ours={},github={}) {
  const at=(newest,folder,bytes)=>({[newest[0]]:JSON.stringify(newest[1]),[folder+'SHA256SUMS']:sumsOf(bytes),
    [folder+'SHA256SUMS.sig']:signed('0.6.0',sumsOf(bytes)),[folder+'Lumen-macos-arm64.zip']:bytes})
  const named=(folder,changes)=>Object.fromEntries(Object.entries(changes).map(([name,value])=>
    [/^(latest-2\.json|lumen-latest\/.*)$/.test(name)?name:folder+name,value]))
  const files={[OURS]:new Map(Object.entries({...at(['latest-2.json',{version:'0.6.0'}],'0.6.0/',ourZip),...named('0.6.0/',ours)})),
    [GITHUB]:new Map(Object.entries({...at(['lumen-latest/releases-2.json',{currentRelease:'0.6.0'}],'lumen-v0.6.0/',zip),...named('lumen-v0.6.0/',github)}))}
  const asked=[]
  return {asked,from:()=>[...new Set(asked.map(([place])=>place))],async fetch(url,init) {
    const base=[OURS,GITHUB].find(place=>url.startsWith(place))
    assert(base,url)
    asked.push([base===OURS?'ours':'github',url.slice(base.length)])
    if(base===OURS) assert.deepEqual([init.redirect,init.credentials],['error','omit'])
    assert.equal(init.headers,undefined)
    assert.equal(init.cache,'no-store')
    const answer=files[base].get(url.slice(base.length))
    if(typeof answer==='function') return answer(init.signal)
    return answer===undefined?new Response(null,{status:404}):new Response(answer)
  }}
}
const never=()=>new Promise(()=>{})
/** Sends the start of a file and then nothing more, whatever the signal says. */
const stuck=()=>new Response(new ReadableStream({start(to) {to.enqueue(ourZip.subarray(0,1000))}}))
const broken=()=>new Response(new ReadableStream({start(to) {to.enqueue(ourZip.subarray(0,1000))},pull(to) {to.error(Error('gone'))}}))

function setup(t) {
  const root=fs.mkdtempSync(join(tmpdir(),'release-feed-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const folder=join(root,'update')
  return {folder,find:(at,installed='0.5.9',sources=SOURCES)=>findUpdate(at.fetch,installed,folder,undefined,key,sources)}
}

test('a version comes from our own address, and GitHub is not asked',{timeout:20000},async t=>{
  const {find}=setup(t),at=places()
  const found=await find(at)
  assert.equal(found.version,'0.6.0')
  assert.deepEqual(fs.readFileSync(found.file),ourZip)
  assert.deepEqual(at.asked,['latest-2.json','0.6.0/SHA256SUMS','0.6.0/SHA256SUMS.sig','0.6.0/Lumen-macos-arm64.zip'].map(path=>['ours',path]))
})

test('whatever goes wrong at our address, every file then comes from GitHub',{timeout:20000},async t=>{
  const {find}=setup(t)
  const file='Lumen-macos-arm64.zip'
  for(const [what,ours] of Object.entries({
    'nothing there':{'latest-2.json':undefined},
    'no connection':{'latest-2.json':()=>{throw Error('offline')}},
    'no answer':{'latest-2.json':never},
    'no text':{'latest-2.json':'<html>'},'no object':{'latest-2.json':'null'},'a number':{'latest-2.json':'{"version":6}'},
    'a path':{'latest-2.json':'{"version":"0.6.0/../0.6.0"}'},'not strict':{'latest-2.json':'{"version":"0.06.0"}'},
    'too large':{'latest-2.json':'{"version":"0.6.0"}'+' '.repeat(1024)},
    'no checksums':{SHA256SUMS:undefined},'no signature':{'SHA256SUMS.sig':undefined},'a slow signature':{'SHA256SUMS.sig':stuck},
    'a wrong signature':{'SHA256SUMS.sig':'bm90IGEgc2lnbmF0dXJl'},'the signature of another version':{'SHA256SUMS.sig':signed('0.5.0',sumsOf(ourZip))},
    'other checksums':{SHA256SUMS:sums},'huge checksums':{SHA256SUMS:sumsOf(ourZip)+' '.repeat(65536)},
    'no file':{[file]:undefined},'a damaged file':{[file]:'other'},'half a file':{[file]:ourZip.subarray(0,150000)},
    'a lost connection':{[file]:broken},'a file that stops':{[file]:stuck},
  })) {
    const at=places(ours),found=await find(at,'0.5.9',short)
    assert.deepEqual(fs.readFileSync(found.file),zip,what)
    const first=at.asked.findIndex(([place])=>place==='github')
    assert.deepEqual(at.asked.slice(first),['lumen-latest/releases-2.json','lumen-v0.6.0/SHA256SUMS','lumen-v0.6.0/SHA256SUMS.sig',`lumen-v0.6.0/${file}`].map(path=>['github',path]),what)
  }
})

test('a real server that takes the question and goes silent, or stops halfway, never holds Lumen up',{timeout:20000},async t=>{
  const {find,folder}=setup(t),at=places()
  let silent,both
  const server=createServer(async (request,response)=>{
    const [,place,...rest]=request.url.split('/'),path=rest.join('/'),base=place==='ours'?OURS:GITHUB
    const answer=await at.fetch(base+path,{...(base===OURS && SOURCES[0].init),cache:'no-store'})
    const body=Buffer.from(await answer.arrayBuffer())
    if((place==='ours' || both) && path.endsWith(silent.file)) {
      if(silent.sends) response.writeHead(200,{'content-length':body.length}).write(body.subarray(0,silent.sends))
      return
    }
    response.writeHead(answer.status).end(body)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close();server.closeAllConnections()})
  const real={fetch:(url,init)=>fetch(url.replace(OURS,`http://127.0.0.1:${server.address().port}/ours/`).replace(GITHUB,`http://127.0.0.1:${server.address().port}/github/`),init)}
  for(silent of [{file:'latest-2.json'},{file:'latest-2.json',sends:3},{file:'.sig'},{file:'.sig',sends:9},{file:'.zip'},{file:'.zip',sends:150000}]) {
    both=false
    assert.deepEqual(fs.readFileSync((await find(real,'0.5.9',short)).file),zip,JSON.stringify(silent))
    both=true
    if(silent.file==='latest-2.json') continue
    fs.rmSync(folder,{recursive:true})
    await assert.rejects(find(real,'0.5.9',short.map(source=>({...source,small:200,pace:200}))),/too slow/,JSON.stringify(silent))
    assert.equal(fs.existsSync(folder),false)
  }
})

test('a slow line leaves our address, starts the file anew at GitHub and finishes there',{timeout:20000},async t=>{
  const {find}=setup(t)
  // Six pieces, each well within the time in which GitHub may not stand still, take three of these times together.
  const drip=bytes=>()=>new Response(new ReadableStream({async pull(to) {
    const at=this.at??0
    if(at>=bytes.length) return to.close()
    await new Promise(resolve=>setTimeout(resolve,150))
    to.enqueue(bytes.subarray(at,this.at=at+50000))
  }}))
  const at=places({'Lumen-macos-arm64.zip':drip(ourZip)},{'Lumen-macos-arm64.zip':drip(zip)})
  const found=await find(at,'0.5.9',[short[0],{...SOURCES[1],pace:300}])
  assert.deepEqual(fs.readFileSync(found.file),zip)
  assert.deepEqual(at.asked.filter(([,path])=>path.endsWith('.zip')).map(([place])=>place),['ours','github'])
})

test('when our address names nothing newer, GitHub is asked, and what is newer there comes whole from there',{timeout:20000},async t=>{
  const {find,folder}=setup(t)
  const named=version=>({'latest-2.json':JSON.stringify({version})})
  for(const [what,ours] of Object.entries({same:named('0.5.9'),older:named('0.5.8'),silent:{'latest-2.json':never}})) {
    const at=places(ours),found=await find(at,'0.5.9',short)
    assert.equal(found?.version,'0.6.0',what)
    assert.deepEqual(fs.readFileSync(found.file),zip,what)
    assert.deepEqual(at.asked,[['ours','latest-2.json'],...['lumen-latest/releases-2.json','lumen-v0.6.0/SHA256SUMS','lumen-v0.6.0/SHA256SUMS.sig','lumen-v0.6.0/Lumen-macos-arm64.zip'].map(path=>['github',path])],what)
    fs.rmSync(folder,{recursive:true})
    for(const wrong of [{'SHA256SUMS.sig':signed('0.5.9',sums)},{'Lumen-macos-arm64.zip':'other'}]) {
      await assert.rejects(find(places(ours,wrong),'0.5.9',short),/not signed|differs/,what+': found and refused is not up to date')
      assert.equal(fs.existsSync(folder),false)
    }
  }
})

test('nothing is newer when both say so, or ours does and GitHub fails, and an older version is never taken',{timeout:20000},async t=>{
  const {find,folder}=setup(t),both=short.map(source=>({...source,small:200}))
  for(const installed of ['0.6.0','0.6.1','0.10.0','1.0.0']) for(const github of [{},{'lumen-latest/releases-2.json':undefined},{'lumen-latest/releases-2.json':'<html>'},{'lumen-latest/releases-2.json':never}]) {
    const at=places({},github)
    assert.equal(await find(at,installed,both),undefined)
    assert.deepEqual(at.asked,[['ours','latest-2.json'],['github','lumen-latest/releases-2.json']])
  }
  assert.equal(await find(places({'latest-2.json':undefined}),'0.6.1'),undefined)
  assert.equal(fs.existsSync(folder),false)
  assert.equal(newer('0.10.0','0.9.9'),true)
  assert.throws(()=>newer('v0.6.0','0.5.0'),/Invalid/)
})

test('only a version whose checksums carry the release signature is kept, and GitHub says what was wrong',{timeout:20000},async t=>{
  const {find,folder}=setup(t)
  const newest='{"currentRelease":"0.6.0"}',long=sums.padEnd(65537)
  for(const [changes,reason] of [
    [{'SHA256SUMS.sig':undefined},/Release 404/],
    [{'SHA256SUMS.sig':'bm90IGEgc2lnbmF0dXJl'},/not signed/],
    [{'SHA256SUMS.sig':signed('0.5.0',sums)},/not signed/],
    [{SHA256SUMS:sumsOf('other')},/not signed/],
    [{SHA256SUMS:sums+sums,'SHA256SUMS.sig':signed('0.6.0',sums+sums)},/Invalid checksums/],
    [{'Lumen-macos-arm64.zip':'other'},/differs/],
    [{'Lumen-macos-arm64.zip':undefined},/Release 404/],
    [{'lumen-latest/releases-2.json':newest.padEnd(65537)},/too large/],
    [{SHA256SUMS:long,'SHA256SUMS.sig':signed('0.6.0',long)},/too large/],
    [{'SHA256SUMS.sig':signed('0.6.0',sums).padEnd(65537)},/too large/],
  ]) for(const ours of [{'latest-2.json':undefined},{'Lumen-macos-arm64.zip':'damaged'}]) {
    await assert.rejects(find(places(ours,changes)),reason)
    assert.equal(fs.existsSync(folder),false)
    await new Promise(resolve=>setTimeout(resolve,20))
    assert.equal(fs.existsSync(folder),false,'nothing comes back afterwards')
  }
  await assert.rejects(findUpdate(places().fetch,'0.5.9',folder),/not signed/,'the pinned key is not the test key')
  const most=await find(places({'latest-2.json':undefined},{'lumen-latest/releases-2.json':newest.padEnd(65536)}))
  assert.deepEqual(fs.readFileSync(most.file),zip,'the largest file that is allowed')
})

test('what GitHub names beside the version is handed on, and nothing about it stops an update',{timeout:20000},async t=>{
  const {folder}=setup(t)
  const look=(at,installed,notice)=>findUpdate(at.fetch,installed,folder,{notice},key)
  const beside=(notice,version='0.6.0')=>({'lumen-latest/releases-2.json':JSON.stringify({currentRelease:version,notice})})
  const got=[],take=value=>got.push(value)
  const at=places({'latest-2.json':'{"version":"0.6.0","notice":{"text":"ours"}}'},beside({text:'theirs'}))
  assert.equal(await look(at,'0.6.0',take),undefined)
  assert.deepEqual(got.splice(0),[{text:'theirs'}],'only GitHub\'s file has one')
  assert.deepEqual(at.asked,[['ours','latest-2.json'],['github','lumen-latest/releases-2.json']],'no question more than without it')
  assert.equal(await look(places({'latest-2.json':'{"version":"0.6.0"}'}),'0.6.0',take),undefined)
  assert.deepEqual(got,[],'nothing to hand on')
  for(const notice of ['x',7,[],{text:'theirs'}]) {
    const found=await look(places({'latest-2.json':undefined},beside(notice)),'0.5.9',()=>{throw Error('refused')})
    assert.deepEqual(fs.readFileSync(found.file),zip)
  }
  await assert.rejects(look(places({'latest-2.json':undefined},beside({text:'theirs'},'new')),'0.5.9',take),/Invalid/)
})

test('a version that is held back is not downloaded, and a later one at GitHub still is',{timeout:20000},async t=>{
  const {folder}=setup(t)
  const look=(at,back)=>findUpdate(at.fetch,'0.5.9',folder,{held:version=>back.includes(version)},key)
  const at=places()
  assert.equal(await look(at,['0.6.0']),undefined)
  assert.deepEqual(at.asked,[['ours','latest-2.json'],['github','lumen-latest/releases-2.json']])
  assert.equal(fs.existsSync(folder),false)
  const found=await look(places({'latest-2.json':'{"version":"0.5.10"}'}),['0.5.10'])
  assert.equal(found.version,'0.6.0')
  assert.deepEqual(fs.readFileSync(found.file),zip)
})

test('an older Lumen is led to 0.7.3 and no further, and 0.7.3 finds what came after it',{timeout:20000},async t=>{
  const {folder}=setup(t),bytes=version=>Buffer.from('Lumen '+version)
  const files=new Map([[OURS+'latest.json','{"version":"0.7.3"}'],[GITHUB+'lumen-latest/releases.json','{"currentRelease":"0.7.3"}'],
    [OURS+'latest-2.json','{"version":"0.8.0"}'],[GITHUB+'lumen-latest/releases-2.json','{"currentRelease":"0.8.0"}']])
  for(const version of ['0.7.3','0.8.0']) for(const at of [`${OURS}${version}/`,`${GITHUB}lumen-v${version}/`]) {
    const text=sumsOf(bytes(version))
    files.set(at+'SHA256SUMS',text).set(at+'SHA256SUMS.sig',signed(version,text)).set(at+'Lumen-macos-arm64.zip',bytes(version))
  }
  // Exactly the addresses that are built into the versions before 0.7.3.
  const before=[{...SOURCES[0],newest:OURS+'latest.json'},{...SOURCES[1],newest:GITHUB+'lumen-latest/releases.json'}]
  for(const lost of [undefined,OURS,GITHUB]) {
    const look=async(installed,sources)=>{
      const found=await findUpdate(async url=>files.has(url) && !(lost && url.startsWith(lost))?new Response(files.get(url)):new Response(null,{status:404}),
        installed,folder,undefined,key,sources)
      if(found) assert.deepEqual(fs.readFileSync(found.file),bytes(found.version))
      return found?.version
    }
    for(const installed of ['0.6.5','0.7.0','0.7.1']) assert.equal(await look(installed,before),'0.7.3',lost)
    // The ones before 0.6.5 ask GitHub alone, at the same address.
    if(lost!==GITHUB) for(const installed of ['0.5.2','0.6.2']) assert.equal(await look(installed,before.slice(1)),'0.7.3',lost)
    assert.equal(await look('0.7.3',before),undefined)
    assert.equal(await look('0.7.3',SOURCES),'0.8.0',lost)
  }
})

test('the checked file is served to this Mac only, at an address that cannot be guessed',{timeout:20000},async t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'release-feed-'))
  const file=join(root,'update.zip')
  fs.writeFileSync(file,zip)
  const serving=await serveUpdate(file,'0.6.0')
  t.after(()=>{serving.close();fs.rmSync(root,{recursive:true,force:true})})
  assert.match(serving.url,/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}\/feed\.json$/)
  const feed=await (await fetch(serving.url)).json()
  assert.equal(feed.currentRelease,'0.6.0')
  assert.deepEqual(Buffer.from(await (await fetch(feed.releases[0].updateTo.url)).arrayBuffer()),zip)
  const {origin,port,pathname}=new URL(serving.url)
  assert.equal((await fetch(origin+'/feed.json')).status,404)
  const status=await new Promise((resolve,reject)=>request({port,host:'127.0.0.1',path:pathname,headers:{host:'example.com'}},
    response=>{response.resume();resolve(response.statusCode)}).on('error',reject).end())
  assert.equal(status,404)
})
