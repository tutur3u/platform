part of 'settings_page.dart';

/// Quick-jump search over every Settings destination. Opens the target route
/// directly and scrolls any focused sub-group into view.
mixin _SettingsPageSearch on State<_SettingsView>, _SettingsPageActions {
  final TextEditingController _searchController = TextEditingController();
  final Map<String, GlobalKey> _anchors = {};
  String _searchQuery = '';

  bool _searchActive = false;

  GlobalKey _anchor(String id) =>
      _anchors.putIfAbsent(id, () => GlobalKey(debugLabel: 'settings-$id'));

  @override
  void dispose() {
    settingsFocusRequest.removeListener(_consumeFocusRequest);
    // The shell dock detaches its field after the page starts disposing.
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => _searchController.dispose(),
    );
    super.dispose();
  }

  void _onSearchChanged(String value) => setState(() => _searchQuery = value);

  /// Consumes a pending [settingsFocusRequest], such as Calendar's time
  /// zone link, whether this page was already mounted or is new.
  void _listenForFocusRequests() {
    settingsFocusRequest.addListener(_consumeFocusRequest);
    WidgetsBinding.instance.addPostFrameCallback((_) => _consumeFocusRequest());
  }

  void _consumeFocusRequest() {
    final group = settingsFocusRequest.value;
    if (group == null || !mounted) return;
    if (_anchors[group]?.currentContext == null &&
        widget.section == SettingsSectionDestination.overview) {
      return;
    }
    settingsFocusRequest.value = null;
    _jumpTo(group);
  }

  void _jumpTo(String groupId) {
    FocusManager.instance.primaryFocus?.unfocus();
    _searchController.clear();
    setState(() {
      _searchQuery = '';
      _searchActive = false;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final target = _anchors[groupId]?.currentContext;
      if (target == null || !target.mounted) return;
      unawaited(
        Scrollable.ensureVisible(
          target,
          alignment: 0.05,
          duration: const Duration(milliseconds: 280),
          curve: Curves.easeOutCubic,
        ),
      );
    });
  }

  void _openRoute(String location, {String? focusGroup}) {
    FocusManager.instance.primaryFocus?.unfocus();
    _searchController.clear();
    setState(() {
      _searchQuery = '';
      _searchActive = false;
    });
    if (focusGroup != null) {
      settingsFocusRequest.value = focusGroup;
    }
    final railMode =
        shellNavigationModeFor(MediaQuery.sizeOf(context)) ==
        ShellNavigationMode.rail;
    if (railMode) {
      context.go(location);
    } else {
      unawaited(context.push(location));
    }
  }

  List<SettingsSearchEntry> _searchEntries(
    BuildContext context, {
    required bool showInfrastructure,
    PackageInfo? packageInfo,
  }) => buildSettingsSearchEntries(
    context,
    showInfrastructure: showInfrastructure,
    onOpenRoute: _openRoute,
    onOpenLanguage: () => unawaited(_showLanguageDialog()),
    onOpenHaptics: () => unawaited(_showHapticsDialog()),
    onOpenLicenses: () => showSettingsLicensePage(
      context: context,
      applicationName: packageInfo?.appName ?? 'Tuturuuu',
      applicationVersion: _formatVersionLabel(packageInfo),
    ),
  );
}
