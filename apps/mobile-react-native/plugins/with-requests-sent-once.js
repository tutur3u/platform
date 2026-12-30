// OkHttp sends a request again by itself when a reused connection breaks, and
// after some answers, even if the server has already acted on it. A created
// entry could then exist twice, and a repeated change could undo a newer one.
// A body that can be written only once stops that: such a request is repeated
// only while nothing of it was sent. Redirects that would send the body again
// (307 and 308) are not followed either. Requests without a body stay as they
// are. The clients keep no cache: several of them would share one folder, which
// OkHttp does not allow, and answers are not to be stored anyway.
const start = '    super.onCreate()\n';
const setup = `    OkHttpClientProvider.setOkHttpClientFactory(
      OkHttpClientFactory {
        OkHttpClientProvider.createClientBuilder(this, 0)
          .addInterceptor(SendBodyOnce())
          .build()
      }
    )
`;
const imports = [
  'com.facebook.react.modules.network.OkHttpClientFactory',
  'com.facebook.react.modules.network.OkHttpClientProvider',
  'okhttp3.Interceptor',
  'okhttp3.RequestBody',
  'okhttp3.Response',
  'okio.BufferedSink',
]
  .map((name) => `import ${name}\n`)
  .join('');
const classes = `
private class SendBodyOnce : Interceptor {
  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val body = request.body ?: return chain.proceed(request)
    return chain.proceed(
      request.newBuilder().method(request.method, OneShotBody(body)).build()
    )
  }
}

private class OneShotBody(private val body: RequestBody) : RequestBody() {
  override fun contentType() = body.contentType()

  override fun contentLength() = body.contentLength()

  override fun isDuplex() = body.isDuplex()

  override fun isOneShot() = true

  override fun writeTo(sink: BufferedSink) = body.writeTo(sink)
}
`;

function sendRequestsOnce(source) {
  const [header, ...others] = source.match(/^package .+\n/gm) ?? [];
  if (
    !header ||
    others.length > 0 ||
    source.split(start).length !== 2 ||
    source.includes('OkHttpClientProvider')
  ) {
    throw new Error('Review MainApplication before changing requests');
  }
  return (
    source
      .replace(header, `${header}\n${imports}`)
      // Before anything can ask for a client, which is kept once made.
      .replace(start, start + setup)
      .trimEnd() +
    '\n' +
    classes
  );
}

module.exports = (config) =>
  require('expo/config-plugins').withMainApplication(config, (mod) => {
    if (mod.modResults.language !== 'kt') {
      throw new Error('Review MainApplication before changing requests');
    }
    mod.modResults.contents = sendRequestsOnce(mod.modResults.contents);
    return mod;
  });
module.exports.sendRequestsOnce = sendRequestsOnce;
