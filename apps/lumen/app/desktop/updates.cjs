const fs=require('node:fs')
const {join}=require('node:path')
const phases=['fetch','build','tests','ready','active','failed']
function project(value) {
  const keys=['label','state','revision','last_good','updated_at_utc']
  const rev=v=>typeof v==='string' && /^[0-9a-f]{7,40}$/.test(v)
  if(!value || Object.keys(value).sort().join()!==keys.sort().join() ||
    !phases.includes(value.state) || !rev(value.revision) ||
    !(value.last_good===null || rev(value.last_good)) ||
    typeof value.updated_at_utc!=='string' ||
    !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value.updated_at_utc) ||
    !Number.isFinite(Date.parse(value.updated_at_utc))) return null
  return {phase:value.state,revision:value.revision,lastGood:value.last_good,
    updatedAt:value.updated_at_utc,compatibility:'unknown'}
}
function readStatus(root,channel) {
  if(!process.getuid) return null
  try {
    const dir=join(root,'state')
    if (!fs.lstatSync(dir).isDirectory()) return null
    const file=join(dir,channel==='stable'?'stable.json':'status.json')
    const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=fs.constants
    const fd=fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK)
    try {
      const st=fs.fstatSync(fd)
      if(!st.isFile() || st.nlink!==1 || st.size>4096 || st.uid!==process.getuid()) return null
      return project(JSON.parse(fs.readFileSync(fd,'utf8')))
    } finally {fs.closeSync(fd)}
  } catch { return null }
}
module.exports={project,readStatus}
