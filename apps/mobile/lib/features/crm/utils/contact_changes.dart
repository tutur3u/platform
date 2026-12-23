/// Returns the submitted fields that differ from the loaded contact.
///
/// The archive state is saved as a pair, so both of its fields stay.
Map<String, dynamic> contactChanges(
  Map<String, dynamic> next,
  Map<String, dynamic> loaded,
) {
  const alwaysSent = {'archived', 'archived_until'};
  return {
    for (final MapEntry(:key, :value) in next.entries)
      if (alwaysSent.contains(key) ||
          !loaded.containsKey(key) ||
          value != loaded[key])
        key: value,
  };
}
