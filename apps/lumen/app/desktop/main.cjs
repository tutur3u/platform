const {app,BrowserWindow,session,Menu,shell,autoUpdater} = require('electron')
const {join} = require('node:path')
const {launch,privateDir,stablePort} = require('./service.cjs')
const {allowed,exported,external} = require('./policy.cjs')

process.umask(0o077)
app.setName('Lumen')
// A signed app cannot write inside its own bundle.
const release = app.isPackaged
const root = privateDir(release ? join(app.getPath('appData'),'Lumen') : join(__dirname,'profile'))
app.setPath('userData',privateDir(join(root,'electron')))
app.setPath('sessionData',privateDir(join(root,'cache')))
app.commandLine.appendSwitch('disable-background-networking')
let service,win,closing=false
async function finish(status,update=false) {
  if (closing) return
  closing=true
  if (win && !win.isDestroyed()) win.destroy()
  if (service && await service.stop()!==0) status=1
  if (update) autoUpdater.quitAndInstall()
  else app.exit(status)
}
async function boot() {
  Menu.setApplicationMenu(null)
  const icon=join(__dirname,'lumen-icon.png')
  app.dock?.setIcon(icon)
  const port=await stablePort(root)
  if (closing) return
  service=launch(root,join(__dirname,'lumen-darwin-arm64'),{sample:!release,port,userHome:release?app.getPath('home'):undefined})
  service.closed.then(()=>finish(1))
  const {origin,url}=await service.ready
  if (closing) return
  const ses=session.fromPartition('nightly',{cache:false})
  ses.setPermissionRequestHandler((_wc,_name,cb)=>cb(false))
  ses.setPermissionCheckHandler(()=>false)
  ses.on('will-download',(e,item)=>{if(!exported(item.getURL(),origin)) e.preventDefault()})
  ses.webRequest.onBeforeRequest((details,cb)=>cb({cancel:!allowed(details.url,origin) && !exported(details.url,origin)}))
  win=new BrowserWindow({icon,width:1280,height:850,show:false,title:app.name,
    webPreferences:{session:ses,preload:join(__dirname,'preload.cjs'),sandbox:true,
      contextIsolation:true,additionalArguments:release?['--lumen-release']:[],nodeIntegration:false,webSecurity:true,devTools:false,webviewTag:false}})
  const wc=win.webContents
  require(release?'./release.cjs':'./native.cjs').install(win,root,origin,finish)
  wc.setWindowOpenHandler(({url:target})=>{
    if(external(target)) void shell.openExternal(target).catch(()=>{})
    return {action:'deny'}
  })
  wc.on('will-attach-webview',e=>e.preventDefault())
  for (const event of ['will-navigate','will-redirect','will-frame-navigate']) {
    wc.on(event,(e,target)=>{if (!allowed(e.url || target,origin)) e.preventDefault()})
  }
  wc.on('render-process-gone',()=>finish(1))
  win.on('page-title-updated',e=>e.preventDefault())
  win.on('closed',()=>finish(0))
  // Lumen adopts and clears its ordinary fragment before its hash router starts.
  await win.loadURL(url)
  if (closing) return
  if(!release) await wc.executeJavaScript("location.hash='/graph'")
  win.show()
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance',()=>{if(win && !closing){win.restore();win.focus()}})
  app.on('before-quit',e=>{if(!closing){e.preventDefault();finish(0)}})
  for(const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>finish(0))
  app.whenReady().then(boot).catch(()=>{console.error('Lumen could not start');finish(1)})
}
