import 'package:flutter/widgets.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';

/// Search stays local to the current task or board list. Closing it leaves
/// the screen's other filters intact.
mixin TaskSearch<T extends StatefulWidget> on State<T> {
  final _controller = TextEditingController();
  bool _active = false;
  String _query = '';

  bool get hasQuery => _query.isNotEmpty;

  bool matchesQuery(Iterable<String?> fields) =>
      !hasQuery ||
      fields.whereType<String>().any(
        (field) => field.toLowerCase().contains(_query),
      );

  void closeSearch() {
    _controller.clear();
    setState(() {
      _active = false;
      _query = '';
    });
  }

  ShellActionSpec searchAction(String id, String hint) =>
      ShellActionSpec.search(
        id: id,
        active: _active,
        controller: _controller,
        tooltip: hint,
        searchHint: hint,
        onPressed: _active ? closeSearch : () => setState(() => _active = true),
        onCloseSearch: closeSearch,
        onSearchChanged: (text) =>
            setState(() => _query = text.trim().toLowerCase()),
      );

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }
}
