const {totalmem} = require('node:os')
/**
 * How much memory reading a PDF takes, in MB, and how much it may take on this Mac. It runs in a frame with a process of its
 * own; without one it is the whole window. `left` is what readers that were taken away still hold: their process ends a while
 * later, and until then a new frame would get the same one. Only the page of Lumen itself may ask.
 */
const readers=new Set()
function memoryOf({app,wc,event,trusted,total=totalmem()}) {
  if(event.sender!==wc || event.senderFrame!==wc.mainFrame || !trusted(event.senderFrame.url)) throw Error('Untrusted caller')
  const own=wc.getOSProcessId()
  const frames=new Set(wc.mainFrame.framesInSubtree.map((frame)=>frame.osProcessId).filter((pid)=>pid && pid!==own))
  const apart=frames.size>0
  const all=app.getAppMetrics(), taken=(list)=>Math.round(list.reduce((sum,one)=>sum+one.memory.workingSetSize,0)/1024)
  for(const pid of readers) if(!all.some((one)=>one.pid===pid)) readers.delete(pid)
  for(const pid of frames) readers.add(pid)
  const found=all.filter((one)=>apart ? frames.has(one.pid) : one.pid===own)
  if(!found.length) return undefined
  const mb=total/1024/1024
  return {used:taken(found),left:taken(all.filter((one)=>readers.has(one.pid) && !frames.has(one.pid))),most:Math.round(apart ? Math.min(1_600,mb/6) : Math.min(2_200,mb/4)),apart}
}
module.exports={memoryOf}
