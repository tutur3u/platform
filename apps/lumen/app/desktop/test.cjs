const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {join} = require('node:path')
const {tmpdir} = require('node:os')
const {spawn,execFileSync} = require('node:child_process')
const {once} = require('node:events')
const {setTimeout:delay} = require('node:timers/promises')
const {PLAIN,launch,stablePort} = require('./service.cjs')
const {allowed,exported,external,switched} = require('./policy.cjs')
const binary = join(__dirname,'lumen-darwin-arm64')
const fresh = ()=>fs.mkdtempSync(join(tmpdir(),'nightly-'))
function gone(pid) {
  assert.throws(()=>process.kill(-pid,0),{code:'ESRCH'})
}
test('only the owned HTTP origin',()=>{
  const base='http://127.0.0.1:4848'
  assert(allowed(base+'/#/graph',base))
  for(const u of ['file:///tmp','https://example.com',base+'@example.com','http://localhost:4848','http://127.0.0.1:4747','blob:'+base+'/x','javascript:alert(1)']) assert(!allowed(u,base))
})
test('only the page\'s own exports and plain https links leave the window',()=>{
  const base='http://127.0.0.1:4848'
  assert(exported('blob:'+base+'/id',base))
  for(const u of ['blob:https://example.com/id',base+'/file','blob:'+base+'0/id',undefined]) assert(!exported(u,base))
  assert(external('https://tuturuuu.com/download'))
  for(const u of ['http://example.com','file:///etc/passwd','lumen://open','https://user@example.com','javascript:alert(1)','']) assert(!external(u))
})
test('an installed app accepts no switches',()=>{
  assert(!switched(['/Applications/Lumen.app/Contents/MacOS/Lumen']))
  assert(!switched(['Lumen','/tmp/a-file']))
  for(const arg of ['--remote-debugging-port=9222','--remote-debugging-pipe','-remote-debugging-port=9222','--inspect','--renderer-cmd-prefix=/tmp/x','-e']) assert(switched(['Lumen','a',arg]))
})
test('a public start is empty and keeps its address across restarts',async t=>{
  const root=fresh()
  const origins=[]
  for(let i=0;i<2;i++) {
    const run=launch(root,binary,{sample:false,port:await stablePort(root)})
    t.after(()=>run.stop().then(()=>{}))
    const conn=await run.ready
    assert.deepEqual(conn.workshop,{created:0,linked:0})
    assert(!fs.existsSync(join(root,'workshop-v1')))
    origins.push(conn.origin)
    assert.equal(await run.stop(),0)
    gone(conn.pid)
  }
  assert.equal(origins[0],origins[1])
})
test('keeps the looks and layouts chosen in the window after Lumen quits',()=>{
  const main=fs.readFileSync(join(__dirname,'main.cjs'),'utf8')
  assert.match(main,/fromPartition\('persist:/)
})

test('a busy or damaged saved port is replaced',async t=>{
  const root=fresh()
  const first=await stablePort(root)
  assert.equal(await stablePort(root),first)
  const holder=require('node:net').createServer().listen(first,'127.0.0.1')
  await once(holder,'listening')
  t.after(()=>holder.close())
  assert.notEqual(await stablePort(root),first)
  for(const bad of ['4747','80','x','99999']) {
    fs.writeFileSync(join(root,'port'),bad)
    assert.notEqual(String(await stablePort(root)),bad)
  }
})
test('independent service, edited task, failed candidate and restart',async t=>{
  const root=fresh()
  const control=launch(fresh(),binary)
  t.after(()=>control.stop().then(()=>{}))
  const other=await control.ready
  const first=launch(root,binary)
  t.after(()=>first.stop().then(()=>{}))
  const a=await first.ready
  assert.equal(a.workshop.created,8)
  assert.equal(a.workshop.linked,9)
  assert.notEqual(a.origin,other.origin)
  const route='/records/'+a.workshop.refs.get('demo-05')
  const record=await a.api(route)
  await a.api(route,{data:{...record.data,status:'In progress'}},'PUT')
  assert.equal(await first.stop(),0)
  gone(a.pid)
  const failed=launch(root,join(root,'missing'))
  await assert.rejects(failed.ready)
  assert.equal(await failed.closed,1)
  const second=launch(root,binary)
  t.after(()=>second.stop().then(()=>{}))
  const b=await second.ready
  assert.equal(b.workshop.created,0)
  assert.equal(b.workshop.linked,0)
  assert.equal((await b.api(route)).data.status,'In progress')
  assert.equal(await second.stop(),0)
  gone(b.pid)
  assert((await other.api('/meta')).version)
  assert.equal(await control.stop(),0)
  gone(other.pid)
})
test('the guardian runs without Electron and its mode does not reach the service',async t=>{
  const run=launch(fresh(),binary)
  t.after(()=>run.stop().then(()=>{}))
  const {pid}=await run.ready
  const ps=(...args)=>execFileSync('/bin/ps',args,{encoding:'utf8'})
  const guard=ps('-o','ppid=','-p',String(pid)).trim()
  assert(ps('-o','command=','-p',guard).startsWith([binary,...PLAIN,''].join(' ')+join(__dirname,'guardian.cjs')))
  assert.match(ps('-Eww','-o','command=','-p',guard),/ BUN_BE_BUN=1/)
  assert.doesNotMatch(ps('-Eww','-o','command=','-p',String(pid)),/BUN_BE_BUN/)
  assert.equal(await run.stop(),0)
  gone(pid)
})
test('the guardian takes no settings from the folder it starts in or from the home folder',async t=>{
  // A disposable service has its own folder as home.
  const root=fresh(),cwd=join(root,'cwd'),ran=join(root,'ran'),probe=join(root,'probe.cjs')
  fs.mkdirSync(cwd,{mode:0o700})
  const plant=(file,name)=>{
    const code=join(root,name+'.cjs')
    fs.writeFileSync(code,`require('fs').appendFileSync(${JSON.stringify(ran)},'${name} ')`)
    fs.writeFileSync(file,`preload = [${JSON.stringify(code)}]\n`)
  }
  const traces=()=>{try {return fs.readFileSync(ran,'utf8')} catch {return ''} finally {fs.rmSync(ran,{force:true})}}
  fs.writeFileSync(join(cwd,'.env'),'PLANTED=yes\n')
  fs.writeFileSync(probe,"console.log(process.env.PLANTED ?? 'clean')")
  const start=(...how)=>execFileSync(binary,[...how,probe],{cwd,encoding:'utf8',env:{HOME:root,PATH:'/usr/bin:/bin',BUN_BE_BUN:'1'}}).trim()
  for(const [file,name] of [[join(cwd,'bunfig.toml'),'folder'],[join(root,'.bunfig.toml'),'home']]) {
    plant(file,name)
    t.diagnostic(`${name}, without the switches: ${start()} ${traces()}`)
    assert.equal(start(...PLAIN),'clean')
    assert.equal(traces(),'')
    if(name==='folder') {
      assert.equal(start(),'yes')
      assert.equal(traces(),'folder ')
    }
  }
  const run=launch(root,binary)
  t.after(()=>run.stop().then(()=>{}))
  const {pid}=await run.ready
  assert.equal(await run.stop(),0)
  gone(pid)
  assert.equal(traces(),'')
})
test('owner SIGKILL closes private pipe and reaps group',async t=>{
  const owner=spawn(process.execPath,['-e',`
    const svc=require('./service.cjs').launch(process.argv[1],process.argv[2])
    svc.ready.then(r=>console.log(r.pid)).catch(()=>process.exit(1))
  `,fresh(),binary],{cwd:__dirname,stdio:['ignore','pipe','ignore']})
  t.after(()=>{if(owner.exitCode===null && !owner.killed) owner.kill()})
  const pid=await Promise.race([once(owner.stdout,'data').then(([b])=>Number(b)),once(owner,'exit').then(()=>0)])
  assert(pid>1)
  const exited=once(owner,'exit')
  owner.kill('SIGKILL')
  await exited
  await delay(3500)
  gone(pid)
})
test('changed links, deleted fixture records and custom rows survive without reseeding',async t=>{
  const root=fresh()
  const one=launch(root,binary)
  t.after(()=>one.stop().then(()=>{}))
  const {api,workshop}=await one.ready
  const edges='/relationships/edges?collection='+workshop.route.split('/')[2]
  const edge=(await api(edges)).edges.find(e=>e.label==='informs')
  await api('/relationships/'+edge.id,{label:'revised link'},'PATCH')
  const removed=workshop.refs.get('demo-08')
  await api('/records/'+removed,undefined,'DELETE')
  const added=await api(workshop.route,{data:{title:'New synthetic row',ref:'custom'}})
  const before=(await api(edges)).edges
  assert(before.length<9)
  assert(before.some(e=>e.id===edge.id && e.label==='revised link'))
  assert.equal(await one.stop(),0)
  const two=launch(root,binary)
  t.after(()=>two.stop().then(()=>{}))
  const reopened=await two.ready
  const rows=(await reopened.api(workshop.route+'?limit=500')).records
  assert(rows.some(r=>r.id===added.id))
  assert(!rows.some(r=>r.id===removed || r.data.ref==='demo-08'))
  assert.deepEqual((await reopened.api(edges)).edges,before)
  assert.equal(await two.stop(),0)
  gone(reopened.pid)
})
