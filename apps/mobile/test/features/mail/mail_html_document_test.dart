import 'package:flutter_test/flutter_test.dart';
import 'package:html/parser.dart';
import 'package:mobile/features/mail/view/mail_html_document.dart';
import 'package:mobile/features/mail/view/mail_html_sanitizer.dart';

void main() {
  test('inline dimensions reserve aspect ratio before loading', () {
    final document = parse(
      buildMailHtmlDocument(
        '<img src="cid:cat" width="640" height="480">',
        loadImages: false,
      ),
    );
    final image = document.querySelector('img')!;
    expect(image.attributes.containsKey('data-mail-known-size'), isTrue);
    expect(image.attributes['style'], contains('aspect-ratio:640.0 / 480.0'));
    expect(image.classes, contains('mail-fluid-image'));
    expect(
      document.querySelector('style')!.text,
      contains('img[src^="cid:"]:not([data-mail-known-size])'),
    );
  });

  test('fits a wide newsletter table and oversized spacing on mobile', () {
    final document = parse(
      buildMailHtmlDocument('''
<table width="640" style="width:640px;max-width:640px;margin:0 80px">
<tr><td style="padding:48px 72px">
<h1 style="font-size:48px">Meetings Hub, Clone ZoomInfo MCP</h1>
<img src="https://example.com/banner.png" width="640">
</td></tr></table>
''', loadImages: true),
    );
    final table = document.querySelector('table')!;
    expect(table.attributes['width'], isNull);
    expect(table.classes, contains('mail-fluid-table'));
    expect(table.attributes['style'], contains('width:100%!important'));
    expect(table.attributes['style'], contains('margin:0 16px'));
    expect(
      document.querySelector('td')!.attributes['style'],
      contains('padding:16px 16px'),
    );
    expect(
      document.querySelector('h1')!.attributes['style'],
      contains('clamp(20px,7vw,28px)'),
    );
    expect(
      document.querySelectorAll('style').last.text,
      contains('table-layout:auto'),
    );
    expect(document.querySelector('#mail-scroll'), isNotNull);
  });

  test('keeps compact newsletter spacing and button tables intact', () {
    final document = parse(
      buildMailHtmlDocument('''
<table width="320" style="width:320px"><tr><td style="padding:12px 16px">
<table width="160" style="width:160px"><tr><td>Open</td></tr></table>
</td></tr></table>
''', loadImages: false),
    );
    final tables = document.querySelectorAll('table');
    expect(
      tables.every((table) => !table.classes.contains('mail-fluid-table')),
      isTrue,
    );
    expect(tables.first.attributes['width'], '320');
    expect(tables.last.attributes['style'], 'width:160px');
  });

  test('fits wide newsletter content with horizontal fallback', () {
    final document = buildMailHtmlDocument(
      '<table width="900"><tr><td>Wide newsletter</td></tr></table>',
      loadImages: true,
    );
    final parsed = parse(document);
    expect(parsed.querySelector('#mail-scroll #mail-content table'), isNotNull);
    expect(
      document,
      contains('#mail-scroll{width:100%;max-width:100%;overflow-x:auto'),
    );
    expect(document, contains('#mail-content>table{margin-inline:auto}'));
    expect(document, contains('#mail-content>div{margin-inline:auto}'));
    expect(parsed.querySelector('table')?.attributes['width'], isNull);
    expect(
      parsed.querySelector('table')?.classes,
      contains('mail-fluid-table'),
    );
  });

  test('hints at columns past the edge with styles alone', () {
    for (final (appearance, page) in [
      (MailMessageAppearance.original, '#fff'),
      (MailMessageAppearance.dark, '#121212'),
    ]) {
      final document = buildMailHtmlDocument(
        '<table><tr><td>Wide</td></tr></table>',
        loadImages: false,
        appearance: appearance,
      );
      expect(
        document,
        contains('linear-gradient(to left,$page 50%,transparent) right'),
        reason: 'the cover matches the page it hides the shade with',
      );
      expect(document, contains("script-src 'none'"));
      expect(document, isNot(contains('<script')));
      expect(document, isNot(contains('url(')));
    }
  });

  test('keeps the width cap a sender set, on every screen', () {
    final document = buildMailHtmlDocument(
      '<table width="100%" style="max-width:37.5em"><td>Hi</td></table>',
      loadImages: true,
    );
    final table = parse(document).querySelector('table')!;
    expect(table.attributes['style'], 'max-width:37.5em');
    // No rule may cap a table that brings its own cap.
    for (final rule in RegExp(
      r'([^{}]*)\{[^{}]*max-width:100%!important',
    ).allMatches(document)) {
      expect(
        rule.group(1),
        anyOf(contains(':not([style*="max-width" i])'), contains('.mail-')),
      );
    }
  });

  test('keeps brand images and fixed-width copy within the phone viewport', () {
    final document = parse(
      buildMailHtmlDocument('''
<div style="min-width:820px;overflow:hidden">
<img src="https://example.com/app-logo.png" width="800" height="800">
<h1 style="white-space:nowrap">A very long release announcement</h1>
<table><tr><td style="width:820px">Body copy</td></tr></table>
</div>
''', loadImages: true),
    );
    expect(
      document.querySelector('div[style]')?.attributes['style'],
      contains('min-width:0!important'),
    );
    expect(
      document.querySelector('img')?.classes,
      contains('mail-compact-icon'),
    );
    expect(
      document.querySelector('td')?.attributes['style'],
      contains('width:100%!important'),
    );
    expect(
      document.querySelectorAll('style').last.text,
      contains('white-space:normal!important'),
    );
  });

  test('fits wide image and cell attributes without clipping the reader', () {
    final document = parse(
      buildMailHtmlDocument('''
<table width="800"><tr><td width="800">
<img src="https://example.com/release-art.png" width="800" height="800">
</td></tr></table>
''', loadImages: true),
    );
    final cell = document.querySelector('td')!;
    final image = document.querySelector('img')!;
    expect(cell.attributes['width'], isNull);
    expect(cell.classes, contains('mail-fluid-container'));
    expect(image.attributes['width'], isNull);
    expect(image.attributes['height'], isNull);
    expect(image.classes, contains('mail-fluid-image'));
    expect(
      document.querySelectorAll('style').last.text,
      contains('.mail-fluid-image{width:100%!important;height:auto!important'),
    );
  });

  test('preserves intentional whitespace and compact icon dimensions', () {
    final document = parse(
      buildMailHtmlDocument('''
<div style="white-space:pre-wrap">First line
  Indented second line</div>
<div style="white-space:nowrap">Long unbroken heading</div>
<img src="https://example.com/icon.png" width="16" height="16">
''', loadImages: true),
    );
    final styles = document.querySelectorAll('style').last.text;
    expect(styles, contains('[style*="nowrap" i]'));
    expect(
      styles,
      isNot(contains('div,span,td,th,h1,h2,h3){white-space:normal')),
    );
    expect(
      document.querySelector('#mail-content div')!.text,
      contains('\n  Indented'),
    );
    expect(
      document.querySelector('#mail-content div')!.attributes['style'],
      contains('white-space:pre-wrap'),
    );
    expect(styles, isNot(contains('width:auto!important;height:auto')));
    expect(document.querySelector('img')!.attributes['width'], '16');
    expect(document.querySelector('img')!.attributes['height'], '16');
  });

  test('reflows clipped fixed-width containers', () {
    final document = buildMailHtmlDocument(
      '<div style="width:900px;overflow:hidden"><div style="width:900px">Content</div></div>',
      loadImages: false,
    );
    final parsed = parse(document);
    expect(
      parsed
          .querySelector('#mail-scroll #mail-content div')
          ?.attributes['style'],
      contains('width:100%!important'),
    );
    expect(
      parsed.querySelector('#mail-scroll #mail-content div')?.classes,
      contains('mail-fluid-container'),
    );
    expect(document, contains('overflow:visible!important'));
  });

  test('preserves newsletter CSS while removing executable content', () {
    final result = sanitizeIsolatedMailHtml('''
<html><head><style>.newsletter { padding: 24px }</style></head><body>
<table class="newsletter"><tr><td style="color: red" onclick="steal()">
Hello<script>steal()</script><iframe src="https://evil.test"></iframe>
<a href="java&#x73;cript:steal()">Bad</a>
<a href="https://example.com">Good</a>
</td></tr></table></body></html>
''');
    final document = parse(result);
    expect(document.querySelector('style')?.text, contains('padding: 24px'));
    expect(document.querySelector('table')?.classes, contains('newsletter'));
    expect(document.querySelector('td')?.attributes['style'], 'color: red');
    expect(document.querySelectorAll('script, iframe, [onclick]'), isEmpty);
    expect(document.querySelectorAll('a').first.attributes['href'], isNull);
    expect(
      document.querySelectorAll('a').last.attributes['rel'],
      'noopener noreferrer',
    );
  });

  test('forced appearance overrides sender important colors and gradients', () {
    for (final mode in [
      MailMessageAppearance.dark,
      MailMessageAppearance.light,
    ]) {
      final document = parse(
        buildMailHtmlDocument(
          '''
<style>#offer {background:white!important;color:white!important}</style>
<table bgcolor="white"><tr><td id="offer"
style="background:linear-gradient(white,white)!important;color:white!important">
<a href="https://example.com">Offer</a>
<img src="https://example.com/logo.png"></td></tr></table>
''',
          loadImages: false,
          appearance: mode,
        ),
      );
      final cell = document.querySelector('#offer')!;
      final style = cell.attributes['style']!;
      expect(style, endsWith('background:transparent!important;'));
      expect(
        style,
        contains(
          mode == MailMessageAppearance.dark
              ? 'color:#e7e7e7!important'
              : 'color:#171717!important',
        ),
      );
      expect(document.querySelector('table')!.attributes['bgcolor'], isNull);
      expect(document.querySelector('img')!.attributes['style'], isNull);
      expect(
        document.querySelector('a')!.attributes['style'],
        contains('color:'),
      );
    }
  });

  test('inline images accept only authenticated raster replacements', () {
    final result = sanitizeIsolatedMailHtml(
      '<img src="cid:logo"><img src="data:image/svg+xml,bad"> '
      '<img src="file:///private/test"><img src="cid:unsafe">',
      inlineImages: {
        'logo': 'data:image/png;base64,aGVsbG8=',
        'unsafe': 'https://untrusted.test/track',
      },
    );
    final images = parse(result).querySelectorAll('img');
    expect(images[0].attributes['src'], 'data:image/png;base64,aGVsbG8=');
    expect(images[1].attributes['src'], isNull);
    expect(images[2].attributes['src'], isNull);
    expect(images[3].attributes['src'], 'cid:unsafe');
  });

  test('remote images require opt-in and scripts are always forbidden', () {
    for (final loadImages in [false, true]) {
      final document = parse(
        buildMailHtmlDocument(
          '<p>Hello</p><meta http-equiv="refresh" content="0;url=https://evil">',
          loadImages: loadImages,
        ),
      );
      final policy = document
          .querySelector('meta[http-equiv="Content-Security-Policy"]')!
          .attributes['content']!;
      expect(policy, contains("script-src 'none'"));
      expect(policy, contains("connect-src 'none'"));
      expect(
        policy,
        contains(loadImages ? 'img-src https: data:' : 'img-src data:'),
      );
      expect(document.querySelector('meta[http-equiv="refresh"]'), isNull);
    }
  });
  test('images decode off the main thread and defer below the fold', () {
    final document = buildMailHtmlDocument(
      '<p>Hi</p><img src="https://example.test/a.png" width="40" height="20">',
      loadImages: true,
    );
    expect(document, contains('decoding="async"'));
    expect(document, contains('loading="lazy"'));
    // Known dimensions still reserve the image's box before it loads.
    expect(document, contains('aspect-ratio:40.0 / 20.0'));
  });

  test('a size too long for a number leaves the message readable', () {
    final size = '9' * 400;
    for (final html in [
      '<table width="$size"><tr><td>Readable</td></tr></table>',
      '<div style="width:${size}px">Readable</div>',
      '<table style="max-width:${size}px"><tr><td>Readable</td></tr></table>',
      '<p>Readable</p><img src="https://example.com/a.png" width="$size">',
      '<img src="https://example.com/a.png" style="width:${size}px">Readable',
    ]) {
      final document = buildMailHtmlDocument(html, loadImages: true);
      expect(parse(document).body!.text, contains('Readable'));
      expect(document, isNot(contains('Infinity')));
    }
  });
}
