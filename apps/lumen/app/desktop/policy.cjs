function parse(url) {
  try { return new URL(url) } catch { return null }
}
/** Pages and requests: only the app's own loopback service. */
function allowed(url,origin) {
  const u = parse(url)
  return !!u && u.protocol==='http:' && u.origin===origin && !u.username && !u.password
}
/** Exports are files the page itself made. */
function exported(url,origin) {
  return typeof url==='string' && url.startsWith('blob:'+origin+'/')
}
/** Links that open in the person's own browser. */
function external(url) {
  const u = parse(url)
  return !!u && u.protocol==='https:' && !u.username && !u.password
}
/**
 * macOS opens an installed Lumen without switches. Electron and Chromium know many, such as
 * --remote-debugging-port, that would let another program act as Lumen, so none are accepted.
 */
const switched = args => args.slice(1).some(arg=>arg.startsWith('-'))
module.exports = {allowed,exported,external,switched}
