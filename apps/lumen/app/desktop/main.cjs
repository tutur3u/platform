const {app,BrowserWindow,session,Menu,shell,autoUpdater,dialog,ipcMain,systemPreferences,screen,powerMonitor} = require('electron')
const fs = require('node:fs')
const {join} = require('node:path')
const {launch,privateDir,stablePort} = require('./service.cjs')
const {allowed,exported,external,switched} = require('./policy.cjs')
const {memoryOf} = require('./memory.cjs')
const {guard} = require('./microphone.cjs')
const {mayLeave,hurry,askOnLeave} = require('./leave.cjs')
const {windowState} = require('./window.cjs')

// Before any window, page or helper process exists.
if (app.isPackaged && switched(process.argv)) process.exit(1)
// macOS would ask whether to reopen the windows of a copy that was ended. Lumen restores its window itself.
if (process.platform==='darwin') systemPreferences.registerDefaults({ApplePersistenceIgnoreState:true})
process.umask(0o077)
app.setName('Lumen')
// A signed app cannot write inside its own bundle.
const release = app.isPackaged
const root = privateDir(release ? join(app.getPath('appData'),'Lumen') : join(__dirname,'profile'))
app.setPath('userData',privateDir(join(root,'electron')))
app.setPath('sessionData',privateDir(join(root,'cache')))
app.commandLine.appendSwitch('disable-background-networking')
let service,win,place,updates,closing=false,failed=false,shown=false,asking=false,loaded=false,off=0
// A copy that updates use is not for working in. It only opens the installed app.
const astray=release && require('./release.cjs').astray?.()
// Someone asked for Lumen while it could not open yet.
let wanted=release && Boolean(require('./release.cjs').asked?.())
// The person quit and a build is only tried. It has no window and no icon in the Dock until they ask for it.
let unseen=release && !astray && Boolean(require('./release.cjs').unseen?.())
if(unseen) app.setActivationPolicy('accessory')
const vietnamese=()=>app.getLocale().startsWith('vi')
/**
 * Quits or restarts, unless the person wants to save something first. `update` is true when the system installs the update,
 * and 'reopen' when a process of our own opens Lumen again. `sure` means they were asked about unsaved text already.
 */
async function finish(status,update=false,sure=false) {
  if (sure) return stop(status,update)
  if (closing || asking) return
  asking=true
  // A shutdown that was called off counts no longer after ten minutes.
  try {if (shown && !await mayLeave(win,dialog,vietnamese(),{update:Boolean(update),off:Date.now()-off<600000})) return}
  finally {asking=false}
  await stop(status,update,!update)
}
/** `left` means the person quit. The window goes first, so nothing after it feels slow. */
async function stop(status,update=false,left=false) {
  if (closing) return
  closing=true
  if (win && !win.isDestroyed()) {
    place.save(Boolean(update))
    win.destroy()
  }
  if (left && shown && !status) try {updates?.quit?.()} catch {}
  if (service && await service.stop()!==0) status=1
  if (update===true) {
    // The window is already gone, so a restart that fails must not leave Lumen running without one.
    // The next start is then an ordinary one.
    autoUpdater.once('error',()=>{place?.save();app.exit(1)})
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
      // The window kept these to itself.
      const lost=!shown ? '' : vi?'Chữ đang gõ và tệp chưa gửi có thể đã mất. ':'Text and files that you had not sent yet may be lost. '
      const detail=lost+(vi?'Dữ liệu của bạn vẫn ở nguyên chỗ cũ. Hãy mở lại Lumen. Nếu vẫn lỗi, chi tiết nằm ở:\n':'Your data is still in place. Open Lumen again. If this keeps happening, the details are in:\n')+log
      await dialog.showMessageBox({type:'error',message,detail,buttons:[vi?'Đóng':'Close']})
    }
  } catch {} finally {await stop(1)}
}
function show() {
  // A window that is on screen is the person's. The updater does not close it any more.
  if(release) require('./release.cjs').reveal?.()
  place.show()
  shown=true
}
/** The person asks for Lumen while a build is tried out of sight. */
function reveal() {
  if(!unseen) return
  unseen=false
  wanted=true
  // The updater is closing this one already, so it opens again right after.
  if(!require('./release.cjs').reveal()) app.relaunch()
  app.setActivationPolicy('regular')
  if(loaded && !closing) {
    place.forward()
    show()
  }
}
async function boot() {
  Menu.setApplicationMenu(null)
  const icon=join(__dirname,'lumen-icon.png')
  // An installed app keeps the icon macOS draws, which follows the look of the Dock.
  if (!release) app.dock?.setIcon(icon)
  // A build that was being installed when the power went may have to be undone first.
  if(release && require('./release.cjs').interrupted?.(root)) return app.exit(0)
  const port=await stablePort(root)
  if (closing) return
  service=launch(root,join(__dirname,'lumen-darwin-arm64'),{sample:!release,port,userHome:release?app.getPath('home'):undefined})
  service.closed.then(()=>fail())
  const {origin,url:address}=await service.ready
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
  ipcMain.handle('lumen:memory',event=>memoryOf({app,wc,event,trusted:url=>allowed(url,origin)}))
  updates=require(release?'./release.cjs':'./native.cjs').install(win,root,origin,finish)
  askOnLeave(win,dialog,vietnamese)
  powerMonitor.on('shutdown',()=>{off=Date.now();hurry()})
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
  // The red button and Command-W ask about unsaved text like quitting does. The page alone does not know all of it.
  win.on('close',e=>{
    if(closing) return
    e.preventDefault()
    finish(0)
  })
  win.on('closed',()=>stop(0,false,true))
  // Lumen adopts and clears its ordinary fragment before its hash router starts.
  const url=await updates?.start?.(address) ?? address
  if (closing) return
  await win.loadURL(url)
  if (closing) return
  if(!release) await wc.executeJavaScript("location.hash='/graph'")
  loaded=true
  if(wanted) place.forward()
  if(!unseen) show()
}
if (astray) app.whenReady().then(astray).catch(()=>{}).finally(()=>app.exit(0))
else if (!app.requestSingleInstanceLock()) app.quit()
else {
  // Without this, closing the window quits at once, before the engine has stopped or an update has asked to open Lumen again.
  app.on('window-all-closed',()=>{})
  app.on('second-instance',()=>{
    reveal()
    if(win && !closing) place.forward()
  })
  app.on('activate',()=>{
    reveal()
    if(win && !closing) place.activate()
  })
  app.on('before-quit',e=>{if(!closing){e.preventDefault();finish(0)}})
  for(const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>stop(0))
  app.whenReady().then(boot).catch(error=>{console.error('Lumen could not start');void fail(error)})
}
