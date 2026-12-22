const fs=require('node:fs')
const {createServer}=require('node:http')
const {createHash,createPublicKey,randomBytes,verify}=require('node:crypto')
const {pipeline}=require('node:stream/promises')
const {join}=require('node:path')
const pinned=require('./release-key.json').ed25519

const RELEASES='https://github.com/tutur3u/platform/releases/download/'
const UPDATE='Lumen-macos-arm64.zip'
const LIMIT=1024*1024*1024

/** Downloads one version, and returns its file once the release key vouches for every byte. */
async function fetchUpdate(fetch,version,folder,key=pinned) {
  const get=async(name,timeout)=>{
    const response=await fetch(`${RELEASES}lumen-v${version}/${name}`,{cache:'no-store',signal:AbortSignal.timeout(timeout)})
    if(!response.ok || !response.body) throw Error('Release '+response.status)
    return response
  }
  const sums=await (await get('SHA256SUMS',30000)).text()
  const signature=await (await get('SHA256SUMS.sig',30000)).text()
  if(!verify(null,Buffer.from(`lumen ${version}\n${sums}`),createPublicKey({key:Buffer.from(key,'base64'),type:'spki',format:'der'}),
    Buffer.from(signature,'base64'))) throw Error('The release is not signed')
  const rows=sums.split('\n').filter(row=>row.slice(66)===UPDATE)
  if(rows.length!==1 || !/^[0-9a-f]{64} {2}/.test(rows[0])) throw Error('Invalid checksums')
  fs.rmSync(folder,{recursive:true,force:true})
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  const file=join(folder,UPDATE),hash=createHash('sha256')
  let size=0
  try {
    await pipeline((await get(UPDATE,1800000)).body,async function*(chunks) {
      for await(const chunk of chunks) {
        size+=chunk.length
        if(size>LIMIT) throw Error('The update is too large')
        hash.update(chunk)
        yield chunk
      }
    },fs.createWriteStream(file,{flags:'wx',mode:0o600}))
    if(hash.digest('hex')!==rows[0].slice(0,64)) throw Error('The update differs from its checksum')
  } catch(error) {
    fs.rmSync(folder,{recursive:true,force:true})
    throw error
  }
  return file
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
module.exports={fetchUpdate,serveUpdate}
