// The whole way with the real programs of macOS, a stand-in for Tuturuuu and invented data. It opens the stand-in, which has no window.
const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const fs=require('node:fs')
const {createServer}=require('node:http')
const {execFileSync,spawnSync,execFile}=require('node:child_process')
const {generateKeyPairSync}=require('node:crypto')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const Module=require('node:module')

const load=Module._load
Module._load=function(name,...rest) {return name==='electron'?{app:{getVersion:()=>'0.7.1',getLocale:()=>'en'},net:{},dialog:{}}:load.call(this,name,...rest)}
const {offerUpgrade}=require('./upgrade.cjs')
Module._load=load
const wait=ms=>new Promise(done=>setTimeout(done,ms))
const ID='com.example.lumen-upgrade-stand-in'

test('the whole way with a stand-in, and refusals by macOS itself',{skip:process.platform!=='darwin' && 'only on a Mac',timeout:600000},async t=>{
  const {makeOffer}=await import('../test/upgrade/offer.mjs')
  const base=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'upgrade-way-')))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const made=join(base,'made'),bundle=join(made,'Tuturuuu.app'),contents=join(bundle,'Contents')
  fs.mkdirSync(join(contents,'MacOS'),{recursive:true})
  fs.mkdirSync(join(contents,'Resources/real'),{recursive:true})
  fs.writeFileSync(join(contents,'Resources/real/words.txt'),'words')
  fs.symlinkSync('real',join(contents,'Resources/current'))
  fs.writeFileSync(join(contents,'Info.plist'),`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${ID}</string><key>CFBundleExecutable</key><string>stand-in</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.2.3</string><key>LSBackgroundOnly</key><true/></dict></plist>`)
  execFileSync('bun',['build','--compile',join(__dirname,'../test/upgrade/stand-in.ts'),'--outfile',join(contents,'MacOS/stand-in')],{cwd:base,stdio:'pipe'})
  execFileSync('/usr/bin/codesign',['--force','--sign','-',bundle],{stdio:'pipe'})
  const [,hash]=/^CDHash=([0-9a-f]{40})$/m.exec(spawnSync('/usr/bin/codesign',['-dvvv',bundle],{encoding:'utf8'}).stderr)
  /** The app as the zip that is offered, after a change to it. Like the real one it holds no attributes, which `ditto` would add as files of their own. */
  let zips=0
  const pack=(change=()=>{},attributes=false)=>{
    const at=join(base,'pack'+zips++)
    execFileSync('/usr/bin/ditto',[made,at])
    change(at)
    execFileSync('/usr/bin/ditto',['-c','-k',...(attributes?[]:['--norsrc']),...(fs.readdirSync(at).length===1?['--keepParent',join(at,'Tuturuuu.app')]:[at]),at+'.zip'])
    return fs.readFileSync(at+'.zip')
  }
  const {privateKey}=generateKeyPairSync('ed25519'),pem=privateKey.export({type:'pkcs8',format:'pem'})
  const until=new Date(Date.now()+864e6).toISOString().slice(0,10)
  const files=new Map(),server=createServer((request,response)=>{
    const file=files.get(request.url)
    // `pack` holds this process up for seconds, and a connection that waited meanwhile may close just when it is used again.
    response.writeHead(file?200:404,{connection:'close'}).end(file)
  })
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.close();server.closeAllConnections()})
  const TO={address:'https://tuturuuu.com/try/{version}/Tuturuuu.zip',name:'Tuturuuu.app',app:ID,signer:`cdhash H"${hash}"`}
  let runs=0
  function lumen(zip,to=TO) {
    const root=join(base,'lumen'+runs++),data=join(root,'data'),applications=join(root,'Applications'),pid=join(data,'lumen.pid')
    fs.mkdirSync(join(data,'files'),{recursive:true,mode:0o700})
    fs.mkdirSync(applications)
    fs.writeFileSync(join(data,'lumen.db'),'invented data')
    fs.writeFileSync(join(data,'files/one'),'invented file')
    const {offer,key}=makeOffer(zip,{version:'1.2.3',macos:'12.0',formats:[23,23],number:1,until},pem)
    files.set('/lumen/download/upgrade.json',JSON.stringify(offer)).set('/try/1.2.3/Tuturuuu.zip',zip)
    const handlers={},opened=[],early=[],asked=[]
    const open=()=>{
      const win=Object.assign(new EventEmitter(),{isDestroyed:()=>false,webContents:{executeJavaScript:async()=>''}})
      return offerUpgrade({win,root,engine:async()=>({format:23}),bind:(name,fn)=>{handlers[name]=fn},tell() {},finish:async()=>{
        // Lumen takes a moment to end. Until then nothing may be copied.
        await wait(1500)
        early.push(fs.existsSync(join(root,'stand-in-data')))
        fs.rmSync(pid)
      }},{to,key,macos:()=>execFileSync('/usr/bin/sw_vers',['-productVersion'],{encoding:'utf8'}).trim(),system:'mac-arm64',places:[applications],
        fetch:(url,init)=>fetch(url.replace('https://tuturuuu.com',`http://127.0.0.1:${server.address().port}`),init),
        run:(file,args,signal)=>new Promise((done,failed)=>{
          if(file==='/usr/bin/open') opened.push(args)
          // Apple has not checked an invented app. Everything else is asked for real.
          if(file==='/usr/sbin/spctl') return done('')
          execFile(file,args,{signal,encoding:'utf8',maxBuffer:16*1024*1024},(error,out)=>{
            asked.push([file.split('/').pop(),error?.code ?? 0])
            if(error) failed(error)
            else done(out)
          })
        })})
    }
    fs.writeFileSync(pid,JSON.stringify({pid:process.pid,port:50100,open:false,startedAt:new Date().toISOString()}))
    return {root,data,open,opened,early,asked,call:name=>handlers[name]()}
  }

  await t.test('one click, and the data is copied while the original stays as it was',async()=>{
    const it=lumen(pack()),app=it.open()
    await app.look()
    assert.equal(it.call('upgrade').phase,'offered')
    it.call('upgrade-start')
    await app.going()
    assert.equal(it.opened.length,1,JSON.stringify(it.call('upgrade')))
    assert.deepEqual(it.early,[false],'nothing was copied while Lumen was still there')
    const next=it.open()
    for(let tries=0;tries<300 && it.call('upgrade')?.phase!=='copied';tries++) await wait(100)
    assert.equal(it.call('upgrade').phase,'copied')
    for(const place of [it.data,join(it.root,'stand-in-data')]) {
      assert.deepEqual(fs.readdirSync(place).sort(),['files','lumen.db'])
      assert.equal(fs.readFileSync(join(place,'lumen.db'),'utf8'),'invented data')
      assert.equal(fs.readFileSync(join(place,'files/one'),'utf8'),'invented file')
    }
    assert.equal(await it.call('upgrade-open'),true)
    assert.equal(next.going(),undefined)
  })

  // `ditto` packs the attributes of a file as another file, `._name`. Some versions of `tar` make attributes of all of them again. The one of
  // macOS 26.5 leaves that of a link lying in the app. No Mac may open such an app, so the seal has to tell. The signer is another one here,
  // so that nothing is opened on a Mac whose `tar` leaves none.
  await t.test('a zip with the attributes of files is refused at the seal where they stay as files',async()=>{
    execFileSync('/usr/bin/xattr',['-s','-w','com.example.try','1',join(contents,'Resources/current')])
    let zip
    try {zip=pack(undefined,true)} finally {execFileSync('/usr/bin/xattr',['-s','-d','com.example.try',join(contents,'Resources/current')])}
    const look=join(base,'attributes'),link='Tuturuuu.app/Contents/Resources/._current'
    fs.mkdirSync(look)
    fs.writeFileSync(look+'.zip',zip)
    assert.ok(execFileSync('/usr/bin/unzip',['-Z1',look+'.zip'],{encoding:'utf8'}).split('\n').includes(link))
    execFileSync('/usr/bin/tar',['-x','-p','-f',look+'.zip','-C',look])
    const stays=fs.readdirSync(look,{recursive:true}).some(name=>name.split('/').at(-1).startsWith('._'))
    t.diagnostic(`tar leaves attributes as files here: ${stays}`)
    const it=lumen(zip,{...TO,signer:`cdhash H"${'0'.repeat(40)}"`}),app=it.open()
    await app.look()
    assert.equal(it.call('upgrade').phase,'offered')
    it.call('upgrade-start')
    await app.going()
    assert.equal(it.call('upgrade').phase,'failed')
    assert.deepEqual(it.asked,[['tar',0],['codesign',stays?1:3]])
    assert.deepEqual([it.opened,fs.existsSync(join(it.root,'upgrade')),fs.readdirSync(join(it.root,'Applications'))],[[],false,[]])
    assert.equal(fs.readFileSync(join(it.data,'lumen.db'),'utf8'),'invented data')
  })

  const contentsOf=(at,...path)=>join(at,'Tuturuuu.app/Contents',...path)
  // Each has to be refused for its own reason. `codesign` ends with 3 when the app is whole but not the one that was asked for, and with 1 when it was changed.
  const OTHER=[['tar',0],['codesign',3]],CHANGED=[['tar',0],['codesign',1]],NOT_ASKED=[['tar',0]]
  for(const [what,why,change,to] of [
    ['another signer',OTHER,undefined,{...TO,signer:`cdhash H"${'0'.repeat(40)}"`}],
    ['a signer of Apple',OTHER,undefined,{...TO,signer:'anchor apple generic'}],
    ['another app id',OTHER,undefined,{...TO,app:'com.example.other'}],
    ['a changed file',CHANGED,at=>fs.writeFileSync(contentsOf(at,'Resources/real/words.txt'),'other')],
    ['a file too many',CHANGED,at=>fs.writeFileSync(contentsOf(at,'Resources/more.txt'),'more')],
    ['a link that leads out',NOT_ASKED,at=>fs.symlinkSync('../../../../data',contentsOf(at,'Resources/data'))],
    ['a link to another place',NOT_ASKED,at=>fs.symlinkSync('/etc/hosts',contentsOf(at,'Resources/hosts'))],
    ['something beside the app',NOT_ASKED,at=>fs.writeFileSync(join(at,'run.sh'),'')],
  ]) await t.test('refused: '+what,async()=>{
    const it=lumen(pack(change),to),app=it.open()
    await app.look()
    assert.equal(it.call('upgrade').phase,'offered')
    it.call('upgrade-start')
    await app.going()
    assert.equal(it.call('upgrade').phase,'failed')
    assert.deepEqual(it.asked,why)
    assert.deepEqual([it.opened,fs.existsSync(join(it.root,'upgrade')),fs.readdirSync(join(it.root,'Applications'))],[[],false,[]])
    assert.equal(fs.readFileSync(join(it.data,'lumen.db'),'utf8'),'invented data')
  })
})
