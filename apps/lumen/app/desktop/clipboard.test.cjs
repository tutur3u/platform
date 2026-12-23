const test = require('node:test')
const assert = require('node:assert/strict')
const {guard,PRESS_MS} = require('./microphone.cjs')
const origin='http://127.0.0.1:4848'
function setup() {
  const state={time:1_000_000,asked:0}
  let input
  const wc={on:(name,fn)=>{assert.ok(['input-event','did-start-navigation','did-navigate'].includes(name));if(name==='input-event') input=fn}}
  wc.mainFrame={url:origin+'/#/chat'}
  const ses={setPermissionRequestHandler:fn=>{state.request=fn},setPermissionCheckHandler:fn=>{state.check=fn}}
  const {arm}=guard({ses,wc,origin,now:()=>state.time,askSystem:async()=>{state.asked++;return true}})
  const request=(name,details,contents=wc)=>new Promise(done=>state.request(contents,name,done,details))
  return {state,wc,arm:()=>arm({sender:wc,senderFrame:wc.mainFrame}),press:(value={type:'mouseUp',button:'left'})=>input({},value),
    copy:(change={},{name='clipboard-sanitized-write',contents}={})=>request(name,{isMainFrame:true,requestingUrl:origin+'/',...change},contents),
    talk:()=>request('media',{isMainFrame:true,mediaTypes:['audio'],requestingUrl:origin+'/'})}
}
test('a click, tap, Enter or Space lets the page copy once',async()=>{
  const app=setup()
  for(const value of [{type:'mouseUp',button:'left'},{type:'gestureTap'},{type:'rawKeyDown',key:'Enter'},{type:'keyDown',key:' '},{type:'rawKeyDown',keyCode:'Space'}]) {
    app.press(value)
    assert.equal(await app.copy(),true,JSON.stringify(value))
    assert.equal(await app.copy(),false,'one press, one copy')
  }
  app.press();app.state.time+=PRESS_MS
  assert.equal(await app.copy(),true)
  assert.equal(app.state.asked,0,'copying never asks for the microphone')
})
test('no press, an old press or another input copies nothing',async()=>{
  const app=setup()
  assert.equal(await app.copy(),false)
  for(const value of [{type:'mouseMove'},{type:'mouseDown',button:'left'},{type:'mouseUp',button:'right'},{type:'keyDown',key:'a'},{type:'keyUp',key:'Enter'},{type:'mouseWheel'}]) {
    app.press(value)
    assert.equal(await app.copy(),false,JSON.stringify(value))
  }
  app.press();app.state.time+=PRESS_MS+1
  assert.equal(await app.copy(),false)
})
test('another page, frame or window copies nothing, and uses up the press',async()=>{
  const app=setup()
  const refused=[[{isMainFrame:false}],[{isMainFrame:undefined}],[{requestingUrl:'https://example.com/'}],[{requestingUrl:'http://127.0.0.1:4849/'}],
    [{requestingUrl:'http://localhost:4848/'}],[{requestingUrl:'http://a:b@127.0.0.1:4848/'}],[{requestingUrl:'about:blank'}],[{requestingUrl:undefined}],
    [{},{contents:{}}],[{},{contents:null}]]
  for(const given of refused) {
    app.press()
    assert.equal(await app.copy(...given),false,JSON.stringify(given[0]))
    assert.equal(await app.copy(),false)
  }
})
test('reading the clipboard stays refused, also right after a press',async()=>{
  const app=setup()
  for(const name of ['clipboard-read','deprecated-sync-clipboard-read','clipboard-write','clipboard','unknown']) {
    app.press()
    assert.equal(await app.copy({},{name}),false,name)
  }
  app.press()
  for(const name of ['clipboard-sanitized-write','clipboard-read','deprecated-sync-clipboard-read'])
    assert.equal(app.state.check(app.wc,name,origin,{isMainFrame:true,requestingUrl:origin+'/'}),false,name)
})
test('a request without details is refused, not a fault',async()=>{
  const app=setup()
  app.press()
  assert.equal(await new Promise(done=>app.state.request(app.wc,'clipboard-sanitized-write',done)),false)
})
test('copying never opens the microphone, and the microphone never lets the page copy',async()=>{
  const app=setup()
  app.press();assert.equal(await app.copy(),true)
  assert.equal(await app.talk(),false)
  // As before, any other request uses up a microphone that was about to start.
  app.press();assert.equal(app.arm(),true)
  assert.equal(await app.copy(),true)
  assert.equal(await app.talk(),false)
  assert.equal(app.state.asked,0)
  // Dictate still works right after a copy, with a press of its own.
  app.press();assert.equal(app.arm(),true);assert.equal(await app.talk(),true)
  app.state.time+=PRESS_MS+1
  assert.equal(app.arm(),false);assert.equal(await app.copy(),false)
})
