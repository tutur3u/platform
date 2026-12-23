/** How much memory the window takes, in MB. Only the page of Lumen itself may ask. */
function memoryOf({app,wc,event,trusted}) {
  if(event.sender!==wc || event.senderFrame!==wc.mainFrame || !trusted(event.senderFrame.url)) throw Error('Untrusted caller')
  const pid=wc.getOSProcessId()
  const found=app.getAppMetrics().find((one)=>one.pid===pid)
  return found ? Math.round(found.memory.workingSetSize/1024) : undefined
}
module.exports={memoryOf}
