const fs=require('node:fs')
const {createServer}=require('node:http')
const {createHash,createPublicKey,randomBytes,verify}=require('node:crypto')
const {pipeline}=require('node:stream/promises')
const {join}=require('node:path')
const pinned=require('./release-key.json').ed25519

const OURS='https://tuturuuu.com/lumen/download/'
const RELEASES='https://github.com/tutur3u/platform/releases/download/'
const UPDATE='Lumen-macos-arm64.zip'
const LIMIT=1024*1024*1024
// Long enough for a slow line. What ends a bad download much sooner is the pace of its source.
const LONGEST=2*60*60*1000

/**
 * Where updates come from, in this order. An attempt takes all its files from the same one. Ours answers without a
 * redirect and gets no cookies, and has to be quick, as GitHub has the same files. At GitHub the app may only not stand still.
 * Versions before 0.7.3 ask `latest.json` and `releases.json`, which name 0.7.3 for good, so that everybody passes through it.
 */
const SOURCES=[
  {newest:OURS+'latest-2.json',read:feed=>feed?.version,files:version=>`${OURS}${version}/`,
    init:{redirect:'error',credentials:'omit'},small:10000,pace:20000,least:1024*1024,most:{newest:1024,sums:65536}},
  {newest:RELEASES+'lumen-latest/releases-2.json',read:feed=>feed?.currentRelease,files:version=>`${RELEASES}lumen-v${version}/`,
    init:{},notice:feed=>feed?.notice,small:30000,pace:60000,least:1,most:{newest:65536,sums:65536}}
]

/** Whether a source names a version above the installed one. macOS itself would also install an older one. */
function newer(version,installed) {
  const parts=value=>typeof value==='string' && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(value)?value.split('.').map(Number):null
  const [next,now]=[parts(version),parts(installed)]
  if(!next || !now) throw Error('Invalid update feed')
  const at=next.findIndex((part,index)=>part!==now[index])
  return at>=0 && next[at]>now[at]
}

/** Waits for this work until the signal ends it, also when the work itself does not notice. */
function until(signal,work) {
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(signal.reason)
    if(signal.aborted) stop()
    signal.addEventListener('abort',stop,{once:true})
    work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop))
  })
}

/**
 * Asks for one file and hands on its bytes. The answer and every single read end with the time that is left, also when
 * the connection does not notice, so a server that goes silent can never hold Lumen up. With `pace`, `least` bytes have
 * to come in each stretch of time, counted from the question on.
 */
async function* bytes(fetch,source,url,most,time,pace) {
  const control=new AbortController(),{signal}=control
  const stop=()=>control.abort(Error('This release source is too slow'))
  let size=0,before=0
  const end=setTimeout(stop,time)
  const watch=pace && setInterval(()=>{
    if(size-before<source.least) stop()
    before=size
  },pace)
  let reader
  try {
    const response=await until(signal,fetch(url,{...source.init,cache:'no-store',signal}))
    if(!response.ok || !response.body) throw Error('Release '+response.status)
    reader=response.body.getReader()
    for(;;) {
      const {done,value}=await until(signal,reader.read())
      if(done) return
      size+=value.length
      if(size>most) throw Error('A release file is too large')
      yield value
    }
  } finally {
    clearTimeout(end)
    clearInterval(watch)
    void reader?.cancel().catch(()=>{})
  }
}

/** A small file as text. */
async function small(fetch,source,url,most) {
  const chunks=[]
  for await(const chunk of bytes(fetch,source,url,most,source.small)) chunks.push(chunk)
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/** Downloads one version, and returns its file once the release key vouches for every byte. */
async function fetchUpdate(fetch,version,folder,key,source) {
  const at=source.files(version)
  const sums=await small(fetch,source,at+'SHA256SUMS',source.most.sums)
  const signature=await small(fetch,source,at+'SHA256SUMS.sig',source.most.sums)
  if(!verify(null,Buffer.from(`lumen ${version}\n${sums}`),createPublicKey({key:Buffer.from(key,'base64'),type:'spki',format:'der'}),
    Buffer.from(signature,'base64'))) throw Error('The release is not signed')
  const rows=sums.split('\n').filter(row=>row.slice(66)===UPDATE)
  if(rows.length!==1 || !/^[0-9a-f]{64} {2}/.test(rows[0])) throw Error('Invalid checksums')
  fs.rmSync(folder,{recursive:true,force:true})
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  const file=join(folder,UPDATE),hash=createHash('sha256')
  try {
    // Opened here and now: a stream that opens it later could bring the file back after a failure has removed it.
    const fd=fs.openSync(file,'wx',0o600)
    await pipeline(async function*() {
      for await(const chunk of bytes(fetch,source,at+UPDATE,LIMIT,LONGEST,source.pace)) {
        hash.update(chunk)
        yield chunk
      }
    },fs.createWriteStream(file,{fd}))
    if(hash.digest('hex')!==rows[0].slice(0,64)) throw Error('The update differs from its checksum')
  } catch(error) {
    fs.rmSync(folder,{recursive:true,force:true})
    throw error
  }
  return file
}

/**
 * Looks for a version above the installed one and downloads it: from us, and whole from GitHub if ours names nothing
 * newer or anything fails there, so ours can be behind without holding anybody back. Returns nothing when there is none.
 * `notice` gets what GitHub's file holds beside the version. Nothing about it can stop an update.
 * `held` says that a newer version is not for this Mac. It then counts as nothing newer.
 */
async function findUpdate(fetch,installed,folder,{begun=()=>{},notice=()=>{},held=()=>false}={},key=pinned,sources=SOURCES) {
  let nothing=false
  for(const [index,source] of sources.entries()) {
    let named=false
    try {
      const feed=JSON.parse(await small(fetch,source,source.newest,source.most.newest))
      try {if(source.notice?.(feed)) notice(source.notice(feed))} catch {}
      const version=source.read(feed)
      if(!newer(version,installed) || held(version)) {
        nothing=true
        continue
      }
      named=true
      begun()
      return {version,file:await fetchUpdate(fetch,version,folder,key,source)}
    } catch(error) {
      // When one said that nothing is newer and the other can't be asked, the next look asks both again.
      if(index===sources.length-1 && (named || !nothing)) throw error
    }
  }
}

/** Hands a checked file to the system updater, which only reads from an address. */
async function serveUpdate(file,version) {
  const path='/'+randomBytes(24).toString('hex')
  const server=createServer((request,response)=>{
    const origin='http://127.0.0.1:'+server.address().port
    if(request.method!=='GET' || request.headers.host!==origin.slice(7)) return response.writeHead(404).end()
    if(request.url===path+'/feed.json') {
      const url=origin+path+'/'+UPDATE
      response.writeHead(200,{'content-type':'application/json'})
      return response.end(JSON.stringify({currentRelease:version,releases:[{version,updateTo:{version,name:version,notes:'',pub_date:new Date().toISOString(),url}}]}))
    }
    if(request.url!==path+'/'+UPDATE) return response.writeHead(404).end()
    response.writeHead(200,{'content-type':'application/zip','content-length':fs.statSync(file).size})
    pipeline(fs.createReadStream(file),response).catch(()=>response.destroy())
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  return {url:`http://127.0.0.1:${server.address().port}${path}/feed.json`,close:()=>{server.close();server.closeAllConnections()}}
}
module.exports={bytes,findUpdate,LONGEST,newer,serveUpdate,small,SOURCES}
