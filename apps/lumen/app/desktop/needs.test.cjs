const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {keepNeeds}=require('./needs.cjs')

/** An update as a release packs it, with the lowest macOS it names. */
function update(root,least) {
  const contents=join(root,'made/Lumen.app/Contents'),zip=join(root,'update/Lumen-macos-arm64.zip')
  fs.mkdirSync(contents,{recursive:true})
  fs.mkdirSync(join(root,'update'),{recursive:true})
  fs.writeFileSync(join(contents,'Info.plist'),`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleName</key><string>Lumen</string>${
    least===undefined?'':`<key>LSMinimumSystemVersion</key><string>${least}</string>`}</dict></plist>`)
  fs.rmSync(zip,{force:true})
  execFileSync('/usr/bin/ditto',['-c','-k','--keepParent',join(root,'made/Lumen.app'),zip])
  return zip
}
function setup(t) {
  const root=fs.mkdtempSync(join(tmpdir(),'desktop-needs-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return {root,file:join(root,'needs.json'),folder:join(root,'update')}
}

test('an update that needs a newer macOS is held back until this Mac has it, also after a restart',async t=>{
  const {root,file,folder}=setup(t),zip=update(root,'13.0')
  let macos='12.7.6'
  const needs=keepNeeds(file,()=>macos)
  assert.equal(needs.held('0.8.0'),false,'nothing is known before the first look')
  assert.equal(await needs.tooNew('0.8.0',zip,folder),'13.0')
  assert.deepEqual(fs.readdirSync(folder),['Lumen-macos-arm64.zip'],'nothing else is left there')
  assert.deepEqual(fs.readdirSync(root).filter(name=>name.startsWith('needs')),['needs.json'])
  for(const one of [needs,keepNeeds(file,()=>macos)]) {
    assert.equal(one.held('0.8.0'),true)
    assert.equal(one.held('0.8.1'),false,'a later version is looked at again')
  }
  macos='13.0'
  assert.equal(needs.held('0.8.0'),false,'macOS was updated')
  assert.equal(await needs.tooNew('0.8.0',zip,folder),undefined)
})

test('every other update is taken, and so is one that names no macOS',async t=>{
  const {root,file,folder}=setup(t),needs=keepNeeds(file,()=>'12.7.6')
  for(const least of ['12.0','12.7.6','11',undefined]) assert.equal(await needs.tooNew('0.8.0',update(root,least),folder),undefined,String(least))
  assert.deepEqual(fs.readdirSync(root).filter(name=>name.startsWith('needs')),[])
  for(const text of ['','null','{"version":"0.8.0"}','{"version":"0.8.0","needs":"x"}']) {
    fs.writeFileSync(file,text)
    assert.equal(keepNeeds(file,()=>'12.7.6').held('0.8.0'),false,text)
  }
})

test('an update that cannot be read is refused before macOS 13 and taken from then on',async t=>{
  const {root,file,folder}=setup(t),broken=join(folder,'broken.zip')
  const all=[['no zip',()=>{fs.writeFileSync(broken,'no zip');return broken}],['no file',()=>join(folder,'none.zip')],
    ['a zip without the app',()=>{fs.rmSync(broken,{force:true});execFileSync('/usr/bin/ditto',['-c','-k',join(root,'made/Lumen.app/Contents'),broken]);return broken}],
    ...['','new','13.0; 12','0'].map(least=>['it says '+least,()=>update(root,least)])]
  update(root,'13.0')
  for(const [what,make] of all) {
    const zip=make()
    for(const macos of ['12.0','12.7.6']) await assert.rejects(keepNeeds(file,()=>macos).tooNew('0.8.0',zip,folder),undefined,what)
    for(const macos of ['13.0','26.5.2']) assert.equal(await keepNeeds(file,()=>macos).tooNew('0.8.0',zip,folder),undefined,what)
    assert.equal(fs.existsSync(join(folder,'needs')),false,'nothing is left: '+what)
    assert.equal(fs.existsSync(file),false,'it is looked at again: '+what)
  }
})
