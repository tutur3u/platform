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
  let feed={currentRelease:'0.5.1'}
  const settled=()=>new Promise(setImmediate)
  const fake={net:{fetch:async()=>({ok:Boolean(feed),status:404,json:async()=>feed})},app:{getVersion:()=>'0.5.0'},autoUpdater:updater,shell:{openExternal:async()=>{}},
    ipcMain:{handle:(key,fn)=>handlers.set(key,fn)},Notification:class{static isSupported(){return false}},
    Menu:{setApplicationMenu(){},buildFromTemplate:v=>v}}
  const original=Module._load
  let refused=false,closed=0
  const release={fetchUpdate:async(_fetch,version,folder)=>{if(refused) throw Error('The release is not signed');return join(folder,version)},
    serveUpdate:async(file,version)=>({url:'http://127.0.0.1/'+version,close:()=>{closed++}})}
  t.mock.method(Module,'_load',function(name,...rest){return name==='electron'?fake:name==='./release-feed.cjs'?release:original.call(this,name,...rest)})
  t.mock.timers.enable({apis:['setTimeout','setInterval']})
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const {install,newer}=require('./release.cjs')
  install(win,root,origin,(...args)=>finished.push(args))
  const own={sender:wc,senderFrame:wc.mainFrame}
  const call=(key,...args)=>handlers.get('lumen:'+key)(own,...args)
  assert.equal(updater.feed,undefined)
  assert.throws(()=>handlers.get('lumen:install')({sender:{},senderFrame:wc.mainFrame}),/Untrusted/)
  assert.equal(call('install'),false)
  for(const [next,phase] of [['0.5.0','current'],['0.4.9','current'],['0.4.99','current'],['v0.6.0','failed'],[undefined,'failed']]) {
    feed={currentRelease:next}
    call('check')
    await settled()
    assert.equal(call('status').phase,phase,String(next))
  }
  feed=null
  call('check')
  await settled()
  assert.equal(call('status').phase,'failed')
  assert.equal(updater.checks,0,'only a newer version reaches the system updater')
  assert.equal(newer({currentRelease:'0.10.0'},'0.9.9'),true)
  feed={currentRelease:'0.5.1'}
  refused=true
  call('check')
  await settled()
  assert.equal(call('status').phase,'failed')
  assert.equal(updater.checks,0,'an unsigned version never reaches the system updater')
  refused=false
  t.mock.timers.tick(10000)
  await settled()
  assert.equal(updater.checks,1)
  assert.deepEqual(updater.feed,{url:'http://127.0.0.1/0.5.1',serverType:'json'})
  call('check')
  assert.equal(updater.checks,1,'a running check is not repeated')
  updater.emit('error',new Error('private detail'))
  assert.equal(closed,1,'the update is served only while it is needed')
  assert.deepEqual(sent.at(-1),{version:'0.5.0',automatic:true,phase:'failed',next:null})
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
  assert.throws(()=>call('automatic','no'),/Invalid/)
  assert.equal(call('automatic',false).automatic,false)
  assert.deepEqual(JSON.parse(fs.readFileSync(join(root,'updates.json'),'utf8')),{automatic:false})
  win.emit('closed')
})
