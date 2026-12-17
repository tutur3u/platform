import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:mobile/core/router/mobile_link_launcher.dart';
import 'package:mobile/features/mail/view/mail_appearance_control.dart';
import 'package:mobile/features/mail/view/mail_document_request.dart';
import 'package:mobile/features/mail/view/mail_html_document.dart';
import 'package:mobile/features/mail/view/mail_html_zoom.dart';
import 'package:mobile/features/mail/view/mail_image_preference.dart';
import 'package:mobile/features/mail/view/mail_inline_images.dart';
import 'package:mobile/features/mail/view/mail_rendered_documents.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';

/// Native rendering isolated from the app's authenticated browser state.
class MailHtmlBody extends StatefulWidget {
  const MailHtmlBody({
    required this.html,
    this.inlineImages = const {},
    this.onInlineImageTap,
    this.fallbackText = '',
    this.embedded = true,
    this.onViewOriginal,
    this.imagesVisible,
    this.onImagesChanged,
    this.showControls = true,
    this.renderedDocuments,
    super.key,
  });

  final String html;

  /// The owning Mail view's memo of rendered documents, if any.
  final MailRenderedDocuments? renderedDocuments;
  final bool? imagesVisible;
  final ValueChanged<bool>? onImagesChanged;
  final bool showControls;
  final Map<String, String> inlineImages;

  /// Opens a resolved inline image, identified by its normalized Content-ID.
  final ValueChanged<String>? onInlineImageTap;
  final String fallbackText;
  final bool embedded;
  final VoidCallback? onViewOriginal;

  @override
  State<MailHtmlBody> createState() => _MailHtmlBodyState();
}

class _MailHtmlBodyState extends State<MailHtmlBody> {
  bool _images = MailImagePreference.instance.value;
  bool _failed = false;

  /// The email's height at its normal size; the box is [_zoom] times taller.
  double _height = 320;
  double _zoom = 1;
  Timer? _zoomSettle;
  int _generation = 0;
  String? _document;
  MailMessageAppearance? _appearance;
  MailDocumentRequest? _request;
  double _layoutWidth = 0;
  bool _measured = false;
  InAppWebViewController? _controller;
  Widget? _webView;

  MailMessageAppearance get _effectiveAppearance =>
      mailEffectiveAppearance(context);

  @override
  void initState() {
    super.initState();
    _images = widget.imagesVisible ?? MailImagePreference.instance.value;
    MailImagePreference.instance.addListener(_imagePreferenceChanged);
    unawaited(MailImagePreference.instance.load());
    MailAppearancePreference.instance.addListener(_appearanceChanged);
    unawaited(MailAppearancePreference.instance.load());
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _appearanceChanged();
  }

  void _appearanceChanged() {
    if (!mounted) return;
    final next = _effectiveAppearance;
    if (_appearance == next) return;
    _appearance = next;
    unawaited(_prepare());
  }

  void _imagePreferenceChanged() {
    if (!mounted || widget.imagesVisible != null) return;
    final next = MailImagePreference.instance.value;
    if (_images == next) return;
    setState(() => _images = next);
    unawaited(_prepare());
  }

  @override
  void dispose() {
    _zoomSettle?.cancel();
    MailAppearancePreference.instance.removeListener(_appearanceChanged);
    MailImagePreference.instance.removeListener(_imagePreferenceChanged);
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant MailHtmlBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.html != widget.html) {
      _images = widget.imagesVisible ?? MailImagePreference.instance.value;
      _height = 320;
    }
    if (oldWidget.imagesVisible != widget.imagesVisible) {
      _images = widget.imagesVisible ?? MailImagePreference.instance.value;
    }
    if (oldWidget.imagesVisible != widget.imagesVisible ||
        oldWidget.html != widget.html ||
        !mapEquals(oldWidget.inlineImages, widget.inlineImages)) {
      unawaited(_prepare());
    }
  }

  Future<void> _prepare() async {
    final generation = ++_generation;
    _measured = false;
    _zoomSettle?.cancel();
    _zoom = 1;
    _controller = null;
    _webView = null;
    _document = null;
    _failed = false;
    try {
      final request = mailDocumentRequest(
        context,
        html: widget.html,
        loadImages: _images,
        inlineImages: widget.inlineImages,
        appearance: _appearance,
      );
      _request = request;
      final cachedHeight = widget.renderedDocuments?.lookupHeight(
        request,
        _layoutWidth,
      );
      if (cachedHeight != null) {
        _height = cachedHeight;
        _measured = true;
      }
      final documents = widget.renderedDocuments;
      final memo = documents?.lookup(request);
      // A warm-up or another body may already be rendering this document;
      // the owner's memo shares that run and keeps the result.
      final document =
          memo ??
          await (documents?.render(request) ??
              compute<MailDocumentRequest, String>(
                renderMailDocument,
                request,
              ));
      // A render that outlived this body (or its Mail view) is discarded.
      if (!mounted || generation != _generation) return;
      setState(() => _document = document);
    } on Object {
      if (mounted && generation == _generation) setState(() => _failed = true);
    }
  }

  void _resize(double height, int generation) {
    if (!mounted ||
        !widget.embedded ||
        !height.isFinite ||
        height <= 0 ||
        // A zoomed email reports its zoomed size.
        _zoom > 1 ||
        (_zoomSettle?.isActive ?? false) ||
        generation != _generation) {
      return;
    }
    final next = height.clamp(80.0, 30000.0);
    // Native content size can report the old viewport after a resize.
    // Keep a settled document from oscillating between those two heights.
    if (_measured && next < _height) return;
    _measured = true;
    final request = _request;
    if (request != null && _layoutWidth > 0) {
      widget.renderedDocuments?.storeHeight(request, _layoutWidth, next);
    }
    if ((next - _height).abs() > 1) setState(() => _height = next);
  }

  /// Zooming repeats quickly while the fingers move. The box follows once it
  /// stops, so the native view is not resized under an active gesture.
  void _zoomChanged(InAppWebViewController controller, int generation) {
    if (!mounted || !widget.embedded || generation != _generation) return;
    _zoomSettle?.cancel();
    _zoomSettle = Timer(
      const Duration(milliseconds: 180),
      () => unawaited(_settleZoom(controller, generation)),
    );
  }

  Future<void> _settleZoom(
    InAppWebViewController controller,
    int generation,
  ) async {
    final double scale;
    final double offset;
    double? content;
    try {
      scale = await controller.getZoomScale() ?? 1;
      offset = (await controller.getScrollY() ?? 0).toDouble();
      // WebKit reports the zoomed content size, which also corrects a size
      // reported just before the zoom began.
      if (defaultTargetPlatform == TargetPlatform.iOS) {
        content = (await controller.getContentHeight())?.toDouble();
      }
    } on Object {
      return;
    }
    if (!mounted || generation != _generation) return;
    final next = scale.isFinite && scale > 1.01 ? scale : 1.0;
    final previous = _zoom;
    if (next == previous && offset <= 0) return;
    final position = Scrollable.maybeOf(context)?.position;
    final box = context.findRenderObject() as RenderBox?;
    final viewport =
        Scrollable.maybeOf(context)?.context.findRenderObject() as RenderBox?;
    final visibleTop = box == null || viewport == null
        ? 0.0
        : -box.localToGlobal(Offset.zero, ancestor: viewport).dy;
    final delta = mailZoomScrollDelta(
      from: previous,
      to: next,
      nativeOffset: offset,
      visibleTop: visibleTop,
    );
    setState(() {
      _zoom = next;
      if (content != null && content > 0) {
        _height = (content / next).clamp(80.0, 30000.0);
        final request = _request;
        if (request != null && _layoutWidth > 0) {
          widget.renderedDocuments?.storeHeight(request, _layoutWidth, _height);
        }
      }
    });
    if (delta == 0 || position == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !position.hasPixels) return;
      position.jumpTo(
        (position.pixels + delta).clamp(
          position.minScrollExtent,
          position.maxScrollExtent,
        ),
      );
    });
  }

  Future<void> _measure(
    InAppWebViewController? controller,
    int generation,
  ) async {
    if (controller == null) return;
    final width = _layoutWidth;
    try {
      final height = await controller.getContentHeight();
      if (width != _layoutWidth) return;
      if (height != null) _resize(height.toDouble(), generation);
    } on Object {
      // A dismissed native view may finish loading late. Native scrolling is
      // still available if a platform cannot report its content height.
    }
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final width = constraints.maxWidth;
      if (width.isFinite && width > 0 && width != _layoutWidth) {
        _layoutWidth = width;
        _measured = false;
        final request = _request;
        if (request != null) {
          _height =
              widget.renderedDocuments?.lookupHeight(request, width) ?? _height;
        }
        final generation = _generation;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && width == _layoutWidth && generation == _generation) {
            unawaited(_measure(_controller, generation));
          }
        });
      }
      return _buildBody(context);
    },
  );

  Widget _buildBody(BuildContext context) {
    final generation = _generation;
    final document = _document;
    final content = document == null
        ? SingleChildScrollView(
            child: Column(
              children: [
                if (!_failed) const NovaLoadingIndicator(size: 20),
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: SelectableText(
                    widget.fallbackText.isNotEmpty
                        ? widget.fallbackText
                        : (_failed
                              ? context.l10n.commonSomethingWentWrong
                              : ''),
                  ),
                ),
              ],
            ),
          )
        : (_webView ??= InAppWebView(
            key: ValueKey(generation),
            gestureRecognizers: const {
              Factory<HorizontalDragGestureRecognizer>(
                HorizontalDragGestureRecognizer.new,
              ),
              Factory<MailPinchRecognizer>(MailPinchRecognizer.new),
            },
            onWebViewCreated: (controller) => _controller = controller,
            initialSettings: InAppWebViewSettings(
              transparentBackground: true,
              javaScriptEnabled: false,
              incognito: true,
              allowFileAccess: false,
              allowContentAccess: false,
              useShouldOverrideUrlLoading: true,
            ),
            initialData: InAppWebViewInitialData(
              baseUrl: WebUri('about:blank'),
              data: document,
            ),
            onContentSizeChanged: (_, previous, next) =>
                _resize(next.height, generation),
            onZoomScaleChanged: (controller, _, _) =>
                _zoomChanged(controller, generation),
            onLoadStop: (controller, _) => _measure(controller, generation),
            shouldOverrideUrlLoading: (_, action) async {
              final uri = action.request.url;
              final value = uri?.toString() ?? '';
              if ((value == 'about:blank' ||
                      value.startsWith('about:blank#')) &&
                  action.isForMainFrame) {
                return NavigationActionPolicy.ALLOW;
              }
              if (uri?.scheme == mailInlineImageScheme) {
                final contentId = Uri.decodeComponent(uri!.path);
                widget.onInlineImageTap?.call(contentId);
                return NavigationActionPolicy.CANCEL;
              }
              if (uri != null &&
                  ['https', 'http', 'mailto', 'tel'].contains(uri.scheme) &&
                  action.isForMainFrame) {
                await openMobileLink(context, Uri.parse(value));
              }
              return NavigationActionPolicy.CANCEL;
            },
          ));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.showControls)
          Row(
            children: [
              if (widget.onViewOriginal != null)
                TextButton(
                  onPressed: widget.onViewOriginal,
                  child: Text(context.l10n.mailViewOriginal),
                ),
              const Spacer(),
              const MailAppearanceControl(),
              IconButton(
                tooltip: context.l10n.mailLoadImages,
                onPressed: widget.onImagesChanged != null
                    ? () => widget.onImagesChanged!(!_images)
                    : () => unawaited(
                        MailImagePreference.instance.select(enabled: !_images),
                      ),
                icon: Icon(
                  _images ? Icons.image : Icons.image_not_supported_outlined,
                ),
              ),
            ],
          ),
        if (widget.embedded)
          SizedBox(height: _height * _zoom, child: content)
        else
          Expanded(child: content),
      ],
    );
  }
}
