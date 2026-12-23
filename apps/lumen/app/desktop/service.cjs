const fs = require('node:fs')
const {join} = require('node:path')
const {createServer} = require('node:net')
const {spawn} = require('node:child_process')
const {connect,seed} = require('./workshop.cjs')

function privateDir(dir) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const st = fs.lstatSync(dir)
  if (!st.isDirectory() || st.uid!==process.getuid() || (st.mode&0o077)) throw Error('Unsafe profile')
  return dir
}
function listen(port) {
  return new Promise(resolve=>{
    const probe = createServer()
    probe.once('error',()=>resolve(0))
    probe.listen(port,'127.0.0.1',()=>{
      const found = probe.address().port
      probe.close(()=>resolve(found))
    })
  })
}
/** Browser storage belongs to one origin, so looks and layouts need the same port at every start. */
async function stablePort(root) {
  const file = join(root,'port')
  let saved = 0
  try { saved = Number(fs.readFileSync(file,'utf8').trim()) } catch {}
  if (Number.isInteger(saved) && saved>=49152 && saved<=65535 && await listen(saved)) return saved
  let port = 0
  for (let i=0; i<50 && !port; i++) {
    port = await listen(49152+Math.floor(Math.random()*16384))
  }
  if (!port) return 0
  fs.writeFileSync(file,String(port),{mode:0o600})
  return port
}
// Without these Bun also reads a bunfig.toml and an .env from the folder it starts in. A bunfig can name code to run.
const PLAIN = ['--config=/dev/null','--no-env-file']
function launch(root, binary, {sample=true,port=0,userHome}={}) {
  const home = privateDir(join(root,'data'))
  const fresh = sample && !fs.existsSync(join(home,'lumen.db')) && !fs.existsSync(join(root,'workshop-v1'))
  const abort = new AbortController()
  const log = join(root,'engine.log')
  // The last start is kept too, because opening Lumen again is what people do first.
  if (fs.existsSync(log)) fs.renameSync(log,join(root,'engine.previous.log'))
  // The Lumen executable runs this file itself, so Electron never has to run as plain Node.
  // It starts in `/`: a tsconfig.json or jsconfig.json in the folder it starts in, or in one above it, can put other code in place of the guardian.
  const guard = spawn(binary,[...PLAIN,join(__dirname,'guardian.cjs'),binary,String(port),userHome?'keychain':'off',log],{
    detached:true,cwd:'/',stdio:['pipe','pipe','ignore'],
    env:{HOME:userHome || root,LUMEN_HOME:home,TMPDIR:privateDir(join(root,'tmp')),BUN_BE_BUN:'1'}
  })
  guard.stdin.on('error',()=>{})
  const closed = new Promise(resolve=>{
    guard.once('error',()=>resolve(1))
    guard.once('exit',code=>resolve(code))
  })
  closed.then(()=>abort.abort())
  const ready = (async()=>{
    let line=''
    for await (const chunk of guard.stdout) {
      line+=chunk
      if (!line.includes('\n')) continue
      const pid = Number(line.trim())
      if (!Number.isSafeInteger(pid) || pid<2) throw Error('Invalid PID')
      const conn = await connect(home,pid,abort.signal)
      // Only an empty profile gets the synthetic workshop. Never repair user edits.
      const workshop = fresh ? await seed(conn.api) : {created:0,linked:0}
      if (fresh) fs.writeFileSync(join(root,'workshop-v1'),'initialized',{flag:'wx',mode:0o600})
      return {...conn,pid,workshop}
    }
    throw Error('No service')
  })()
  function stop() {
    abort.abort()
    guard.stdin.end()
    return closed
  }
  ready.catch(stop)
  return {ready,closed,stop}
}
module.exports = {PLAIN,launch,privateDir,stablePort}
