const test=require('node:test')
const assert=require('node:assert/strict')
const Module=require('node:module')
const {EventEmitter}=require('node:events')

/** The preload of the window with an Electron that only notes what the page gets. */
function preload(t,isMainFrame) {
  const given={}
  const heard=new EventEmitter(), fake={ipcRenderer:heard,webUtils:{getPathForFile:file=>{if(!(file instanceof File)) throw TypeError('Not a file');return file.place ?? ''}},
    contextBridge:{exposeInMainWorld:(name,value)=>{given[name]=value}}}
  const original=Module._load
  t.mock.method(Module,'_load',function(name,...rest){return name==='electron'?fake:original.call(this,name,...rest)})
  delete require.cache[require.resolve('./preload.cjs')]
  process.isMainFrame=isMainFrame
  t.after(()=>{delete process.isMainFrame;delete require.cache[require.resolve('./preload.cjs')]})
  require('./preload.cjs')
  return Object.defineProperty(given,'heard',{value:heard})
}
test('the page learns the place of a file it was handed, and of nothing else',t=>{
  const {lumenFiles}=preload(t,true)
  assert.deepEqual(Object.keys(lumenFiles),['path'])
  assert.equal(lumenFiles.path(Object.assign(new File([],'Harbour'),{place:'/places/Harbour'})),'/places/Harbour')
  assert.equal(lumenFiles.path(new File([],'made by a script')),'')
  for(const other of ['/etc/passwd',{path:'/etc/passwd'},null,undefined]) assert.equal(lumenFiles.path(other),'')
})
test('a frame inside the page gets nothing',t=>{assert.deepEqual(preload(t,false),{})})
test('the page hears how a download ended until it stops listening',t=>{
  const {lumenDownloads,heard}=preload(t,true),got=[]
  assert.throws(()=>lumenDownloads.onEnd('x'))
  const stop=lumenDownloads.onEnd((...words)=>got.push(words))
  heard.emit('lumen:downloaded',{sender:'not for the page'},'blob:a','completed')
  stop()
  heard.emit('lumen:downloaded',{},'blob:b','completed')
  assert.deepEqual(got,[['blob:a','completed']])
})
