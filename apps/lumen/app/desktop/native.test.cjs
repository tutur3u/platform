const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const fs=require('node:fs')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const Module=require('node:module')

test('first build to ready notifies once and pushes sanitized snapshots until unsubscribe',t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'desktop-native-'))
  fs.mkdirSync(join(root,'state'))
  const report=state=>fs.writeFileSync(join(root,'state','status.json'),JSON.stringify({
    label:'private',state,revision:'2e80601a',last_good:null,updated_at_utc:'2026-12-20T08:00:00Z'
  }))
  const origin='http://127.0.0.1:50100'
  const bus=new EventEmitter()
  const win=new EventEmitter()
  win.webContents={mainFrame:{url:origin+'/'},isDestroyed:()=>false,send:(key,v)=>bus.emit(key,{hidden:true},v)}
  let tick,bridge,notifications=0
  const handlers=new Map()
  let menuTitle
  win.setTitle=value=>{win.title=value}
  const fake={app:{name:'fixture',setName(value){this.name=value}},ipcMain:{handle:(key,handler)=>handlers.set(key,handler)},ipcRenderer:bus,
    Menu:{setApplicationMenu(menu){menuTitle=menu[0].label},buildFromTemplate(menu){return menu}},
    Notification:class {static isSupported(){return true} show(){notifications++}},
    contextBridge:{exposeInMainWorld:(_,value)=>{bridge=value}}}
  const original=Module._load
  t.after(()=>{delete process.isMainFrame;fs.rmSync(root,{recursive:true,force:true})})
  t.mock.method(Module,'_load',function(name,...rest){
    return name==='electron'?fake:original.call(this,name,...rest)
  })
  t.mock.method(global,'setInterval',fn=>{tick=fn;return {unref(){}}})
  process.isMainFrame=true
  report('build')
  require('./native.cjs').install(win,root,origin,()=>{})
  const titleIs=title=>assert.deepEqual([fake.app.name,win.title,menuTitle],[title,title,title])
  titleIs('Lumen (Nightly)')
  require('./preload.cjs')
  const seen=[]
  const unsubscribe=bridge.onStatus((...args)=>seen.push(args))
  tick()
  report('ready')
  tick()
  tick()
  assert.equal(notifications,1)
  assert.deepEqual(seen.map(args=>args[0].feed.phase),['build','ready','ready'])
  assert(seen.every(args=>args.length===1 && !('label' in args[0].feed)))
  unsubscribe()
  tick()
  assert.equal(seen.length,3)
  fs.unlinkSync(join(root,'state','status.json'))
  tick()
  report('ready')
  tick()
  tick()
  assert.equal(notifications,2)
  const old=join(root,'preferences.json.new')
  fs.writeFileSync(old,'interrupted')
  const wc=win.webContents
  handlers.get('nightly:preferences')({sender:wc,senderFrame:wc.mainFrame},'stable',false)
  assert.deepEqual(JSON.parse(fs.readFileSync(join(root,'preferences.json'),'utf8')),{channel:'stable',automatic:false})
  assert.equal(fs.readFileSync(old,'utf8'),'interrupted')
  titleIs('Lumen')
  const setChannel=channel=>handlers.get('nightly:preferences')({sender:wc,senderFrame:wc.mainFrame},channel,false)
  assert.throws(()=>setChannel('unknown'),/Invalid preference/)
  titleIs('Lumen')
  setChannel('nightly')
  titleIs('Lumen (Nightly)')
  win.emit('closed')
})

test('a restart asks one question, and going back leaves nothing behind for the next quit',async t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'desktop-restart-'))
  const origin='http://127.0.0.1:50100'
  const win=new EventEmitter()
  let losing=false,writing=false,answer=0,relaunches=0
  win.isDestroyed=()=>false
  win.setTitle=()=>{}
  win.webContents={mainFrame:{url:origin+'/'},isDestroyed:()=>false,send(){},executeJavaScript:async code=>code.includes('lumenAnswering')?writing?'answer':'':losing?'text':''}
  const handlers=new Map(),asked=[],finished=[]
  const fake={app:{setName(){},getLocale:()=>'en',relaunch(){relaunches++}},ipcMain:{handle:(key,handler)=>handlers.set(key,handler)},
    Menu:{setApplicationMenu(){},buildFromTemplate:menu=>menu},Notification:class {static isSupported(){return false}},
    dialog:{showMessageBox:async(_,words)=>{asked.push(words.message);return {response:answer}}}}
  const original=Module._load,file=require.resolve('./native.cjs')
  t.after(()=>{win.emit('closed');delete require.cache[file];fs.rmSync(root,{recursive:true,force:true})})
  t.mock.method(Module,'_load',function(name,...rest){return name==='electron'?fake:original.call(this,name,...rest)})
  delete require.cache[file]
  require('./native.cjs').install(win,root,origin,(...args)=>finished.push(args))
  const wc=win.webContents
  const restart=()=>handlers.get('nightly:restart')({sender:wc,senderFrame:wc.mainFrame})
  for(const text of [false,true]) {
    losing=text
    assert.equal(await restart(),false)
  }
  writing=true
  assert.equal(await restart(),false)
  assert.deepEqual([asked,relaunches,finished],[['Restart this build?','Some text is not saved yet.','Some text is not saved yet, and Lumen is still writing an answer.'],0,[]])
  answer=1
  assert.equal(await restart(),true)
  assert.deepEqual([asked.length,relaunches,finished],[4,1,[[0,false,true]]])
})

test('workshop requests receive fresh deadlines and respect service cancellation', async t=>{
  const home=fs.mkdtempSync(join(tmpdir(),'desktop-timeouts-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  fs.writeFileSync(join(home,'lumen.pid'),JSON.stringify({pid:12345,open:false,port:51234}))
  fs.writeFileSync(join(home,'session-token'),'fixture')
  const deadlines=[]
  t.mock.method(AbortSignal,'timeout',ms=>{
    assert.equal(ms,30000)
    const deadline=new AbortController()
    deadlines.push(deadline)
    return deadline.signal
  })
  t.mock.method(global,'fetch',async (_,options)=>{
    options.signal.throwIfAborted()
    return options.headers?Response.json({dataDir:home,version:'demo'}):new Response(null,{status:401})
  })
  const service=new AbortController()
  const conn=await require('./workshop.cjs').connect(home,12345,service.signal)
  for(const deadline of deadlines) deadline.abort()
  await conn.api('/meta')
  assert.equal(deadlines.length,3)
  service.abort()
  await assert.rejects(conn.api('/meta'),{name:'AbortError'})
})
