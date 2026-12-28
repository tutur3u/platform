const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const fs=require('node:fs')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const Module=require('node:module')

test('updates are checked, reported and installed only when ready and asked for by the app page',async t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'desktop-release-'))
  const origin='http://127.0.0.1:50100'
  const sent=[],handlers=new Map(),finished=[]
  const win=new EventEmitter()
  win.isDestroyed=()=>false
  let writing=false
  const wc=win.webContents={mainFrame:{url:origin+'/'},isDestroyed:()=>false,send:(_key,v)=>sent.push(v),executeJavaScript:async()=>writing?'answer':''}
  const updater=Object.assign(new EventEmitter(),{checks:0,setFeedURL(v){this.feed=v},checkForUpdates(){this.checks++}})
  let found={version:'0.5.1',file:'update.zip'},least
  const shown=[],backs=()=>false
  const settled=()=>new Promise(setImmediate)
  const fake={net:{fetch:async()=>{throw Error('Only the release feed asks')}},app:{getVersion:()=>'0.5.0'},autoUpdater:updater,shell:{openExternal:async()=>{}},
    ipcMain:{handle:(key,fn)=>handlers.set(key,fn)},Notification:class{static isSupported(){return true} constructor(v){this.v=v} show(){shown.push(this.v.body)}},
    Menu:{setApplicationMenu(){},buildFromTemplate:v=>v}}
  const original=Module._load
  let refused=false,closed=0,asked=0,slow
  let beside
  const release={findUpdate:async(fetch,installed,folder,{begun,notice,held})=>{
    assert.equal(held,backs)
    if(beside) notice(beside)
    assert.deepEqual([fetch,installed,folder],[fake.net.fetch,'0.5.0',join(root,'update')])
    if(found) begun()
    asked++
    if(refused) throw Error('The release is not signed')
    await slow
    return found
  },
    serveUpdate:async(file,version)=>({url:'http://127.0.0.1/'+version,close:()=>{closed++}})}
  const needs={keepNeeds:file=>{
    assert.equal(file,join(root,'needs.json'))
    return {held:backs,tooNew:async(...args)=>{assert.deepEqual(args,['0.5.1','update.zip',join(root,'update')]);if(least instanceof Error) throw least;return least}}
  }}
  t.mock.method(Module,'_load',function(name,...rest){return name==='electron'?fake:name==='./release-feed.cjs'?release:name==='./needs.cjs'?needs:original.call(this,name,...rest)})
  t.mock.timers.enable({apis:['setTimeout','setInterval']})
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const {install}=require('./release.cjs')
  install(win,root,origin,(...args)=>finished.push(args))
  const own={sender:wc,senderFrame:wc.mainFrame}
  const call=(key,...args)=>handlers.get('lumen:'+key)(own,...args)
  assert.equal(updater.feed,undefined)
  assert.throws(()=>handlers.get('lumen:install')({sender:{},senderFrame:wc.mainFrame}),/Untrusted/)
  assert.equal(call('install'),false)
  fs.mkdirSync(join(root,'update'))
  found=undefined
  call('check')
  await settled()
  assert.equal(call('status').phase,'current')
  assert.equal(updater.checks,0,'only a newer version reaches the system updater')
  assert.equal(fs.existsSync(join(root,'update')),false,'a file that was left halfway is gone')
  found={version:'0.5.1',file:'update.zip'}
  refused=true
  call('check')
  await settled()
  assert.equal(call('status').phase,'failed')
  assert.equal(updater.checks,0,'an unsigned version never reaches the system updater')
  refused=false
  least='13.0'
  call('check')
  await settled()
  assert.equal(call('status').phase,'current')
  assert.equal(updater.checks,0,'a version that this macOS cannot open never reaches the system updater')
  assert.deepEqual(shown.splice(0),['Lumen 0.5.1 needs macOS 13.0 or later. This Mac keeps the version it has.'])
  least=Error('The update cannot be read')
  call('check')
  await settled()
  assert.equal(call('status').phase,'failed')
  assert.equal(updater.checks,0,'neither does one that cannot be read')
  least=undefined
  let arrived
  slow=new Promise(resolve=>{arrived=resolve})
  asked=0
  call('check')
  await settled()
  for(const press of [1,2]) assert.equal(call('check').phase,'downloading','a second look during a long download joins it '+press)
  assert.equal(call('install'),false)
  assert.equal(call('automatic',true).phase,'downloading','the settings still work')
  assert.equal(asked,1)
  found=undefined
  arrived()
  await settled()
  assert.equal(call('status').phase,'current')
  slow=undefined
  found={version:'0.5.1',file:'update.zip'}
  t.mock.timers.tick(10000)
  await settled()
  assert.equal(updater.checks,1)
  assert.deepEqual(updater.feed,{url:'http://127.0.0.1/0.5.1',serverType:'json'})
  call('check')
  assert.equal(updater.checks,1,'a running check is not repeated')
  updater.emit('error',new Error('private detail'))
  assert.equal(closed,1,'the update is served only while it is needed')
  assert.deepEqual(sent.at(-1),{version:'0.5.0',automatic:true,phase:'failed',next:null,moved:null})
  beside={text:'{}',signature:'none'}
  found=undefined
  for(const look of [1,2,3,4]) {
    asked=0
    t.mock.timers.tick(6*60*60*1000)
    await settled()
    assert.equal(asked,1,'it looks again by itself, four times a day: '+look)
  }
  found={version:'0.5.1',file:'update.zip'}
  call('check')
  await settled()
  updater.emit('update-available')
  updater.emit('update-downloaded',{},'', '0.5.1')
  assert.equal(call('status').next,'0.5.1')
  writing=true
  assert.equal(call('install'),true)
  assert.equal(call('install'),true)
  await settled()
  assert.deepEqual(finished,[],'an answer that is being written is finished first')
  writing=false
  t.mock.timers.tick(1000)
  await settled()
  assert.deepEqual(finished,[[0,true]],'then it restarts once')
  assert.equal(call('status').moved,null,'an unsigned notice says nothing')
  assert.equal(call('moved').moved,null)
  assert.equal(fs.existsSync(join(root,'notice.json')),false)
  assert.throws(()=>handlers.get('lumen:moved')({sender:{},senderFrame:wc.mainFrame}),/Untrusted/)
  assert.throws(()=>call('automatic','no'),/Invalid/)
  assert.equal(call('automatic',false).automatic,false)
  assert.deepEqual(JSON.parse(fs.readFileSync(join(root,'updates.json'),'utf8')),{automatic:false})
  win.emit('closed')
})

test('a restart that waits for an answer gives way to an upgrade that began meanwhile',async t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'desktop-release-')),origin='http://127.0.0.1:50100'
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const handlers=new Map(),finished=[],updater=Object.assign(new EventEmitter(),{setFeedURL(){},checkForUpdates(){}})
  let writing,going
  const wc={mainFrame:{url:origin+'/'},isDestroyed:()=>false,send(){},executeJavaScript:async()=>writing?'answer':''}
  const win=Object.assign(new EventEmitter(),{isDestroyed:()=>false,webContents:wc})
  const fake={net:{},app:{getVersion:()=>'0.5.0'},autoUpdater:updater,shell:{},ipcMain:{handle:(key,fn)=>handlers.set(key,fn)},
    Notification:class{static isSupported(){return false}},Menu:{setApplicationMenu(){},buildFromTemplate:v=>v}}
  const original=Module._load
  t.mock.method(Module,'_load',function(name,...rest){return name==='electron'?fake:name==='./upgrade.cjs'?{offerUpgrade:()=>({look:async()=>{},going:()=>going})}:original.call(this,name,...rest)})
  t.mock.timers.enable({apis:['setTimeout','setInterval']})
  delete require.cache[require.resolve('./release.cjs')]
  require('./release.cjs').install(win,root,origin,(...args)=>finished.push(args))
  const install=()=>handlers.get('lumen:install')({sender:wc,senderFrame:wc.mainFrame}),settled=()=>new Promise(setImmediate)
  updater.emit('update-downloaded',{},'','0.5.1')
  for(const upgrade of [Promise.resolve(),undefined]) {
    writing=true
    going=undefined
    assert.equal(install(),true)
    await settled()
    writing=false
    going=upgrade
    t.mock.timers.tick(1000)
    await settled()
    assert.deepEqual(finished,upgrade?[]:[[0,true]])
  }
  win.emit('closed')
})
