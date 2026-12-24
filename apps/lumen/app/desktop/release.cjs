const {Menu,Notification,ipcMain,shell,app,autoUpdater,net}=require('electron')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {join}=require('node:path')
const {fetchUpdate,serveUpdate}=require('./release-feed.cjs')
const {answered}=require('./leave.cjs')

const FEED='https://github.com/tutur3u/platform/releases/download/lumen-latest/releases.json'
const EVERY=6*60*60*1000

/** Whether the feed names a version above the installed one. macOS itself would also install an older one. */
function newer(feed,installed) {
  const parts=value=>/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(value)?value.split('.').map(Number):null
  const [next,now]=[parts(feed?.currentRelease),parts(installed)]
  if(!next || !now) throw Error('Invalid update feed')
  const at=next.findIndex((part,index)=>part!==now[index])
  return at>=0 && next[at]>now[at]
}

/** The public app: standard menus, and updates checked against the release key, then by macOS against this app's signature. */
function install(win,root,origin,finish) {
  const wc=win.webContents
  const file=join(root,'updates.json')
  let automatic=true
  try { automatic=JSON.parse(fs.readFileSync(file,'utf8')).automatic!==false } catch {}
  let phase='idle',next=null,serving=null,waiting
  const folder=join(root,'update')
  const done=()=>{serving?.close();serving=null;fs.rmSync(folder,{recursive:true,force:true})}
  const status=()=>({version:app.getVersion(),automatic,phase,next})
  function set(value,version=null) {
    phase=value
    next=version
    if(!wc.isDestroyed() && wc.mainFrame.url.startsWith(origin+'/')) wc.send('lumen:update',status())
  }
  autoUpdater.on('update-available',()=>set('downloading'))
  autoUpdater.on('update-not-available',()=>{done();set('current')})
  autoUpdater.on('error',()=>{done();set('failed')})
  autoUpdater.on('update-downloaded',(_event,_notes,name)=>{
    done()
    set('ready',typeof name==='string'?name:null)
    if(Notification.isSupported()) new Notification({title:'Lumen',body:'An update is ready. Restart Lumen to use it.'}).show()
  })
  async function look() {
    try {
      const response=await net.fetch(FEED,{cache:'no-store',signal:AbortSignal.timeout(30000)})
      if(!response.ok) throw Error('Feed '+response.status)
      const feed=await response.json()
      if(!newer(feed,app.getVersion())) return set('current')
      set('downloading')
      serving=await serveUpdate(await fetchUpdate(net.fetch,feed.currentRelease,folder),feed.currentRelease)
      autoUpdater.setFeedURL({url:serving.url,serverType:'json'})
      autoUpdater.checkForUpdates()
    } catch {done();set('failed')}
  }
  function check() {
    if(['checking','downloading','ready'].includes(phase)) return status()
    set('checking')
    void look()
    return status()
  }
  const route=slug=>()=>{if(!win.isDestroyed()) void wc.executeJavaScript('location.hash='+JSON.stringify('/'+slug)).catch(()=>{})}
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Lumen',submenu:[{role:'about'},{type:'separator'},
      {label:'Settings…',accelerator:'CmdOrCtrl+,',click:route('settings')},
      {label:'Check for Updates…',click:()=>{route('settings?settingsTab=updates')();check()}},
      {type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},{role:'quit'}]},
    {role:'editMenu'},
    {label:'View',submenu:[{label:'Graph',accelerator:'CmdOrCtrl+Shift+G',click:route('graph')},
      {type:'separator'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]},
    {role:'windowMenu'},
    {role:'help',submenu:[{label:'Guide',click:route('guide')},
      {label:'Lumen on tuturuuu.com',click:()=>void shell.openExternal('https://tuturuuu.com/download#lumen')}]}
  ]))
  function bind(key,fn) {
    ipcMain.handle('lumen:'+key,(event,...args)=>{
      if(event.sender!==wc || event.senderFrame!==wc.mainFrame ||
          new URL(event.senderFrame.url).origin!==origin) throw Error('Untrusted caller')
      return fn(...args)
    })
  }
  bind('status',status)
  bind('check',check)
  bind('automatic',value=>{
    if(typeof value!=='boolean') throw Error('Invalid preference')
    const temp=file+'.'+randomUUID()+'.new'
    try {
      fs.writeFileSync(temp,JSON.stringify({automatic:value}),{mode:0o600,flag:'wx'})
      fs.renameSync(temp,file)
    } catch(error) {fs.rmSync(temp,{force:true});throw error}
    automatic=value
    return status()
  })
  bind('install',()=>{
    if(phase!=='ready') return false
    // An answer that is being written is finished first, without a question.
    waiting??=answered(win).then(done=>{if(done && phase==='ready') return finish(0,true)}).finally(()=>{waiting=undefined})
    return true
  })
  const soon=setTimeout(()=>{if(automatic) check()},10000)
  const timer=setInterval(()=>{if(automatic) check()},EVERY)
  soon.unref()
  timer.unref()
  win.once('closed',()=>{clearTimeout(soon);clearInterval(timer)})
}
module.exports={install,newer}
