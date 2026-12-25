/** What the page says is 'answer', nothing, or 'unknown' when it cannot tell. */
const says=name=>`(async()=>{if(!window.${name}) return 'unknown';return await Promise.resolve(window.${name}()).then(busy=>busy?'answer':'',()=>'unknown')})()`
/** An answer that Lumen is writing. */
const ANSWERING=says('lumenAnswering')
/** The same, or anything else a restart would cut short after a wait: Talk, Dictate, an import, a question on its way. */
const OCCUPIED=says('lumenOccupied')
/** Text that is not saved. The page itself says so when it is about to be left. */
const TEXT=`(()=>{const leave=new Event('beforeunload',{cancelable:true});window.dispatchEvent(leave);
  return leave.defaultPrevented||window.lumenUnsaved?.()?'text':''})()`
/** How long the question about an answer stays open. Whoever asked Lumen to quit may not be there, as when an installer does. */
const WAIT=15
const words=(vi,kind)=>({type:'warning',defaultId:0,cancelId:0,...(kind==='answer'?(vi
  ?{message:'Lumen vẫn đang viết câu trả lời.',detail:`Thoát bây giờ sẽ dừng câu trả lời, và phần đã viết không được lưu. Nếu bạn không chọn, Lumen sẽ thoát sau ${WAIT} giây.`,buttons:['Quay lại','Vẫn thoát']}
  :{message:'Lumen is still writing an answer.',detail:`Quitting now stops it, and what is written so far is not saved. If you do not choose, Lumen quits in ${WAIT} seconds.`,buttons:['Go back','Quit anyway']}):kind==='both'?(vi
  ?{message:'Có nội dung chưa được lưu, và Lumen vẫn đang viết câu trả lời.',detail:'Rời đi bây giờ sẽ làm mất nội dung đó và dừng câu trả lời. Phần đã viết của câu trả lời không được lưu.',buttons:['Quay lại','Rời đi, không lưu']}
  :{message:'Some text is not saved yet, and Lumen is still writing an answer.',detail:'Leaving now loses that text and stops the answer. What is written of the answer so far is not saved.',buttons:['Go back','Leave without saving']}):(vi
  ?{message:'Có nội dung chưa được lưu.',detail:'Rời đi bây giờ sẽ làm mất nội dung đó.',buttons:['Quay lại','Rời đi, không lưu']}
  :{message:'Some text is not saved yet.',detail:'Leaving now loses it.',buttons:['Go back','Leave without saving']}))})

/** Going back to the version before is for a build that no longer works, so it asks where a restart would only wait. `text` says that some is not saved. */
const backWords=(vi,unknown,text)=>({type:'warning',defaultId:0,cancelId:0,...(vi?{
  message:unknown?'Lumen không xác định được có câu trả lời nào đang viết dở hay không. Quay lại phiên bản trước ngay bây giờ?':'Lumen vẫn đang làm việc. Quay lại phiên bản trước ngay bây giờ?',
  detail:(unknown?'Nếu có, câu trả lời đó sẽ dừng, và phần đã viết không được lưu.':'Việc đang làm sẽ dừng, chẳng hạn một câu trả lời, và phần đã viết không được lưu.')+(text?' Cũng có nội dung chưa được lưu và sẽ bị mất.':''),
  buttons:['Hủy','Quay lại ngay']}:{
  message:unknown?"Lumen can't tell whether an answer is still being written. Go back now?":'Lumen is still working. Go back now?',
  detail:(unknown?'If one is, it stops, and what is written so far is not saved.':'What it is doing stops, such as an answer, and what is written so far is not saved.')+(text?' Some text is not saved either, and is lost.':''),
  buttons:['Cancel','Go back now']})})

/** What the page says, or `silent` when it says nothing in time. A window that is gone says an empty string. */
async function told(win,code,patience=2000,silent='') {
  if(!win || win.isDestroyed()) return ''
  let timer
  const late=new Promise(done=>{timer=setTimeout(done,patience,silent)})
  const said=await Promise.race([win.webContents.executeJavaScript(code).then(value=>typeof value==='string'?value:silent,()=>silent),late])
  clearTimeout(timer)
  return win.isDestroyed() ? '' : said
}
/** Whether some text is not saved. A page that hangs says nothing, and is not waited for. */
const typed=async(win,patience)=>await told(win,TEXT,patience)==='text'
/** What leaving now would lose: 'text', 'answer', 'both' or nothing. `answer` also says when the page cannot tell. */
async function losing(win,patience) {
  const [text,answer]=await Promise.all([typed(win,patience),told(win,ANSWERING,patience,'unknown')])
  const kind=!text?answer==='answer'?'answer':'':answer==='answer'?'both':'text'
  return {kind,answer}
}
/** The same in one word, or an empty string. */
const unsaved=async(win,patience)=>(await losing(win,patience)).kind
/** Whether an answer is being written, for an update: it also waits when nobody can tell. */
const writing=async(win,patience)=>Boolean(await told(win,ANSWERING,patience,'unknown'))

/**
 * Waits without a question until no answer is being written. After a wait the press was a while ago, so it then also waits
 * for whatever else the person began. False when the window is gone, or after `most` milliseconds. With `ask` it asks
 * instead of giving up, and also as soon as nobody can tell. The answer to that is then the result. With `late` the press
 * was a while ago already.
 */
async function answered(win,{every=1000,most=600000,patience,ask,late=false}={}) {
  for(let waited=0;;waited+=every) {
    const busy=await told(win,waited || late?OCCUPIED:ANSWERING,patience,'unknown')
    if(!win || win.isDestroyed()) return false
    if(!busy) return true
    if(ask && (busy==='unknown' || waited>=most)) return ask(busy==='unknown')
    if(waited>=most) return false
    await new Promise(done=>setTimeout(done,every))
  }
}

let open
/** The Mac shuts down: a question about an answer goes away, and Lumen quits. */
const hurry=()=>open?.abort()
/**
 * Asks before something is lost, and names all of it. An update never asks about an answer: it is refused, and waits. When
 * the Mac shuts down nobody is asked about one either, and Lumen quits. A page that does not answer must not keep Lumen
 * open, but it does keep an update away.
 */
async function mayLeave(win,dialog,vi,{patience,update=false,off=false,wait=WAIT*1000}={}) {
  const {kind,answer}=await losing(win,patience)
  if(update && answer) return false
  if(!kind) return true
  if(kind!=='answer') {
    if((await dialog.showMessageBox(win,words(vi,kind))).response!==1) return false
    // The question can stay open for long.
    return !update || !await writing(win,patience)
  }
  if(off) return true
  const mine=open=new AbortController()
  const timer=setTimeout(()=>mine.abort(),wait)
  try {return (await dialog.showMessageBox(win,{...words(vi,kind),signal:mine.signal})).response===1 || mine.signal.aborted}
  finally {clearTimeout(timer);if(open===mine) open=undefined}
}

/** Closing the window or opening another project asks the page, which can only say no. This asks the person. */
function askOnLeave(win,dialog,vi) {
  win.webContents.on('will-prevent-unload',event=>{if(dialog.showMessageBoxSync(win,words(vi()))===1) event.preventDefault()})
}
module.exports={backWords,typed,unsaved,writing,answered,mayLeave,hurry,askOnLeave}
