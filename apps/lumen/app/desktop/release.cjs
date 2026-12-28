const {Menu,Notification,ipcMain,shell,app,autoUpdater,net}=require('electron')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {join}=require('node:path')
const {findUpdate,serveUpdate}=require('./release-feed.cjs')
const {answered}=require('./leave.cjs')
const {keepNotice}=require('./notice.cjs')
const {keepNeeds}=require('./needs.cjs')
const {offerUpgrade}=require('./upgrade.cjs')

const EVERY=6*60*60*1000

/** The public app: standard menus, and updates checked against the release key, then by macOS against this app's signature. `engine` asks Lumen's own service. */
function install(win,root,origin,finish,engine) {
  const wc=win.webContents
  const file=join(root,'updates.json')
  let automatic=true
  try { automatic=JSON.parse(fs.readFileSync(file,'utf8')).automatic!==false } catch {}
  let phase='idle',next=null,serving=null,waiting
  const notice=keepNotice(join(root,'notice.json'))
  const needs=keepNeeds(join(root,'needs.json'))
  const folder=join(root,'update')
  const done=()=>{serving?.close();serving=null;fs.rmSync(folder,{recursive:true,force:true})}
  const status=()=>({version:app.getVersion(),automatic,phase,next,moved:notice.status(app.getVersion())})
  const tell=(channel,value)=>{if(!wc.isDestroyed() && wc.mainFrame.url.startsWith(origin+'/')) wc.send(channel,value)}
  function set(value,version=null) {
    phase=value
    next=version
    tell('lumen:update',status())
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
      const found=await findUpdate(net.fetch,app.getVersion(),folder,{begun:()=>set('downloading'),notice:notice.take,held:needs.held})
      // What an earlier run left when Lumen was quit halfway goes too.
      if(!found) {done();return set('current')}
      const least=await needs.tooNew(found.version,found.file,folder)
      if(least) {
        done()
        if(Notification.isSupported()) new Notification({title:'Lumen',body:`Lumen ${found.version} needs macOS ${least} or later. This Mac keeps the version it has.`}).show()
        return set('current')
      }
      serving=await serveUpdate(found.file,found.version)
      autoUpdater.setFeedURL({url:serving.url,serverType:'json'})
      autoUpdater.checkForUpdates()
    } catch {done();set('failed')}
  }
  function check() {
    // While Tuturuuu is being fetched, Lumen itself is not replaced.
    if(upgrade.going()) return status()
    void upgrade.look()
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
  // Beside the updates, with a status of its own: whatever happens to it, updates go on as if it were not there.
  const upgrade=offerUpgrade({win,root,finish,engine,bind,tell})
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
  bind('moved',()=>{notice.shown(app.getVersion());return status()})
  bind('install',()=>{
    if(phase!=='ready' || upgrade.going()) return false
    // An answer that is being written is finished first, without a question. An upgrade that began meanwhile goes first.
    waiting??=answered(win).then(done=>{if(done && phase==='ready' && !upgrade.going()) return finish(0,true)}).finally(()=>{waiting=undefined})
    return true
  })
  const soon=setTimeout(()=>{if(automatic) check()},10000)
  const timer=setInterval(()=>{if(automatic) check()},EVERY)
  soon.unref()
  timer.unref()
  win.once('closed',()=>{clearTimeout(soon);clearInterval(timer)})
}
module.exports={install}
