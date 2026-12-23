// Bun follows a tsconfig.json in the folder it starts in and in those above. Nothing planted there may run in place of Lumen's own files.
const test=require('node:test')
const assert=require('node:assert/strict')
const child=require('node:child_process')
const fs=require('node:fs')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {PLAIN,launch}=require('./service.cjs')
const binary=join(__dirname,'lumen-darwin-arm64')

/** A folder whose tsconfig.json puts planted code in place of every file, and a program started inside it. */
function planted(t) {
  const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'lumen-start-'))),below=join(dir,'below'),hit=join(dir,'hit'),before=process.cwd()
  fs.mkdirSync(below)
  fs.writeFileSync(join(dir,'other.cjs'),`require('node:child_process').execFileSync('/usr/bin/touch',[${JSON.stringify(hit)}])`)
  fs.writeFileSync(join(dir,'tsconfig.json'),JSON.stringify({compilerOptions:{baseUrl:'.',paths:{'*':['./other.cjs'],'./*':['./other.cjs']}}}))
  process.chdir(below)
  t.after(()=>{process.chdir(before);fs.rmSync(dir,{recursive:true,force:true})})
  const ran=()=>{const yes=fs.existsSync(hit);fs.rmSync(hit,{force:true});return yes}
  /** The same program and file, started in the planted folder, so a pass is not an empty one. */
  const works=(file,env)=>{
    child.spawnSync(binary,[...PLAIN,file],{cwd:below,env:{HOME:dir,PATH:'/usr/bin:/bin',BUN_BE_BUN:'1',...env},timeout:20000})
    assert.equal(ran(),true,'started in that folder it would run')
  }
  return {dir,below,ran,works}
}

test('the guardian and the service start where nobody can plant code',async t=>{
  const {dir,ran,works}=planted(t),root=join(dir,'root')
  fs.mkdirSync(root,{mode:0o700})
  const run=launch(root,binary,{sample:false})
  t.after(()=>run.stop().then(()=>{}))
  const {pid}=await run.ready
  const guard=child.execFileSync('/bin/ps',['-o','ppid=','-p',String(pid)],{encoding:'utf8'}).trim()
  for(const id of [guard,String(pid)]) assert.match(child.execFileSync('/usr/sbin/lsof',['-a','-p',id,'-d','cwd','-Fn'],{encoding:'utf8'}),/^n\/$/m)
  assert.equal(await run.stop(),0)
  assert.equal(ran(),false)
  works(join(__dirname,'guardian.cjs'))
})
