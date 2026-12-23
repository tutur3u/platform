const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const {setTimeout: delay} = require('node:timers/promises')

// Two minutes in polls of 150 ms, so time the Mac spends asleep does not use up the wait.
const START_POLLS = 800

async function connect(home, pid, signal) {
  let instance
  // A busy or closely scanned Mac can hold the engine's first files for a long time. If the engine ends, the signal ends this wait.
  for (let i=0; i<START_POLLS; i++) {
    signal.throwIfAborted()
    try {
      const info = JSON.parse(fs.readFileSync(path.join(home,'lumen.pid'),'utf8'))
      if (info.pid === pid && info.open === false) { instance = info; break }
    } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e }
    await delay(150, undefined, {signal})
  }
  assert(instance && Number.isInteger(instance.port) && instance.port !== 4747 && instance.port > 0 && instance.port <= 65535)
  const origin = 'http://127.0.0.1:' + instance.port
  const token = fs.readFileSync(path.join(home,'session-token'),'utf8').trim()
  assert(/^[\w-]+$/.test(token))
  const requestOptions = () => ({redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(30000)])})
  assert.equal((await fetch(origin+'/api/meta',requestOptions())).status,401)
  async function api(route, body, method = body ? 'POST':'GET') {
    const res = await fetch(origin+'/api'+route, {...requestOptions(),method,
      headers:{'x-lumen-token':token,'content-type':'application/json'},
      body:JSON.stringify(body)})
    if (!res.ok) throw Error('Workshop API '+res.status)
    return res.json()
  }
  const meta = await api('/meta')
  assert.equal(fs.realpathSync(meta.dataDir),fs.realpathSync(home))
  assert(meta.version)
  return {api,origin,url:origin+'/#token='+token}
}

async function seed(api, initialized=false) {
  const bytes = fs.readFileSync(path.join(__dirname,'lumen-nightly-workshop.json'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'8839d1aca21203ebfc9df80ad922e810b0d1e920a3161daff4ce53f39000c386')
  const {name,fields,records,relationships} = JSON.parse(bytes)
  const cols = (await api('/collections')).filter(c=>c.name===name)
  assert(cols.length<=1)
  if (initialized) assert.equal(cols.length,1)
  const col = cols[0] || await api('/collections',{name,fields})
  const route = '/collections/'+encodeURIComponent(col.id)+'/records'
  const edges = '/relationships/edges?collection='+encodeURIComponent(col.id)
  const rows = async () => (await api(route+'?limit=500')).records
  const existing = await rows()
  if (initialized) assert.equal(existing.length,8)
  const refs = new Map(existing.map(r=>[r.data.ref,r.id]))
  assert.equal(refs.size,existing.length)
  assert(existing.every(r=>records.some(d=>d.ref===r.data.ref)))
  for (const data of records) {
    if (!initialized && !refs.has(data.ref)) refs.set(data.ref,(await api(route,{data})).id)
  }
  const expected = relationships.map(r=>({source:refs.get(r.source),target:refs.get(r.target),label:r.label}))
  const key = r=>JSON.stringify([r.source,r.target,r.label])
  const found = (await api(edges)).edges.map(key)
  if (initialized) assert.equal(found.length,9)
  assert(found.every(k=>expected.some(e=>key(e)===k)) && new Set(found).size===found.length)
  for (const e of expected) {
    if (!initialized && !found.includes(key(e))) await api('/relationships',{sourceId:e.source,targetId:e.target,label:e.label,origin:'user'})
  }
  assert.equal((await rows()).length,8)
  assert.deepEqual((await api(edges)).edges.map(key).sort(),expected.map(key).sort())
  if (!initialized && (await api('/guide/setup')).firstRun) await api('/guide/setup',{})
  return {route,refs,created:8-existing.length,linked:9-found.length}
}
module.exports = {connect,seed}
