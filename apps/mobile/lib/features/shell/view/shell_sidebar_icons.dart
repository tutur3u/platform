import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';

/// Keep dock icons untouched. Map native registry glyphs to their Lucide
/// counterparts in both the app list and the nested sidebar.
IconData shellSidebarIcon(IconData icon) => switch (icon) {
  Icons.calendar_today_outlined ||
  Icons.view_agenda_outlined => LucideIcons.calendarDays,
  Icons.folder_copy_outlined => LucideIcons.folder,
  Icons.description_outlined => LucideIcons.fileText,
  Icons.note_alt_outlined => LucideIcons.notebookPen,
  Icons.web_stories_outlined => LucideIcons.panelsTopLeft,
  Icons.school_outlined => LucideIcons.graduationCap,
  Icons.badge_outlined => LucideIcons.contact,
  Icons.video_call_outlined => LucideIcons.video,
  Icons.inventory_2_outlined => LucideIcons.package,
  Icons.point_of_sale_outlined => LucideIcons.shoppingCart,
  Icons.storefront_outlined => LucideIcons.store,
  Icons.timer_outlined => LucideIcons.timer,
  Icons.tune_rounded => LucideIcons.settings,
  Icons.history_outlined ||
  Icons.history_rounded ||
  Icons.history => LucideIcons.history,
  Icons.home_outlined => LucideIcons.house,
  Icons.bar_chart_outlined => LucideIcons.chartColumn,
  Icons.pending_actions => LucideIcons.clipboardList,
  Icons.repeat_rounded => LucideIcons.repeat,
  Icons.auto_awesome_outlined => LucideIcons.sparkles,
  _ => icon,
};
