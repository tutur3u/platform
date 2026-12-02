import '../store_screenshot_app.dart';

/// The synthetic design team every store screen shows: a five-person studio
/// planning one product launch week. Names and addresses are fictional.
abstract final class StoreTeam {
  static const workspaceId = 'store-ws-studio';

  /// The studio under a per-locale id, for pages whose app cache keys carry
  /// the workspace but not the listing locale.
  static String localeWorkspaceId(StoreLocale l) => '$workspaceId-${l.name}';
  static const workspaceName = 'Sorbet Studio';

  static const me = StorePerson(
    'store-user-kiri',
    'Kiri Demo',
    'kiri@example.com',
  );
  static const pim = StorePerson(
    'store-user-pim',
    'Pim Demo',
    'pim@example.com',
  );
  static const tavi = StorePerson(
    'store-user-tavi',
    'Tavi Demo',
    'tavi@example.com',
  );
  static const oro = StorePerson(
    'store-user-oro',
    'Oro Demo',
    'oro@example.com',
  );
  static const zeni = StorePerson(
    'store-user-zeni',
    'Zeni Demo',
    'zeni@example.com',
  );

  static const List<StorePerson> members = [me, pim, tavi, oro, zeni];

  /// The project the week revolves around.
  static String project(StoreLocale l) =>
      l.pick('Spring launch', 'Ra mắt mùa xuân');

  /// The capture's wall clock: 09:20 on the capture day. Home's greeting, the
  /// calendar's now line and the morning's Mira chat all agree with it, so
  /// nothing dated today in a fixture lies after this time.
  static DateTime get now => at(9, 20);

  /// Today at [hour]:[minute] local time, shifted by [days].
  static DateTime at(int hour, [int minute = 0, int days = 0]) {
    final now = DateTime.now();
    return DateTime(now.year, now.month, now.day + days, hour, minute);
  }
}

class StorePerson {
  const StorePerson(this.id, this.name, this.email);

  final String id;
  final String name;
  final String email;

  String get firstName => name.split(' ').first;
}
