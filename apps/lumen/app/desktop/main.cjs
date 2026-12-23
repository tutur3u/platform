const {app,BrowserWindow,session,Menu,shell,autoUpdater,dialog,ipcMain,screen} = require('electron')
const fs = require('node:fs')
const {join} = require('node:path')
const {launch,privateDir,stablePort} = require('./service.cjs')
const {allowed,exported,external} = require('./policy.cjs')
const {guard} = require('./microphone.cjs')
const {mayLeave,askOnLeave} = require('./leave.cjs')
const {windowState} = require('./window.cjs')

process.umask(0o077)
app.setName('Lumen')
// A signed app cannot write inside its own bundle.
const release = app.isPackaged
const root = privateDir(release ? join(app.getPath('appData'),'Lumen') : join(__dirname,'profile'))
app.setPath('userData',privateDir(join(root,'electron')))
app.setPath('sessionData',privateDir(join(root,'cache')))
app.commandLine.appendSwitch('disable-background-networking')
let service,win,place,closing=false,failed=false,shown=false,asking=false
const vietnamese=()=>app.getLocale().startsWith('vi')
/** Quits or restarts, unless the person wants to save something first. `sure` means they were asked about unsaved text already. */
async function finish(status,update=false,sure=false) {
  if (sure) return stop(status,update)
  if (closing || asking) return
  asking=true
  try {if (shown && !await mayLeave(win,dialog,vietnamese())) return}
  finally {asking=false}
  await stop(status,update)
}
async function stop(status,update=false) {
  if (closing) return
  closing=true
  if (win && !win.isDestroyed()) {
    place.save(update)
    win.destroy()
  }
  if (service && await service.stop()!==0) status=1
  if (update) {
    // The window is already gone, so a restart that fails must not leave Lumen running without one.
    autoUpdater.once('error',()=>app.exit(1))
    autoUpdater.quitAndInstall()
  }
  else app.exit(status)
}
/** Says why Lumen is about to close. While an update tries a build, the updater explains instead. */
async function fail(cause) {
  if (closing || failed) return
  failed=true
  const log=join(root,'engine.log')
  // The engine writes its own errors there. The link that opens the session and the person's folder names never go in.
  // A full disk can be the reason itself, so a line that cannot be written must not take the message with it.
  try {
    if (cause instanceof Error) fs.appendFileSync(log,`${cause.stack || cause}\n`.replace(/https?:\/\/\S+/g,'[link]').replaceAll(app.getPath('home'),'~'),{mode:0o600})
  } catch {}
  try {
    if (release && !require('./release.cjs').updating?.()) {
      const vi=vietnamese()
      const message=shown
        ? (vi?'Lumen đã dừng đột ngột':'Lumen stopped unexpectedly')
        : (vi?'Không mở được Lumen':'Lumen could not start')
      const detail=(vi?'Dữ liệu của bạn vẫn ở nguyên chỗ cũ. Hãy mở lại Lumen. Nếu vẫn lỗi, chi tiết nằm ở:\n':'Your data is still in place. Open Lumen again. If this keeps happening, the details are in:\n')+log
      await dialog.showMessageBox({type:'error',message,detail,buttons:[vi?'Đóng':'Close']})
    }
  } catch {} finally {await stop(1)}
}
async function boot() {
  Menu.setApplicationMenu(null)
  const icon=join(__dirname,'lumen-icon.png')
  // An installed app keeps the icon macOS draws, which follows the look of the Dock.
  if (!release) app.dock?.setIcon(icon)
  const port=await stablePort(root)
  if (closing) return
  service=launch(root,join(__dirname,'lumen-darwin-arm64'),{sample:!release,port,userHome:release?app.getPath('home'):undefined})
  service.closed.then(()=>fail())
  const {origin,url}=await service.ready
  if (closing) return
  // Without `persist:` the window forgets every look and layout as soon as Lumen quits.
  const ses=session.fromPartition('persist:nightly',{cache:false})
  ses.setPermissionRequestHandler((_wc,_name,cb)=>cb(false))
  ses.setPermissionCheckHandler(()=>false)
  ses.on('will-download',(e,item)=>{if(!exported(item.getURL(),origin)) e.preventDefault()})
  ses.webRequest.onBeforeRequest((details,cb)=>cb({cancel:!allowed(details.url,origin) && !exported(details.url,origin)}))
  const main=screen.getPrimaryDisplay()
  place=windowState(join(root,'window.json'),[main,...screen.getAllDisplays().filter(({id})=>id!==main.id)].map(({workArea})=>workArea),{
    updating:release && Boolean(require('./release.cjs').updating?.()),hidden:()=>app.isHidden(),
  })
  win=new BrowserWindow({icon,...place.bounds(),show:false,title:app.name,
    webPreferences:{session:ses,preload:join(__dirname,'preload.cjs'),sandbox:true,
      contextIsolation:true,additionalArguments:release?['--lumen-release']:[],nodeIntegration:false,webSecurity:true,devTools:false,webviewTag:false}})
  const wc=win.webContents
  place.watch(win)
  // Replaces the two refusals above before any page is loaded.
  const microphone=guard({ses,wc,origin,askSystem:async()=>false})
  ipcMain.handle('lumen:microphone',event=>microphone.arm(event))
  ipcMain.handle('lumen:opening',(event,value)=>{
    if(event.sender!==wc || event.senderFrame!==wc.mainFrame || !allowed(event.senderFrame.url,origin)) throw Error('Untrusted caller')
    return value===undefined ? place.choice() : place.choose(value)
  })
  require(release?'./release.cjs':'./native.cjs').install(win,root,origin,finish)
  askOnLeave(win,dialog,vietnamese)
  wc.setWindowOpenHandler(({url:target})=>{
    if(external(target)) void shell.openExternal(target).catch(()=>{})
    return {action:'deny'}
  })
  wc.on('will-attach-webview',e=>e.preventDefault())
  for (const event of ['will-navigate','will-redirect','will-frame-navigate']) {
    wc.on(event,(e,target)=>{if (!allowed(e.url || target,origin)) e.preventDefault()})
  }
  wc.on('render-process-gone',()=>fail())
  win.on('page-title-updated',e=>e.preventDefault())
  win.on('closed',()=>stop(0))
  // Lumen adopts and clears its ordinary fragment before its hash router starts.
  await win.loadURL(url)
  if (closing) return
  if(!release) await wc.executeJavaScript("location.hash='/graph'")
  place.show()
  shown=true
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  // Without this, closing the window quits at once, before the engine has stopped or an update has asked to open Lumen again.
  app.on('window-all-closed',()=>{})
  app.on('second-instance',()=>{if(win && !closing) place.forward()})
  app.on('activate',()=>{if(win && !closing) place.activate()})
  app.on('before-quit',e=>{if(!closing){e.preventDefault();finish(0)}})
  for(const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>stop(0))
  app.whenReady().then(boot).catch(error=>{console.error('Lumen could not start');void fail(error)})
}
