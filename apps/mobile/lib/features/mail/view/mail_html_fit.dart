import 'package:html/dom.dart' as dom;

/// Widest fixed size, in CSS pixels, that still fits a phone as it is.
const double _phoneSafeWidth = 420;

/// Tallest fixed height kept on a container. Text wraps onto more lines on a
/// phone, so a taller fixed block would cut its content off.
const double _safeHeight = 120;

/// A thumbnail or icon up to this wide keeps its size beside text.
const double _thumbnailWidth = 120;

/// Unbroken text longer than this may break anywhere, so a pasted URL cannot
/// widen the whole message.
const int _longWord = 28;

const _containers = {'div', 'section', 'center', 'td', 'th'};

/// Layout rules that pair with [fitMailDocument]. They only size and wrap
/// content; what may load or run is set by the sanitizer and the CSP.
///
/// Table cells keep whole words: letting them break anywhere shrinks a
/// column to one letter. A table that still cannot fit scrolls sideways in
/// `#mail-scroll`. A sender's own width cap stays, so a newsletter never
/// stretches across a wide pane.
const mailFitStyles = '''
#mail-content>div{margin-inline:auto}
#mail-content :is(table,img,video,svg):not([style*="max-width" i]){max-width:100%!important}
#mail-content .mail-long-word{overflow-wrap:anywhere!important;word-break:break-word!important}
@media(max-width:600px){
#mail-content *{min-width:0!important;box-sizing:border-box}
#mail-content>:not([style*="max-width" i]),#mail-content :is(table,thead,tbody,tr,td,th):not([style*="max-width" i]){max-width:100%!important}
#mail-content img[data-mail-known-size]{height:auto!important}
#mail-content .mail-fluid-image{width:100%!important;height:auto!important;object-fit:contain}
#mail-content :is(p,div,span,td,th,h1,h2,h3){overflow-wrap:break-word!important}
#mail-content :is(p,div,span,h1,h2,h3):is([nowrap],[style*="nowrap" i]){white-space:normal!important}
#mail-content .mail-compact-icon{display:block;max-width:min(100%,220px)!important;max-height:220px!important;margin-inline:auto!important}
#mail-content .mail-fluid-table{width:100%!important;table-layout:auto;margin-inline:auto!important}
#mail-content .mail-fluid-container{width:100%!important;max-width:100%!important;overflow:visible!important;margin-inline:auto!important}
#mail-content .mail-auto-height{height:auto!important;max-height:none!important}
#mail-content .mail-spacer{width:0!important;padding:0!important;font-size:0!important}
#mail-content .mail-long-word{overflow-wrap:anywhere!important}
#mail-content :is(h1,h2){font-size:clamp(22px,7vw,28px)!important;line-height:1.25!important}
}
''';

/// Shades the right edge of `#mail-scroll` while a wide table has more columns
/// to scroll to. The cover in the page's [background] scrolls with the content
/// and hides the shade at the last column, or when everything fits.
///
/// Chromium also fades the columns themselves, which shows over a table with
/// its own colours. Both are plain CSS, since scripts are off in the document.
String mailScrollHintStyles({required String background, required bool dark}) =>
    '''
#mail-scroll{background:linear-gradient(to left,$background 50%,transparent) right/56px 100% no-repeat local,linear-gradient(to left,${dark ? '#ffffff59' : '#00000047'},transparent) right/24px 100% no-repeat scroll!important}
html{position:relative;timeline-scope:--mail-x}
#mail-scroll{scroll-timeline:--mail-x inline}
html::after{content:"";position:absolute;inset-block:0;right:0;width:40px;opacity:0;pointer-events:none;background-color:inherit;-webkit-mask-image:linear-gradient(to right,transparent,#000);mask-image:linear-gradient(to right,transparent,#000)}
@keyframes mail-scroll-hint{0%,90%{opacity:1}to{opacity:0}}
@supports (animation-timeline:scroll()){html::after{animation:mail-scroll-hint linear both;animation-timeline:--mail-x}}
''';

/// Refits a sanitized email's fixed desktop layout to the width it is read
/// at: wide blocks become fluid up to their original width, and nothing is
/// cut off or squeezed.
void fitMailDocument(dom.DocumentFragment fragment) {
  for (final element in fragment.querySelectorAll('*')) {
    switch (element.localName) {
      case 'style':
        continue;
      case 'img':
        _fitImage(element);
      case 'table':
        _fitTable(element);
      case final tag when _containers.contains(tag):
        _fitContainer(element);
    }
    _fitInlineStyle(element);
    _breakLongWords(element);
  }
}

double? _pixels(String? value) {
  if (value == null || value.contains('%')) return null;
  return _finite(double.tryParse(value.replaceAll(RegExp(r'[^\d.]'), '')));
}

double? _stylePixels(dom.Element element, String property) {
  final match = RegExp(
    '(?:^|;)\\s*$property\\s*:\\s*(\\d+(?:\\.\\d+)?)px',
    caseSensitive: false,
  ).firstMatch(element.attributes['style'] ?? '');
  return match == null ? null : _finite(double.parse(match.group(1)!));
}

/// A run of digits too long for a double parses as infinity, which no layout
/// can use.
double? _finite(double? size) => size == null || size.isFinite ? size : null;

void _addStyle(dom.Element element, String style) {
  final current = element.attributes['style'] ?? '';
  element.attributes['style'] = current.isEmpty ? style : '$current;$style';
}

void _fitImage(dom.Element image) {
  // Decode off the WebView's main thread, and let a scrolling document
  // ("View original") defer images below the fold.
  image.attributes['decoding'] = 'async';
  image.attributes['loading'] = 'lazy';
  final description =
      '${image.attributes['alt'] ?? ''} ${image.attributes['src'] ?? ''}'
          .toLowerCase();
  final compact = description.contains('logo') || description.contains('icon');
  if (compact) image.classes.add('mail-compact-icon');

  final width = double.tryParse(image.attributes['width'] ?? '');
  final height = double.tryParse(image.attributes['height'] ?? '');
  final known =
      width != null &&
      height != null &&
      width.isFinite &&
      height.isFinite &&
      width > 0 &&
      height > 0 &&
      width <= 32768 &&
      height <= 32768;
  if (known) {
    image.attributes['data-mail-known-size'] = '';
    _addStyle(image, 'aspect-ratio:$width / $height');
  }
  final declared =
      _pixels(image.attributes['width']) ??
      _stylePixels(image, 'width') ??
      _stylePixels(image, 'max-width');
  final wide = declared != null && declared > _phoneSafeWidth;
  if (wide) {
    if (known) _addStyle(image, 'width:100%;height:auto');
    _addStyle(image, 'max-width:min(100%,${_css(declared)})!important');
    image
      ..attributes.remove('width')
      ..attributes.remove('height')
      ..classes.add('mail-fluid-image');
  } else if (declared != null && declared <= _thumbnailWidth) {
    // A percentage cap would let its column shrink it to nothing.
    _addStyle(image, 'max-width:${_css(declared)}!important');
  }
  // A percentage width means nothing to a table sized by its content, which
  // then collapses around the image. Such a table takes the full width.
  if ((wide || declared == null) && !compact) {
    for (var parent = image.parent; parent != null; parent = parent.parent) {
      if (parent.localName == 'table') parent.classes.add('mail-fluid-table');
    }
  }
}

void _fitTable(dom.Element table) {
  _releaseHeight(table);
  final width = _pixels(table.attributes['width']);
  if (width == null || width <= _phoneSafeWidth) return;
  table
    ..attributes.remove('width')
    ..classes.add('mail-fluid-table');
  if (_stylePixels(table, 'width') == null) {
    _addStyle(table, 'width:100%;max-width:${_css(width)}!important');
  }
}

void _fitContainer(dom.Element element) {
  final cell = element.localName == 'td' || element.localName == 'th';
  if (cell && _isSpacer(element)) {
    element.classes.add('mail-spacer');
    return;
  }
  _releaseHeight(element);
  final width = _pixels(element.attributes['width']);
  if (width != null && width > _phoneSafeWidth) {
    element.attributes.remove('width');
    element.classes.add('mail-fluid-container');
  }
}

void _releaseHeight(dom.Element element) {
  final height = _pixels(element.attributes['height']);
  if (height != null && height > _safeHeight) {
    element.classes.add('mail-auto-height');
  }
}

/// An empty column that only holds a desktop margin open beside content.
bool _isSpacer(dom.Element cell) {
  final siblings = cell.parent?.children ?? const [];
  return siblings.length > 1 &&
      cell.children.every((child) => child.localName == 'br') &&
      cell.text.replaceAll('\u00a0', ' ').trim().isEmpty &&
      siblings.any((other) => other != cell && other.text.trim().isNotEmpty);
}

/// Marks an element whose own text holds a run too long to wrap.
void _breakLongWords(dom.Element element) {
  final long = element.nodes.whereType<dom.Text>().any(
    (node) =>
        node.data.split(RegExp(r'\s+')).any((word) => word.length > _longWord),
  );
  if (long) element.classes.add('mail-long-word');
}

String _css(double pixels) =>
    pixels == pixels.roundToDouble() ? '${pixels.round()}px' : '${pixels}px';

final _fixedSizes = RegExp(
  r'(^|;)(\s*)(width|min-width|max-width|height|padding(?:-(?:left|right))?|margin(?:-(?:left|right))?|font-size)\s*:\s*([^;]+)',
  caseSensitive: false,
);
final _pixelValue = RegExp(
  r'(?<![\w.-])(\d+(?:\.\d+)?)px\b',
  caseSensitive: false,
);

void _fitInlineStyle(dom.Element element) {
  final style = element.attributes['style'];
  if (style == null) return;
  final tag = element.localName;
  final container = tag == 'table' || _containers.contains(tag);
  double? original;
  final updated = style.replaceAllMapped(_fixedSizes, (match) {
    final property = match.group(3)!.toLowerCase();
    final value = match.group(4)!;
    final prefix = '${match.group(1)}${match.group(2)}';
    final sizes = [
      for (final size in _pixelValue.allMatches(value))
        double.parse(size.group(1)!),
    ];
    bool over(double limit) => sizes.any((size) => size > limit);
    switch (property) {
      case 'width' || 'min-width' || 'max-width':
        if (!container || !over(_phoneSafeWidth)) return match.group(0)!;
        // Keep a sender's own cap on wide panes.
        if (value.contains('!important') && property == 'max-width') {
          return match.group(0)!;
        }
        element.classes.add(
          tag == 'table' ? 'mail-fluid-table' : 'mail-fluid-container',
        );
        if (property != 'min-width') original = _finite(sizes.first);
        return '$prefix$property:'
            '${property == 'min-width' ? '0' : '100%'}!important';
      case 'height':
        if (container && over(_safeHeight)) {
          element.classes.add('mail-auto-height');
        }
        return match.group(0)!;
      case 'font-size':
        return over(28)
            ? '${prefix}font-size:clamp(20px,7vw,28px)!important'
            : match.group(0)!;
      default:
        if (!over(24)) return match.group(0)!;
        final compact = value.replaceAllMapped(
          _pixelValue,
          (size) => double.parse(size.group(1)!) > 24 ? '16px' : size.group(0)!,
        );
        return '$prefix$property:$compact';
    }
  });
  if (updated == style) return;
  element.attributes['style'] = original == null
      ? updated
      : '$updated;max-width:${_css(original!)}!important';
}
