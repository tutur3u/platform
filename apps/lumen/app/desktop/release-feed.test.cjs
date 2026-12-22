const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {request}=require('node:http')
const {createHash,generateKeyPairSync,sign}=require('node:crypto')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {fetchUpdate,serveUpdate}=require('./release-feed.cjs')

const pair=generateKeyPairSync('ed25519')
const key=pair.publicKey.export({type:'spki',format:'der'}).toString('base64')
const zip=Buffer.alloc(300000,'lumen')
const sums=createHash('sha256').update(zip).digest('hex')+'  Lumen-macos-arm64.zip\n'
const signed=(version,text)=>sign(null,Buffer.from(`lumen ${version}\n${text}`),pair.privateKey).toString('base64')
const release=(changes={})=>{
  const files={SHA256SUMS:sums,'SHA256SUMS.sig':signed('0.6.0',sums),'Lumen-macos-arm64.zip':zip,...changes}
  return async url=>{
    const [,version,name]=/\/lumen-v([\d.]+)\/([^/]+)$/.exec(url)
    assert.equal(version,'0.6.0')
    return files[name]===undefined?new Response(null,{status:404}):new Response(files[name])
  }
}

test('only a version whose checksums carry the release signature is kept',async t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'release-feed-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const folder=join(root,'update')
  const run=(changes,pinned=key)=>fetchUpdate(release(changes),'0.6.0',folder,pinned)
  const other=createHash('sha256').update('other').digest('hex')+'  Lumen-macos-arm64.zip\n'
  for(const [changes,reason] of [
    [{'SHA256SUMS.sig':undefined},/Release 404/],
    [{'SHA256SUMS.sig':'bm90IGEgc2lnbmF0dXJl'},/not signed/],
    [{'SHA256SUMS.sig':signed('0.5.0',sums)},/not signed/],
    [{SHA256SUMS:other},/not signed/],
    [{SHA256SUMS:sums+sums,'SHA256SUMS.sig':signed('0.6.0',sums+sums)},/Invalid checksums/],
    [{'Lumen-macos-arm64.zip':'other'},/differs/],
    [{'Lumen-macos-arm64.zip':undefined},/Release 404/],
  ]) {
    await assert.rejects(run(changes),reason)
    assert.equal(fs.existsSync(join(folder,'Lumen-macos-arm64.zip')),false)
  }
  await assert.rejects(fetchUpdate(release(),'0.6.0',folder),/not signed/,'the pinned key is not the test key')
  const file=await run({})
  assert.deepEqual(fs.readFileSync(file),zip)
})

test('the checked file is served to this Mac only, at an address that cannot be guessed',async t=>{
  const root=fs.mkdtempSync(join(tmpdir(),'release-feed-'))
  const file=join(root,'update.zip')
  fs.writeFileSync(file,zip)
  const serving=await serveUpdate(file,'0.6.0')
  t.after(()=>{serving.close();fs.rmSync(root,{recursive:true,force:true})})
  assert.match(serving.url,/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{48}\/feed\.json$/)
  const feed=await (await fetch(serving.url)).json()
  assert.equal(feed.currentRelease,'0.6.0')
  assert.deepEqual(Buffer.from(await (await fetch(feed.releases[0].updateTo.url)).arrayBuffer()),zip)
  const {origin,port,pathname}=new URL(serving.url)
  assert.equal((await fetch(origin+'/feed.json')).status,404)
  const status=await new Promise((resolve,reject)=>request({port,host:'127.0.0.1',path:pathname,headers:{host:'example.com'}},
    response=>{response.resume();resolve(response.statusCode)}).on('error',reject).end())
  assert.equal(status,404)
})
