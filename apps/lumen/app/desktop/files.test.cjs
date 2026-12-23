const test=require('node:test')
const assert=require('node:assert/strict')
const Module=require('node:module')

/** The preload of the window with an Electron that only notes what the page gets. */
function preload(t,isMainFrame) {
  const given={}
  const fake={ipcRenderer:{},webUtils:{getPathForFile:file=>{if(!(file instanceof File)) throw TypeError('Not a file');return file.place ?? ''}},
    contextBridge:{exposeInMainWorld:(name,value)=>{given[name]=value}}}
  const original=Module._load
  t.mock.method(Module,'_load',function(name,...rest){return name==='electron'?fake:original.call(this,name,...rest)})
  delete require.cache[require.resolve('./preload.cjs')]
  process.isMainFrame=isMainFrame
  t.after(()=>{delete process.isMainFrame;delete require.cache[require.resolve('./preload.cjs')]})
  require('./preload.cjs')
  return given
}
test('the page learns the place of a file it was handed, and of nothing else',t=>{
  const {lumenFiles}=preload(t,true)
  assert.deepEqual(Object.keys(lumenFiles),['path'])
  assert.equal(lumenFiles.path(Object.assign(new File([],'Harbour'),{place:'/places/Harbour'})),'/places/Harbour')
  assert.equal(lumenFiles.path(new File([],'made by a script')),'')
  for(const other of ['/etc/passwd',{path:'/etc/passwd'},null,undefined]) assert.equal(lumenFiles.path(other),'')
})
test('a frame inside the page gets nothing',t=>{assert.deepEqual(preload(t,false),{})})
