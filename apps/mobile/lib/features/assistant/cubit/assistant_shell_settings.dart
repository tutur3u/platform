part of 'assistant_shell_cubit.dart';

extension _AssistantShellSettings on AssistantShellCubit {
  bool Function() _settingsLease() {
    final revision = ++_settingsRequestVersion;
    final epoch = _scopeEpoch;
    final actor = _repository.currentActorId;
    final scope = _currentScopeToken?.call();
    final settingsToken = _currentSettingsToken?.call();
    return () =>
        !isClosed &&
        revision == _settingsRequestVersion &&
        epoch == _scopeEpoch &&
        _repository.currentActorId == actor &&
        _currentScopeToken?.call() == scope &&
        _currentSettingsToken?.call() == settingsToken;
  }

  Future<bool> _acceptSettings(
    AssistantSettingsSelection selection,
    bool Function() current,
  ) async {
    if (!current()) return false;
    final result =
        await _selectSettings?.call(selection, current) ??
        AssistantSettingsDisposition.deferred;
    if (!current()) return false;
    if (result == AssistantSettingsDisposition.acknowledged ||
        result == AssistantSettingsDisposition.deferred) {
      return true;
    }
    _onSettingsSelectionFailure?.call(result);
    return false;
  }

  bool _refusedWhileLocked() {
    if (!(_settingsLocked?.call() ?? false)) return false;
    _onSettingsSelectionFailure?.call(AssistantSettingsDisposition.denied);
    return true;
  }

  Future<bool> _selectModel(AssistantGatewayModel model) async {
    final workspace = state.workspace;
    if (workspace == null || _settingsSelectionPending) return false;
    if (!_acceptsSettingsChanges) {
      // The picker can stay open across a session change; say why the
      // choice did not apply.
      _onSettingsSelectionFailure?.call(AssistantSettingsDisposition.stale);
      return false;
    }
    if (_refusedWhileLocked()) return false;
    final creditWsId = state.creditSource == AssistantCreditSource.personal
        ? state.personalWorkspaceId
        : workspace.id;
    if (creditWsId == null) return false;
    final current = _settingsLease();
    _settingsSelectionPending = true;
    final settled = Completer<void>();
    final pending = (epoch: _scopeEpoch, done: settled.future);
    _pendingSelection = pending;
    try {
      final selection = AssistantSettingsSelection(
        modelId: model.value,
        creditSource: state.creditSource,
        creditWsId: creditWsId,
        thinkingMode: state.thinkingMode,
      );
      if (!await _acceptSettings(selection, current)) return false;
      await _preferences.saveModel(workspace.id, model, shouldWrite: current);
      if (!current()) return false;
      _followAcknowledged(selection);
      _appliedSelections++;
      _emitIfOpen(
        state.copyWith(selectedModel: model, conversationSettings: null),
      );
      return true;
    } on Object {
      if (current()) {
        _onSettingsSelectionFailure?.call(AssistantSettingsDisposition.unknown);
      }
      return false;
    } finally {
      _settingsSelectionPending = false;
      settled.complete();
      if (identical(_pendingSelection?.done, pending.done)) {
        _pendingSelection = null;
      }
    }
  }

  /// Response mode follows the model's settings path: an open conversation
  /// acknowledges it, a new chat carries it in its creation receipt. It is
  /// not stored across sessions, so each workspace session starts at Fast.
  Future<bool> _selectThinkingMode(AssistantThinkingMode mode) async {
    final workspace = state.workspace;
    if (workspace == null ||
        _settingsSelectionPending ||
        !_acceptsSettingsChanges ||
        mode == state.thinkingMode ||
        assistantModelUsesProviderDefaults(state.selectedModel)) {
      return false;
    }
    if (_refusedWhileLocked()) return false;
    final creditWsId = state.creditSource == AssistantCreditSource.personal
        ? state.personalWorkspaceId
        : workspace.id;
    if (creditWsId == null) return false;
    final current = _settingsLease();
    _settingsSelectionPending = true;
    final settled = Completer<void>();
    final pending = (epoch: _scopeEpoch, done: settled.future);
    _pendingSelection = pending;
    try {
      final selection = AssistantSettingsSelection(
        modelId: state.selectedModel.value,
        creditSource: state.creditSource,
        creditWsId: creditWsId,
        thinkingMode: mode,
      );
      if (!await _acceptSettings(selection, current)) return false;
      if (!current()) return false;
      _followAcknowledged(selection);
      _appliedSelections++;
      _sessionThinkingMode = mode;
      _emitIfOpen(
        state.copyWith(thinkingMode: mode, conversationSettings: null),
      );
      return true;
    } on Object {
      if (current()) {
        _onSettingsSelectionFailure?.call(AssistantSettingsDisposition.unknown);
      }
      return false;
    } finally {
      _settingsSelectionPending = false;
      settled.complete();
      if (identical(_pendingSelection?.done, pending.done)) {
        _pendingSelection = null;
      }
    }
  }

  Future<bool> _selectCreditSource(AssistantCreditSource source) async {
    final workspace = state.workspace;
    if (workspace == null ||
        _settingsSelectionPending ||
        !_acceptsSettingsChanges) {
      return false;
    }
    final effective = state.workspaceCreditLocked
        ? AssistantCreditSource.personal
        : source;
    final creditWsId = effective == AssistantCreditSource.personal
        ? state.personalWorkspaceId
        : workspace.id;
    if (creditWsId == null) return false;
    if (_refusedWhileLocked()) return false;
    final current = _settingsLease();
    _settingsSelectionPending = true;
    final settled = Completer<void>();
    final pending = (epoch: _scopeEpoch, done: settled.future);
    _pendingSelection = pending;
    try {
      final credits = await _repository.fetchCredits(creditWsId);
      if (!current()) return false;
      final model = _resolveSelectedModel(
        state.availableModels,
        state.selectedModel,
        credits.defaultLanguageModel ?? _defaultAssistantModel.value,
        credits,
      );
      final selection = AssistantSettingsSelection(
        modelId: model.value,
        creditSource: effective,
        creditWsId: creditWsId,
        thinkingMode: state.thinkingMode,
      );
      if (!await _acceptSettings(selection, current)) return false;
      await _preferences.saveCreditSource(
        workspace.id,
        effective,
        shouldWrite: current,
      );
      await _preferences.saveModel(workspace.id, model, shouldWrite: current);
      if (!current()) return false;
      _newChatCreditSource = effective;
      _followAcknowledged(selection);
      _appliedSelections++;
      _emitIfOpen(
        state.copyWith(
          status: AssistantShellStatus.loaded,
          creditSource: effective,
          personalCredits: effective == AssistantCreditSource.personal
              ? credits
              : state.personalCredits,
          workspaceCredits: effective == AssistantCreditSource.workspace
              ? credits
              : state.workspaceCredits,
          activeCredits: credits,
          selectedModel: model,
          conversationSettings: null,
        ),
      );
      return true;
    } on Object {
      if (current()) {
        // The credits behind model eligibility are unknown after this, so the
        // model and mode controls stay off until the credit sheet's Retry
        // reloads the workspace.
        _emitIfOpen(state.copyWith(status: AssistantShellStatus.error));
        _onSettingsSelectionFailure?.call(AssistantSettingsDisposition.unknown);
      }
      return false;
    } finally {
      _settingsSelectionPending = false;
      settled.complete();
      if (identical(_pendingSelection?.done, pending.done)) {
        _pendingSelection = null;
      }
    }
  }
}
