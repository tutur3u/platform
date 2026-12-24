// Lumen's program for the Mac takes no settings from variables that are meant for the Bun inside it: see release/engine.ts.
const test=require('node:test')
const assert=require('node:assert/strict')
const {execFileSync,spawnSync}=require('node:child_process')
const fs=require('node:fs')
const net=require('node:net')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const engine=join(__dirname,'lumen-darwin-arm64')

// Short, because the path of a socket has little room.
const dir=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'lm-')),plain=join(dir,'plain'),hit=join(dir,'hit'),socket=join(dir,'s'),other=join(dir,'other.cjs')
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
fs.writeFileSync(other,`require('node:fs').writeFileSync(${JSON.stringify(hit)},'')`)
/** A program made with the same Bun, but unchanged. Each variable has to do something there, so a pass is not an empty one. */
test.before(()=>{
  fs.writeFileSync(join(dir,'plain.js'),"console.log('its own code');setTimeout(()=>{},1500)")
  execFileSync('bun',['build','--compile','--no-compile-autoload-dotenv','--no-compile-autoload-bunfig',join(dir,'plain.js'),'--outfile',plain],{cwd:dir,env:{HOME:dir,PATH:process.env.PATH,TMPDIR:dir},stdio:'pipe'})
})
function run(program,args,env) {
  fs.rmSync(hit,{force:true});fs.rmSync(socket,{force:true})
  const {status,stdout,stderr}=spawnSync(program,args,{cwd:'/',env:{HOME:dir,LUMEN_HOME:join(dir,'data'),PATH:'/usr/bin:/bin',TMPDIR:dir,...env},encoding:'utf8',timeout:8000})
  return {status,stdout,stderr,ran:fs.existsSync(hit),listens:fs.existsSync(socket)}
}
const version=()=>run(engine,['--version'],{})

test('without any of them it says its version',()=>{
  const {status,stdout,ran}=version()
  assert.deepEqual([status,ran],[0,false])
  assert.match(stdout,/\d+\.\d+\.\d+/)
})

test('it is Lumen and nothing else',()=>{
  assert.equal(run(plain,[other],{BUN_BE_BUN:'1'}).ran,true)
  for(const args of [[other],['run',other],['-e',fs.readFileSync(other,'utf8')],['--preload',other,'--version']]) assert.equal(run(engine,args,{BUN_BE_BUN:'1'}).ran,false,args.join(' '))
  assert.deepEqual(run(engine,['--version'],{BUN_BE_BUN:'1'}),version())
})

for(const [name,env,works] of [
  ['flags',{BUN_OPTIONS:`--preload ${other}`},got=>got.ran],
  ['a file for a debugger',{BUN_INSPECT_PRELOAD:other,BUN_OPTIONS:'--smol'},got=>got.ran],
  ['a debugger',{BUN_INSPECT:`ws+unix://${socket}?wait=1`},got=>got.listens],
  ['settings of the engine underneath',{BUN_JSC_thereIsNoSuchOption:'1'},got=>got.status!==0],
  ['a host for web pages',{BUN_INTERNAL_WEBVIEW_HOST:'x'},got=>got.status!==0],
]) test(`the same answer with a variable for ${name}`,()=>{
  assert.equal(works(run(plain,[],env)),true,'an unchanged program does')
  assert.deepEqual(run(engine,['--version'],env),version())
})

test('the same answer with other spellings',()=>{
  const turn=name=>[name.toLowerCase(),name[0]+name.slice(1).toLowerCase()]
  for(const [name,value] of [['BUN_BE_BUN','1'],['BUN_OPTIONS',`--preload ${other}`],['BUN_INSPECT',`ws+unix://${socket}?wait=1`],['BUN_JSC_thereIsNoSuchOption','1']]) {
    for(const way of turn(name)) assert.deepEqual(run(engine,['--version'],{[way]:value}),version(),way)
  }
})

test('the same answer with a variable for a connection',async t=>{
  let calls=0
  const server=net.createServer(call=>{calls++;call.destroy()})
  await new Promise(done=>server.listen(join(dir,'c'),done))
  t.after(()=>server.close())
  const start=async(program,args)=>{
    calls=0
    const child=require('node:child_process').spawn(program,args,{cwd:'/',env:{HOME:dir,LUMEN_HOME:join(dir,'data'),PATH:'/usr/bin:/bin',TMPDIR:dir,BUN_INSPECT_CONNECT_TO:`unix://${join(dir,'c')}`},stdio:'ignore'})
    await new Promise(done=>child.once('exit',done))
    await new Promise(done=>setTimeout(done,200))
    return calls
  }
  assert.ok(await start(plain,[])>0,'an unchanged program does')
  assert.equal(await start(engine,['--version']),0)
})
