const {contextBridge,ipcRenderer}=require('electron')
if(process.isMainFrame) contextBridge.exposeInMainWorld('lumenMicrophone',()=>ipcRenderer.invoke('lumen:microphone'))
if(process.isMainFrame) contextBridge.exposeInMainWorld('lumenWindow',{opening:(value)=>ipcRenderer.invoke('lumen:opening',value)})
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
  install:()=>ipcRenderer.invoke('lumen:install')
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
