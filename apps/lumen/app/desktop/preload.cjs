const {contextBridge,ipcRenderer,webUtils}=require('electron')
// Where a dropped folder or zip lies, so Lumen can connect it. Only a file the person handed to this page has a place:
// one that a script made gives an empty answer, so the page cannot ask about anything else.
if(process.isMainFrame) contextBridge.exposeInMainWorld('lumenFiles',{path:(file)=>{try {return webUtils.getPathForFile(file)} catch {return ''}}})
if(process.isMainFrame) contextBridge.exposeInMainWorld('lumenMicrophone',()=>ipcRenderer.invoke('lumen:microphone'))
if(process.isMainFrame) contextBridge.exposeInMainWorld('lumenWindow',{opening:(value)=>ipcRenderer.invoke('lumen:opening',value),memory:()=>ipcRenderer.invoke('lumen:memory')})
if(process.isMainFrame) contextBridge.exposeInMainWorld('lumenDownloads',{onEnd:(callback)=>{
  if(typeof callback!=='function') throw Error('Expected a listener')
  const listener=(_event,url,state)=>callback(url,state)
  ipcRenderer.on('lumen:downloaded',listener)
  return ()=>ipcRenderer.removeListener('lumen:downloaded',listener)
}})
if(process.isMainFrame && process.argv.includes('--lumen-release')) contextBridge.exposeInMainWorld('lumenDesktop',{
  onStatus:(callback)=>{
    if(typeof callback!=='function') throw Error('Expected a listener')
    const listener=(_event,status)=>callback(status)
    ipcRenderer.on('lumen:update',listener)
    return ()=>ipcRenderer.removeListener('lumen:update',listener)
  },
  getStatus:()=>ipcRenderer.invoke('lumen:status'),
  check:()=>ipcRenderer.invoke('lumen:check'),
  automatic:(value)=>ipcRenderer.invoke('lumen:automatic',value),
  install:(back)=>ipcRenderer.invoke('lumen:install',back==='back'?'back':undefined),
  seen:()=>ipcRenderer.invoke('lumen:seen'),
  moved:()=>ipcRenderer.invoke('lumen:moved'),
  place:()=>ipcRenderer.invoke('lumen:place'),
  upgrade:{
    onStatus:(callback)=>{
      if(typeof callback!=='function') throw Error('Expected a listener')
      const listener=(_event,status)=>callback(status)
      ipcRenderer.on('lumen:upgrade',listener)
      return ()=>ipcRenderer.removeListener('lumen:upgrade',listener)
    },
    getStatus:()=>ipcRenderer.invoke('lumen:upgrade'),
    start:()=>ipcRenderer.invoke('lumen:upgrade-start'),
    shown:()=>ipcRenderer.invoke('lumen:upgrade-shown'),
    open:()=>ipcRenderer.invoke('lumen:upgrade-open')
  }
})
else if(process.isMainFrame) contextBridge.exposeInMainWorld('nightly',{
  onStatus:(callback)=>{
    if(typeof callback!=='function') throw Error('Expected a listener')
    const listener=(_event,snapshot)=>callback(snapshot)
    ipcRenderer.on('nightly:changed',listener)
    return ()=>ipcRenderer.removeListener('nightly:changed',listener)
  },
  getStatus:()=>ipcRenderer.invoke('nightly:status'),
  preferences:(channel,automatic)=>ipcRenderer.invoke('nightly:preferences',channel,automatic),
  restart:()=>ipcRenderer.invoke('nightly:restart')
})
