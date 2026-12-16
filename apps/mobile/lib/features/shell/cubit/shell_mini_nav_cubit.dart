import 'package:bloc/bloc.dart';
import 'package:equatable/equatable.dart';
import 'package:flutter/material.dart';

class ShellMiniNavItemSpec extends Equatable {
  const ShellMiniNavItemSpec({
    required this.id,
    required this.icon,
    required this.label,
    this.onPressed,
    this.onReselect,
    this.callbackToken,
    this.selected = false,
    this.enabled = true,
    this.dropdown = false,
    this.heading = false,
    this.expanded = true,
    this.count,
    this.dotColor,
    this.primary = false,
  });

  final String id;
  bool get isBack => id == 'back' || id.endsWith('-back');

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;

  /// Optional selected-item presentation reset; null keeps shell defaults.
  final VoidCallback? onReselect;
  final Object? callbackToken;
  final bool selected;
  final bool enabled;
  final bool dropdown;

  /// A collapsible section heading in the sidebar; [onPressed] toggles it
  /// and [expanded] reports whether its items follow.
  final bool heading;
  final bool expanded;

  /// A count the sidebar shows after the label, such as unread mail.
  final int? count;

  /// A colour dot shown in place of the icon, such as a label's colour.
  final Color? dotColor;

  /// The app's main action, such as Compose: the sidebar draws it as a
  /// filled button above the app's destinations, as web apps do.
  final bool primary;

  @override
  List<Object?> get props => [
    id,
    icon.codePoint,
    icon.fontFamily,
    icon.fontPackage,
    icon.matchTextDirection,
    label,
    onPressed,
    onReselect,
    callbackToken,
    dropdown,
    selected,
    enabled,
    heading,
    expanded,
    count,
    dotColor,
    primary,
  ];
}

class ShellMiniNavRegistration extends Equatable {
  const ShellMiniNavRegistration({
    required this.ownerId,
    required this.locations,
    required this.items,
    this.deepLinkBackRoute,
  });

  final String ownerId;
  final Set<String> locations;
  final List<ShellMiniNavItemSpec> items;
  final String? deepLinkBackRoute;

  @override
  List<Object?> get props => [
    ownerId,
    locations.toList(growable: false)..sort(),
    items,
    deepLinkBackRoute,
  ];
}

class ShellMiniNavState extends Equatable {
  const ShellMiniNavState({
    this.registrations = const <String, ShellMiniNavRegistration>{},
  });

  final Map<String, ShellMiniNavRegistration> registrations;

  ShellMiniNavRegistration? resolveForLocation(String matchedLocation) {
    ShellMiniNavRegistration? resolved;
    for (final registration in registrations.values) {
      if (registration.locations.contains(matchedLocation)) {
        resolved = registration;
      }
    }
    return resolved;
  }

  String? deepLinkBackRouteForLocation(String matchedLocation) {
    return resolveForLocation(matchedLocation)?.deepLinkBackRoute;
  }

  ShellMiniNavState copyWith({
    Map<String, ShellMiniNavRegistration>? registrations,
  }) {
    return ShellMiniNavState(
      registrations: registrations ?? this.registrations,
    );
  }

  @override
  List<Object?> get props => [registrations.values.toList(growable: false)];
}

class ShellMiniNavCubit extends Cubit<ShellMiniNavState> {
  ShellMiniNavCubit() : super(const ShellMiniNavState());

  void register({
    required String registrationId,
    required String ownerId,
    required Set<String> locations,
    required List<ShellMiniNavItemSpec> items,
    String? deepLinkBackRoute,
  }) {
    final nextRegistration = ShellMiniNavRegistration(
      ownerId: ownerId,
      locations: Set<String>.from(locations),
      items: List<ShellMiniNavItemSpec>.from(items),
      deepLinkBackRoute: deepLinkBackRoute,
    );
    final currentRegistration = state.registrations[registrationId];
    if (currentRegistration == nextRegistration) {
      return;
    }

    emit(
      state.copyWith(
        registrations: <String, ShellMiniNavRegistration>{
          ...state.registrations,
          registrationId: nextRegistration,
        },
      ),
    );
  }

  void unregister(String registrationId) {
    if (!state.registrations.containsKey(registrationId)) {
      return;
    }

    final nextRegistrations = Map<String, ShellMiniNavRegistration>.from(
      state.registrations,
    )..remove(registrationId);
    emit(state.copyWith(registrations: nextRegistrations));
  }

  void dismissOwner(String ownerId) {
    if (isClosed) return;
    final next = Map<String, ShellMiniNavRegistration>.from(state.registrations)
      ..removeWhere((_, registration) => registration.ownerId == ownerId);
    if (next.length != state.registrations.length) {
      emit(state.copyWith(registrations: next));
    }
  }
}
