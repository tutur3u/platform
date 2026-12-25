const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {basename,dirname,join}=require('node:path')

const pause=ms=>new Promise(done=>setTimeout(done,ms))
/** All of the file is on the disk before it takes its name. Some drives cannot say so, and that alone is no failure. */
async function settleOnDisk(handle) {
  try {await handle.sync()} catch(error) {if(!['EINVAL','ENOTSUP','ENOSYS'].includes(error.code)) throw error}
}
async function onDisk(path) {
  const file=await fs.promises.open(path,'r+')
  try {await settleOnDisk(file)} finally {await file.close()}
}
/** Copies what is in a file and nothing else, because many sticks and network drives cannot hold its rights and attributes. */
async function copyContent(from,to) {
  const source=await fs.promises.open(from,'r')
  try {
    const target=await fs.promises.open(to,'wx',0o600)
    try {
      const part=Buffer.allocUnsafe(1<<20)
      for(let size;(size=(await source.read(part,0,part.length)).bytesRead);)
        for(let at=0;at<size;) at+=(await target.write(part,at,size-at)).bytesWritten
      await settleOnDisk(target)
    } finally {await target.close()}
  } finally {await source.close()}
}
/** Which file lies at a place, or nothing. */
function fileAt(path) {
  try {
    const {dev,ino,size,mtimeMs}=fs.lstatSync(path)
    return [dev,ino,size,mtimeMs].join()
  } catch(error) {if(error.code!=='ENOENT') throw error}
}
/**
 * Puts a finished file at the place that was chosen, in one step. `agreed` is the file that lay there when the person agreed
 * to replace it. False when another one lies there by now, which nobody agreed to replace.
 */
function put(from,path,agreed) {
  const now=fileAt(path)
  if(now) {
    if(now!==agreed) return false
    fs.renameSync(from,path)
    return true
  }
  // Takes the name first, so that a file that comes at the same moment is not replaced.
  try {fs.closeSync(fs.openSync(path,'wx',0o600))} catch(error) {
    if(error.code==='EEXIST') return false
    throw error
  }
  try {fs.renameSync(from,path)} catch(error) {fs.rmSync(path,{force:true});throw error}
  return true
}
const words=vi=>({type:'error',...(vi
  ?{message:'Không lưu được tệp.',detail:'Nơi bạn chọn vẫn như cũ. Có thể không còn đủ dung lượng trống, hoặc Lumen không được phép ghi vào đó. Hãy thử lại hoặc chọn nơi khác.',buttons:['Đóng']}
  :{message:'The file could not be saved.',detail:'Nothing was changed at the place you chose. There may be too little free space, or Lumen may not write there. Try again, or choose another place.',buttons:['Close']})})

/**
 * Asks where a file from the page goes. Until the person has said so and all of it is there, it lies in `folder`, which is
 * Lumen's own. `asking` is true while Lumen asks whether to leave, and `closing` once it leaves.
 * `told` hears how each one ended, by its address: 'completed' only once the file is in its place, 'cancelled' or 'interrupted'.
 * When the window closes, macOS ends an open question about the place as if it had been answered, so such an answer does not count.
 * win.hide() and win.setEnabled(true) end it the same way, but without "close". Lumen must not call them while it is open.
 */
function keepDownloads({folder,win,dialog,vi,asking,closing,told=()=>{},settle=250,sameDisk=(a,b)=>fs.statSync(a).dev===fs.statSync(b).dev,copy=copyContent}) {
  const open=new Set(),partial=new Set()
  let turn=Promise.resolve()
  /** What an earlier run left goes too. */
  function clear() {
    for(const path of partial) try {fs.rmSync(path,{force:true})} catch {}
    try {fs.rmSync(folder,{recursive:true,force:true})} catch {}
  }
  async function tell() {
    const parent=win()
    if(parent && !parent.isDestroyed()) await dialog.showMessageBox(parent,words(vi()))
  }
  async function move(held,path,agreed) {
    if(sameDisk(dirname(path),held)) {
      await onDisk(held)
      return put(held,path,agreed)
    }
    // Another disk. The new file is whole before it takes the name.
    const near=join(dirname(path),`.${basename(path).slice(0,40)}.${randomUUID()}.partial`)
    partial.add(near)
    try {
      await copy(held,near)
      return put(near,path,agreed)
    } finally {
      fs.rmSync(near,{force:true})
      partial.delete(near)
    }
  }
  /** Electron takes an item away once it is done, so it is not asked for its state. */
  const drop=one=>{if(!one.done) one.item.cancel();return 'cancelled'}
  async function keep(one,name,held,ended) {
    for(;;) {
      const parent=win()
      if(closing() || parent.isDestroyed()) return drop(one)
      let cut=false
      const close=()=>{cut=true}
      parent.on('close',close)
      const {canceled,filePath}=await dialog.showSaveDialog(parent,{defaultPath:name})
      const agreed=!canceled && filePath ? fileAt(filePath) : undefined
      // The news that the window closes can come behind the answer.
      await pause(settle)
      parent.removeListener('close',close)
      if(closing()) return drop(one)
      if(cut) {
        // The window took the question with it. It comes again if Lumen stays.
        while(asking()) await pause(100)
        continue
      }
      if(canceled || !filePath) return drop(one)
      one.chosen=true
      if(!await ended) throw Error('The download did not end well')
      if(await move(held,filePath,agreed)) return 'completed'
      one.chosen=false
    }
  }
  function take(event,item) {
    const name=item.getFilename(),url=item.getURL(),held=join(folder,randomUUID())
    try {
      fs.mkdirSync(folder,{recursive:true,mode:0o700})
      item.setSavePath(held)
    } catch {
      event.preventDefault()
      told(url,'interrupted')
      return void tell()
    }
    const one={item,chosen:false,done:false}
    const ended=new Promise(resolve=>item.once('done',(_event,state)=>{one.done=true;resolve(state==='completed')}))
    open.add(one)
    // One question at a time.
    one.over=turn=turn.then(()=>keep(one,name,held,ended)).then(state=>told(url,state),()=>{drop(one);told(url,'interrupted');return tell()}).catch(()=>{}).finally(()=>{
      open.delete(one)
      try {fs.rmSync(held,{force:true})} catch {}
    })
  }
  /** Lumen leaves. Files without a place are given up. Something to wait for only while one with a place is not there yet, for at most `most` milliseconds. */
  function leave(most) {
    const saving=[...open].filter(({chosen})=>chosen)
    for(const one of open) if(!one.chosen) drop(one)
    return saving.length ? Promise.race([Promise.all(saving.map(({over})=>over)),pause(most)]) : undefined
  }
  clear()
  return {take,leave,clear}
}
module.exports={keepDownloads}
