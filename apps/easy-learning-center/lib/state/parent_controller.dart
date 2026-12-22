import 'package:easy_learning_center/data/models.dart';
import 'package:easy_learning_center/data/parent_api.dart';
import 'package:flutter/foundation.dart';

enum LoadStatus { idle, loading, ready, failed }

/// Linked children and the selected child's detail for one signed-in parent.
///
/// One instance belongs to one account: the app builds a new controller
/// whenever the signed-in user changes, so nothing crosses accounts. Data is
/// held in memory only and is cleared on child switch, authorization loss and
/// any failed refresh, as the parent API contract requires.
class ParentController extends ChangeNotifier {
  ParentController({required ParentApi api, required this.onSessionLost})
    : _api = api;

  final ParentApi _api;

  /// Called on 401 so the app can sign the parent out.
  final Future<void> Function() onSessionLost;

  List<Child> _children = const [];
  String? _selectedChildId;
  ChildDetail? _detail;
  LoadStatus _childrenStatus = LoadStatus.idle;
  LoadStatus _detailStatus = LoadStatus.idle;
  ApiFailure? _failure;
  int _generation = 0;
  bool _disposed = false;

  List<Child> get children => _children;
  String? get selectedChildId => _selectedChildId;
  Child? get selectedChild {
    for (final child in _children) {
      if (child.id == _selectedChildId) return child;
    }
    return null;
  }

  ChildDetail? get detail => _detail;
  LoadStatus get childrenStatus => _childrenStatus;
  LoadStatus get detailStatus => _detailStatus;
  ApiFailure? get failure => _failure;

  void _clearAll() {
    _children = const [];
    _selectedChildId = null;
    _detail = null;
    _detailStatus = LoadStatus.idle;
  }

  Future<void> refresh() async {
    final generation = ++_generation;
    _childrenStatus = LoadStatus.loading;
    _failure = null;
    _notify();
    try {
      final children = await ParentApi.guard(_api.children);
      if (generation != _generation) return;
      _children = List.unmodifiable(children);
      _childrenStatus = LoadStatus.ready;
      final keep = children.any((c) => c.id == _selectedChildId);
      _selectedChildId = keep
          ? _selectedChildId
          : (children.isEmpty ? null : children.first.id);
      _detail = null;
      _notify();
      if (_selectedChildId != null) await _loadDetail(generation);
    } on ApiException catch (e) {
      if (generation != _generation) return;
      _clearAll();
      _childrenStatus = LoadStatus.failed;
      _failure = e.failure;
      _notify();
      if (e.failure == ApiFailure.unauthenticated) await onSessionLost();
    }
  }

  Future<void> selectChild(String childId) async {
    if (!_children.any((c) => c.id == childId)) return;
    if (childId == _selectedChildId && _detail != null) return;
    final generation = ++_generation;
    _selectedChildId = childId;
    _detail = null;
    _notify();
    await _loadDetail(generation);
  }

  Future<void> retryDetail() async {
    if (_selectedChildId == null) {
      await refresh();
      return;
    }
    final generation = ++_generation;
    await _loadDetail(generation);
  }

  Future<void> _loadDetail(int generation) async {
    final childId = _selectedChildId;
    if (childId == null) return;
    _detailStatus = LoadStatus.loading;
    _failure = null;
    _detail = null;
    _notify();
    try {
      final detail = await ParentApi.guard(() => _api.child(childId));
      if (generation != _generation || childId != _selectedChildId) return;
      _detail = detail;
      _detailStatus = LoadStatus.ready;
      _notify();
    } on ApiException catch (e) {
      if (generation != _generation) return;
      _detail = null;
      _detailStatus = LoadStatus.failed;
      _failure = e.failure;
      if (e.failure == ApiFailure.notFound) {
        // The link was revoked or the child is no longer visible: drop it.
        _children = List.unmodifiable(_children.where((c) => c.id != childId));
        _selectedChildId = null;
      }
      _notify();
      if (e.failure == ApiFailure.unauthenticated) {
        _clearAll();
        _notify();
        await onSessionLost();
      }
    }
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    _clearAll();
    super.dispose();
  }
}
