const fs=require('node:fs')
const {randomUUID}=require('node:crypto')

const CHOICES=['last','normal','maximized','fullscreen','minimized']
const SIZE={width:1280,height:850}
const SMALLEST=200
// How long a restart for an update may take and still count as one.
const RESTART=600000

/** What was kept from before. Anything missing or damaged counts as never kept. */
function read(file) {
  let found=null
  try {found=JSON.parse(fs.readFileSync(file,'utf8'))} catch {}
  const {x,y,width,height}=found?.bounds ?? {}
  const whole=[x,y,width,height].every(value=>Number.isSafeInteger(value) && Math.abs(value)<=100000) && width>=SMALLEST && height>=SMALLEST
  return {open:CHOICES.includes(found?.open)?found.open:'last',bounds:whole?{x,y,width,height}:null,
    maximized:found?.maximized===true,fullscreen:found?.fullscreen===true,minimized:found?.minimized===true,
    restarted:Number.isSafeInteger(found?.restarted)?found.restarted:0}
}
function write(file,value) {
  const temp=file+'.'+randomUUID()+'.new'
  try {
    fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx'})
    fs.renameSync(temp,file)
  } catch(error) {fs.rmSync(temp,{force:true});throw error}
}

/** Where the window opens: on the screen that held most of it, all of it visible. `areas` starts with the main screen. */
function fit(bounds,areas) {
  // Without a screen macOS can report one of size 0.
  areas=areas.filter(({width,height})=>width>0 && height>0)
  const [main]=areas
  if(!main) return {...SIZE}
  if(!bounds) return {width:Math.min(SIZE.width,main.width),height:Math.min(SIZE.height,main.height)}
  const across=(from,length,start,size)=>Math.max(0,Math.min(from+length,start+size)-Math.max(from,start))
  const shared=area=>across(bounds.x,bounds.width,area.x,area.width)*across(bounds.y,bounds.height,area.y,area.height)
  const area=areas.reduce((best,next)=>shared(next)>shared(best)?next:best)
  const width=Math.min(bounds.width,area.width),height=Math.min(bounds.height,area.height)
  // Its screen is gone, so its old place says nothing.
  if(!shared(area)) return {x:area.x+Math.round((area.width-width)/2),y:area.y+Math.round((area.height-height)/2),width,height}
  return {x:Math.min(Math.max(bounds.x,area.x),area.x+area.width-width),y:Math.min(Math.max(bounds.y,area.y),area.y+area.height-height),width,height}
}

/** How the window opens. One that opens minimized takes its last form when it comes forward. After an update only the last form counts. */
function plan({open,maximized,fullscreen,minimized},again=false) {
  const last=again || open==='last' || open==='minimized'
  return {minimized:again?minimized:open==='minimized',maximized:last?maximized:open==='maximized',fullscreen:last?fullscreen:open==='fullscreen'}
}

/** Keeps the size, place and form of the window in a small file, and opens it the same way. Without that file it opens as usual. */
function windowState(file,areas,{updating=false,hidden=()=>false,now=Date.now}={}) {
  const state=read(file)
  const since=now()-state.restarted
  const again=updating || (since>=0 && since<RESTART)
  let win,timer,shown=false,asked=false,waiting=false,written=JSON.stringify(state)
  state.restarted=0
  function look() {
    if(!shown || win.isDestroyed()) return
    // A window out of sight keeps the form it had before.
    state.minimized=win.isMinimized() || hidden()
    if(state.minimized || waiting) return
    state.fullscreen=win.isFullScreen()
    if(state.fullscreen) return
    state.maximized=win.isMaximized()
    // The normal size is the one to go back to, so only a normal window changes it.
    if(!state.maximized) state.bounds=win.getBounds()
  }
  /** `restart` says that an update opens Lumen again right after this. */
  function save(restart=false) {
    clearTimeout(timer)
    try {
      look()
      state.restarted=restart?now():0
      const text=JSON.stringify(state)
      if(text!==written) write(file,state)
      written=text
    } catch {}
  }
  // Changing form passes through many sizes. Only the one it ends in counts.
  const later=()=>{clearTimeout(timer);timer=setTimeout(()=>save(),1000);timer.unref?.()}
  function forward() {
    if(!shown) {asked=true;return}
    if(win.isDestroyed()) return
    if(win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  return {
    bounds:()=>fit(state.bounds,areas),
    watch(value) {
      win=value
      for(const event of ['resize','move','maximize','unmaximize','enter-full-screen','leave-full-screen','minimize','restore']) win.on(event,later)
      win.on('close',()=>save())
    },
    /** Shows the finished page. Someone who asked for Lumen meanwhile gets it in front. After an update it takes no focus. */
    show() {
      const {minimized,maximized,fullscreen}=plan(state,again)
      const take=()=>{
        if(maximized) win.maximize()
        if(fullscreen) win.setFullScreen(true)
      }
      shown=true
      later()
      if(minimized && !asked) {
        win.once('restore',take)
        win.minimize()
        return
      }
      const quiet=again && !asked
      // macOS brings an app to the front when it enters full screen. So after an update that waits until the person comes back.
      // It listens before the window shows, because macOS may give it the focus right then.
      if(fullscreen && quiet) {
        waiting=true
        win.once('focus',()=>{
          waiting=false
          win.setFullScreen(true)
        })
      }
      if(maximized) win.maximize()
      if(quiet) return win.showInactive()
      win.show()
      if(fullscreen) win.setFullScreen(true)
    },
    forward,
    /** A click on the Dock icon. macOS brings a window that is already open forward itself, but not one that is minimized or hidden. */
    activate() {if(shown && !win.isDestroyed() && (win.isMinimized() || !win.isVisible())) forward()},
    save,
    choice:()=>state.open,
    choose(value) {
      if(!CHOICES.includes(value)) throw Error('Invalid preference')
      look()
      write(file,{...state,open:value})
      state.open=value
      written=JSON.stringify(state)
      return value
    },
  }
}
module.exports={read,fit,plan,windowState}
