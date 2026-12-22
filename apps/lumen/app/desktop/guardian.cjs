// Detached from Electron. EOF on the private pipe also covers SIGKILL of Electron.
const {spawn} = require('node:child_process')
const fs = require('node:fs')
// Errors only: what the engine prints otherwise holds the link that opens this session.
const log = process.argv[5] ? fs.openSync(process.argv[5],'w',0o600) : 'ignore'
const service = spawn(process.argv[2], ['start','--port',process.argv[3] || '0','--no-open'], {
  detached:true, stdio:['ignore','ignore',log], env:{
    HOME:process.env.HOME, LUMEN_HOME:process.env.LUMEN_HOME,
    PATH:'/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR:process.env.TMPDIR, 
    // Only the installed app may reach the person's keychain; disposable profiles never do.
    ...(process.argv[4]!=='keychain' && {LUMEN_KEYCHAIN:'off'})
  }
})
let closing = false
function group(signal) {
  if (!service.pid) return
  try { process.kill(-service.pid,signal) }
  catch(e) { if (e.code!=='ESRCH') throw e }
}
function stop() {
  if (closing) return
  closing = true
  group('SIGTERM')
  setTimeout(()=>group('SIGKILL'),2500).unref()
}
process.stdin.on('end',stop).on('error',stop).resume()
process.on('SIGTERM',stop).on('SIGINT',stop)
process.stdout.on('error',stop)
service.once('spawn',()=>process.stdout.write(String(service.pid)+'\n'))
service.once('error',()=>process.exit(1))
service.once('exit',()=>{
  group('SIGKILL')
  process.exit(closing ? 0 : 1)
})
