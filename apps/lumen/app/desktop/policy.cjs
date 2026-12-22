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
module.exports = {allowed,exported,external}
