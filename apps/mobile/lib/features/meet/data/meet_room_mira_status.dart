/// Whether room Mira is on, as the meeting room announces it.
///
/// The room posts a Mira system line in room chat (`notice.kind` `mira.on` or
/// `mira.off`) whenever a host turns room Mira on or off, and replays the
/// retained chat on admission, so a late joiner learns the current state from
/// the latest line. Only the room sets `notice`; participants cannot.
class MeetRoomMiraStatus {
  bool active = false;

  /// Who turned room Mira on, as the room names them; null when unnamed.
  String? acceptorName;

  /// Ids of Mira lines already applied, so a reconnect replay that repeats an
  /// older line cannot override a newer one the room sent since.
  final Set<String> _applied = <String>{};

  /// Applies a room `chat.message`; true when the status changed.
  bool apply(Map<String, dynamic> message) {
    final notice = message['notice'];
    if (message['assistant'] != true || notice is! Map) return false;
    final id = message['id'];
    if (id is String && !_applied.add(id)) return false;
    switch (notice['kind']) {
      case 'mira.on':
        final by = notice['by'];
        final name = by is String && by.trim().isNotEmpty ? by.trim() : null;
        final changed = !active || acceptorName != name;
        active = true;
        acceptorName = name;
        return changed;
      case 'mira.off':
        final changed = active;
        clear();
        return changed;
    }
    return false;
  }

  void clear() {
    active = false;
    acceptorName = null;
  }

  /// Forgets the room's state and its applied lines when the room ends.
  void reset() {
    clear();
    _applied.clear();
  }
}
