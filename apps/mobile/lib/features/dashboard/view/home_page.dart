import 'package:flutter/material.dart';
import 'package:mobile/features/dashboard/view/dashboard_page.dart';

/// Home's dashboard body. The outer shell owns the title and workspace picker.
class HomePage extends StatelessWidget {
  const HomePage({this.replayToken = 0, this.recentChats, super.key});
  final int replayToken;

  /// Recent chats source for render tests; see [DashboardPage].
  @visibleForTesting
  final HomeRecentChatsLoader? recentChats;

  @override
  Widget build(BuildContext context) =>
      DashboardPage(replayToken: replayToken, recentChats: recentChats);
}
