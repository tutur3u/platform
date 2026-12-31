/**
 * Whether a merge comes from the Tuturuuu phone app. Every version of the app
 * sends a bearer token, no cookie and the user agent of its Dart runtime. Newer
 * versions can add their own credential header. The command line and other
 * callers send a bearer token too, so a token alone does not mean the phone.
 */
export function isPhoneAppMerge(request: Request) {
  const { headers } = request;
  return (
    /^bearer /i.test(headers.get('authorization') ?? '') &&
    !headers.get('cookie') &&
    (/^dart\//i.test(headers.get('user-agent') ?? '') ||
      headers.has('x-tuturuuu-mobile-client'))
  );
}

/**
 * The answer to such a merge. The phone keeps only the error code, and shows
 * its own text for codes that start like this one.
 */
export function phoneMergeRefusal() {
  const message =
    'Nothing was changed. Please merge contacts on the website, tuturuuu.com. / Chưa có gì thay đổi. Vui lòng hợp nhất liên hệ trên trang web tuturuuu.com.';
  return {
    success: false,
    message,
    error: message,
    code: 'CONTACT_MERGE_BLOCKED:use_website',
    blockedBy: ['use_website'],
  };
}
