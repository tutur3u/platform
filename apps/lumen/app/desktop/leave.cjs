/** Whether leaving the page now would lose text: what the page itself says when it is about to be left. */
const LOSING=`(()=>{const leave=new Event('beforeunload',{cancelable:true});window.dispatchEvent(leave);
  return leave.defaultPrevented||Boolean(window.lumenUnsaved?.())})()`
const words=vi=>({type:'warning',defaultId:0,cancelId:0,...(vi
  ?{message:'Có nội dung chưa được lưu.',detail:'Rời đi bây giờ sẽ làm mất nội dung đó.',buttons:['Quay lại','Rời đi, không lưu']}
  :{message:'Some text is not saved yet.',detail:'Leaving now loses it.',buttons:['Go back','Leave without saving']})})

/** Whether text would be lost now. A page that does not answer must not keep Lumen open. */
async function unsaved(win,patience=2000) {
  if(!win || win.isDestroyed()) return false
  let timer
  const silent=new Promise(done=>{timer=setTimeout(done,patience,false)})
  const losing=await Promise.race([win.webContents.executeJavaScript(LOSING).catch(()=>false),silent])
  clearTimeout(timer)
  return Boolean(losing) && !win.isDestroyed()
}

/** Asks before text is lost. */
async function mayLeave(win,dialog,vi,patience) {
  if(!await unsaved(win,patience)) return true
  return (await dialog.showMessageBox(win,words(vi))).response===1
}

/** Closing the window or opening another project asks the page, which can only say no. This asks the person. */
function askOnLeave(win,dialog,vi) {
  win.webContents.on('will-prevent-unload',event=>{if(dialog.showMessageBoxSync(win,words(vi()))===1) event.preventDefault()})
}
module.exports={unsaved,mayLeave,askOnLeave}
