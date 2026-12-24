const test=require('node:test')
const assert=require('node:assert/strict')
const {memoryOf}=require('./memory.cjs')
const app={getAppMetrics:()=>[{pid:1,memory:{workingSetSize:50*1024}},{pid:7,memory:{workingSetSize:900*1024}}]}
const mainFrame={url:'http://127.0.0.1:4848/',osProcessId:7,framesInSubtree:[{osProcessId:7}]}
const GB=1024**3
const wc={mainFrame,getOSProcessId:()=>7}
const trusted=(url)=>url.startsWith('http://127.0.0.1:4848/')
const asked=(more)=>memoryOf({app,wc,event:{sender:wc,senderFrame:mainFrame},trusted,total:32*GB,...more})
test('the page learns how much memory its own window takes',()=>{
  assert.deepEqual(asked(),{used:900,left:0,most:2200,apart:false})
  assert.equal(asked({total:8*GB}).most,2048)
  assert.equal(asked({app:{getAppMetrics:()=>[]}}),undefined)
})
test('a frame with a process of its own is counted alone, against what this Mac has',()=>{
  const frame={...mainFrame,framesInSubtree:[{osProcessId:7},{osProcessId:1},{osProcessId:0}]}
  const own={...wc,mainFrame:frame}
  const of=(total)=>memoryOf({app,wc:own,event:{sender:own,senderFrame:frame},trusted,total})
  assert.deepEqual(of(32*GB),{used:50,left:0,most:1600,apart:true})
  assert.equal(of(8*GB).most,1365)
  // The frame was taken away, its process still runs. Then that is gone too.
  assert.deepEqual(asked(),{used:900,left:50,most:2200,apart:false})
  const alone={getAppMetrics:()=>[{pid:7,memory:{workingSetSize:900*1024}}]}
  assert.equal(asked({app:alone}).left,0)
  assert.equal(asked().left,0)
})
test('no other page or frame gets an answer',()=>{
  const frame={url:'http://127.0.0.1:4848/'}
  for(const event of [{sender:{},senderFrame:mainFrame},{sender:wc,senderFrame:frame}]) assert.throws(()=>memoryOf({app,wc,event,trusted}),/Untrusted/)
  assert.throws(()=>memoryOf({app,wc,event:{sender:wc,senderFrame:mainFrame},trusted:()=>false}),/Untrusted/)
})
