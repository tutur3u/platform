const test=require('node:test')
const assert=require('node:assert/strict')
const {memoryOf}=require('./memory.cjs')
const app={getAppMetrics:()=>[{pid:1,memory:{workingSetSize:50*1024}},{pid:7,memory:{workingSetSize:900*1024}}]}
const mainFrame={url:'http://127.0.0.1:4848/'}
const wc={mainFrame,getOSProcessId:()=>7}
const trusted=(url)=>url.startsWith('http://127.0.0.1:4848/')
test('the page learns how much memory its own window takes',()=>{
  assert.equal(memoryOf({app,wc,event:{sender:wc,senderFrame:mainFrame},trusted}),900)
  assert.equal(memoryOf({app:{getAppMetrics:()=>[]},wc,event:{sender:wc,senderFrame:mainFrame},trusted}),undefined)
})
test('no other page or frame gets an answer',()=>{
  const frame={url:'http://127.0.0.1:4848/'}
  for(const event of [{sender:{},senderFrame:mainFrame},{sender:wc,senderFrame:frame}]) assert.throws(()=>memoryOf({app,wc,event,trusted}),/Untrusted/)
  assert.throws(()=>memoryOf({app,wc,event:{sender:wc,senderFrame:mainFrame},trusted:()=>false}),/Untrusted/)
})
