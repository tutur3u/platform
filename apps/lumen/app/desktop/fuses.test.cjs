const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {join} = require('node:path')
const {execFileSync} = require('node:child_process')
const {tmpdir} = require('node:os')
const marker='dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
const file=join(fs.mkdtempSync(join(tmpdir(),'fuses-')),'framework')
const wire=(switches,version=1)=>marker+String.fromCharCode(version,switches.length)+switches

test('only the three developer switches are turned off',async()=>{
  const {turnOffDeveloperSwitches}=await import('../release/fuses.mjs')
  fs.writeFileSync(file,'before'+wire('101100011')+'after')
  turnOffDeveloperSwitches(file)
  assert.equal(fs.readFileSync(file,'utf8'),'before'+wire('000000011')+'after')
  turnOffDeveloperSwitches(file)
  assert.equal(fs.readFileSync(file,'utf8'),'before'+wire('000000011')+'after')
})
test('an Electron with other switches stops the build and stays as it was',async()=>{
  const {turnOffDeveloperSwitches}=await import('../release/fuses.mjs')
  for(const text of ['nothing here',wire('101100011')+wire('101100011'),wire('101100011',2),wire('101'),wire('r01100011'),wire('10r100011')]) {
    fs.writeFileSync(file,text)
    assert.throws(()=>turnOffDeveloperSwitches(file),/Unexpected Electron switches/)
    assert.equal(fs.readFileSync(file,'utf8'),text)
  }
})
test('an app that is put together has them off',t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'fuses-app-')),from=join(dir,'Electron.app/Contents'),to=join(dir,'Lumen.app')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const framework='Frameworks/Electron Framework.framework/Versions/A',binary=join(__dirname,'lumen-darwin-arm64')
  for(const name of ['MacOS','Resources',framework]) fs.mkdirSync(join(from,name),{recursive:true})
  fs.copyFileSync(binary,join(from,'MacOS/Electron'),fs.constants.COPYFILE_FICLONE)
  fs.writeFileSync(join(from,framework,'Electron Framework'),wire('101100011'))
  for(const name of ['LICENSE','LICENSES.chromium.html']) fs.writeFileSync(join(dir,name),name)
  const {devDependencies}=require('./package.json')
  const plist=least=>fs.writeFileSync(join(from,'Info.plist'),`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${devDependencies.electron}</string>${least}</dict></plist>`)
  const make=()=>execFileSync(process.execPath,[join(__dirname,'../release/package-mac.mjs'),join(dir,'Electron.app'),binary,to],{stdio:'pipe'})
  const key='<key>LSMinimumSystemVersion</key>'
  for(const least of ['',key+'<string></string>',key+'<string>new</string>',key+'<integer>12</integer>']) {
    plist(least)
    assert.throws(make,/which macOS it needs/,least)
    assert.equal(fs.existsSync(to),false)
  }
  plist(key+'<string>12.0</string>')
  make()
  assert.equal(fs.readFileSync(join(to,'Contents',framework,'Electron Framework'),'utf8'),wire('000000011'))
})
