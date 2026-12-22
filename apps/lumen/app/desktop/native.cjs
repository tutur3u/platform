const {Menu,Notification,ipcMain,dialog,app}=require('electron')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {join}=require('node:path')
const {readStatus}=require('./updates.cjs')
function install(win,root,origin,finish) {
  const wc=win.webContents
  const prefs=join(root,'preferences.json')
  let channel='nightly',automatic=true
  try {
    const saved=JSON.parse(fs.readFileSync(prefs,'utf8'))
    if(saved.channel==='stable') channel='stable'
    automatic=saved.automatic!==false
  } catch {}
  const status=()=>({channel,automatic,feed:readStatus(root,channel),sync:false})
  let seen
  function check(){
    const result=status()
    const revision=result.feed?.revision
    if(seen!==undefined && revision && result.feed.phase==='ready' &&
        (seen?.revision!==revision || seen.phase!=='ready') && Notification.isSupported())
      new Notification({title:app.name,body:'A private preview is ready for review.'}).show()
    seen=result.feed
    return result
  }
  const route=slug=>()=>{if(!win.isDestroyed()) void wc.executeJavaScript('location.hash='+JSON.stringify('/'+slug)).catch(()=>{})}
  function updateTitle() {
    const title=channel==='nightly'?'Lumen (Nightly)':'Lumen'
    app.setName(title)
    win.setTitle(title)
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {label:app.name,submenu:[{role:'about'},{label:'Settings',accelerator:'CmdOrCtrl+,',click:route('settings')},
        {label:'Updates',click:route('updates')},{role:'quit'}]},
      {role:'editMenu'},
      {label:'Workspace',submenu:[{label:'Graph',accelerator:'CmdOrCtrl+Shift+G',click:route('graph')},
        {label:'Changelog',click:route('changelog')},{label:'Local AI',click:route('settings?settingsTab=local')}]},
      {role:'windowMenu'}
    ]))
  }
  updateTitle()
  function bind(key,fn) {
    ipcMain.handle('nightly:'+key,(event,...args)=>{
      if(event.sender!==wc || event.senderFrame!==wc.mainFrame ||
          new URL(event.senderFrame.url).origin!==origin) throw Error('Untrusted caller')
      return fn(...args)
    })
  }
  bind('status',check)
  bind('preferences',(next,auto)=>{
    if(!['stable','nightly'].includes(next)||typeof auto!=='boolean') throw Error('Invalid preference')
    const temp=prefs+'.'+randomUUID()+'.new'
    fs.writeFileSync(temp,JSON.stringify({channel:next,automatic:auto}),{mode:0o600,flag:'wx'})
    try {fs.renameSync(temp,prefs)}
    catch(error) {fs.rmSync(temp,{force:true});throw error}
    const changed=channel!==next
    channel=next;automatic=auto;seen=undefined
    if(changed) updateTitle()
    return check()
  })
  let asking=false
  bind('restart',async()=>{
    if(asking) return false
    asking=true
    try {
      const {response}=await dialog.showMessageBox(win,{message:'Restart the current private build?',
        detail:'Save your work first. This will not switch builds.',buttons:['Cancel','Restart'],cancelId:0,defaultId:0})
      if(response!==1 || win.isDestroyed()) return false
      app.relaunch()
      void finish(0)
      return true
    } finally { asking=false }
  })
  if(automatic) check()
  const timer=setInterval(()=>{
    if(!automatic || wc.isDestroyed()) return
    const result=check()
    if(wc.mainFrame.url.startsWith(origin+'/')) wc.send('nightly:changed',result)
  },60000)
  timer.unref()
  win.once('closed',()=>clearInterval(timer))
}
module.exports={install}
