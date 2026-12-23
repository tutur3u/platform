const test = require('node:test')
const assert = require('node:assert/strict')
const {guard,PRESS_MS} = require('./microphone.cjs')
const origin='http://127.0.0.1:4848'
function setup({system=async()=>true}={}) {
  const state={time:1_000_000,asked:0}
  const heard={}
  const wc={on:(name,fn)=>{assert.ok(['input-event','did-start-navigation','did-navigate'].includes(name));heard[name]=fn}}
  wc.mainFrame={url:origin+'/#/chat'}
  const ses={setPermissionRequestHandler:fn=>{state.request=fn},setPermissionCheckHandler:fn=>{state.check=fn}}
  const {arm}=guard({ses,wc,origin,now:()=>state.time,askSystem:()=>{state.asked++;return system()}})
  const event={sender:wc,senderFrame:wc.mainFrame}
  return {state,wc,event,arm:(given=event)=>arm(given),press:(value={type:'mouseUp',button:'left'})=>heard['input-event']({},value),
    load:details=>heard['did-start-navigation']({isMainFrame:true,isSameDocument:false,...details}),
    appear:()=>heard['did-navigate']({}),
    ask:(change={},{name='media',contents=wc}={})=>new Promise(done=>state.request(contents,name,done,
      {isMainFrame:true,mediaTypes:['audio'],requestingUrl:origin+'/',...change}))}
}
test('a press lets the page use the microphone once',async()=>{
  const app=setup()
  app.press()
  assert.equal(app.arm(),true)
  assert.equal(await app.ask(),true)
  assert.equal(await app.ask(),false)
  assert.equal(app.arm(),false)
  assert.equal(await app.ask(),false)
  assert.equal(app.state.asked,1)
  for(const key of ['Enter',' ']) {
    app.press({type:'rawKeyDown',key})
    assert.equal(app.arm(),true)
    assert.equal(await app.ask(),true)
  }
})
test('no press, an old press or another input is refused',async()=>{
  const app=setup()
  assert.equal(await app.ask(),false)
  assert.equal(app.arm(),false)
  assert.equal(await app.ask(),false)
  for(const value of [{type:'mouseMove'},{type:'mouseUp',button:'right'},{type:'mouseUp'},{type:'keyDown',key:'a'},{type:'mouseWheel'}]) {
    app.press(value)
    assert.equal(app.arm(),false)
  }
  app.press();app.state.time+=PRESS_MS+1
  assert.equal(app.arm(),false)
  app.press();assert.equal(app.arm(),true);app.state.time+=PRESS_MS+1
  assert.equal(await app.ask(),false)
  // A press alone is not enough: the page must have asked for the microphone with it.
  app.press()
  assert.equal(await app.ask(),false)
  assert.equal(app.state.asked,0)
})
test('another page starts without the press, a move inside the page keeps it',async()=>{
  const app=setup()
  app.press();app.load()
  assert.equal(app.arm(),false)
  app.press();assert.equal(app.arm(),true);app.load()
  assert.equal(await app.ask(),false)
  app.load();app.press();app.appear()
  assert.equal(app.arm(),false)
  app.load();app.press();assert.equal(app.arm(),true);app.appear()
  assert.equal(await app.ask(),false)
  assert.equal(app.state.asked,0)
  for(const details of [{isSameDocument:true},{isMainFrame:false}]) {
    app.press();app.load(details);assert.equal(app.arm(),true);app.load(details)
    assert.equal(await app.ask(),true)
  }
})
test('camera, other permissions, pages and frames are refused, and use up the press',async()=>{
  const app=setup()
  const refused=[
    [{mediaTypes:['video']}],[{mediaTypes:['audio','video']}],[{mediaTypes:[]}],[{mediaTypes:undefined}],[{isMainFrame:false}],
    [{requestingUrl:'https://example.com/'}],[{requestingUrl:'http://127.0.0.1:4849/'}],[{requestingUrl:undefined}],
    [{},{contents:{}}],...['display-capture','geolocation','notifications','clipboard-read','midi','hid','serial','usb','fullscreen'].map(name=>[{},{name}])
  ]
  for(const given of refused) {
    app.press();assert.equal(app.arm(),true)
    assert.equal(await app.ask(...given),false,JSON.stringify(given[0]))
    assert.equal(await app.ask(),false)
  }
  assert.equal(app.state.asked,0)
  assert.equal(app.state.check(app.wc,'media',origin,{}),false)
})
test('only the page in the window can ask',()=>{
  const app=setup()
  for(const event of [{sender:{},senderFrame:app.wc.mainFrame},{sender:app.wc,senderFrame:{url:origin}},{sender:app.wc,senderFrame:null}]) {
    app.press()
    assert.throws(()=>app.arm(event),/Untrusted caller/)
  }
  app.wc.mainFrame.url='https://example.com/'
  assert.throws(()=>app.arm(),/Untrusted caller/)
})
test('a refusal or a fault in macOS refuses the page',async()=>{
  for(const system of [async()=>false,async()=>undefined,async()=>{throw Error('x')},()=>{throw Error('x')}]) {
    const app=setup({system})
    app.press();app.arm()
    assert.equal(await app.ask(),false)
  }
})
