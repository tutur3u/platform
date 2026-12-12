import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/l10n/l10n.dart';

enum LibraryKind {
  chat(LucideIcons.messagesSquare),
  drive(LucideIcons.hardDrive),
  cms(LucideIcons.newspaper),
  education(LucideIcons.graduationCap),
  meet(LucideIcons.video);

  const LibraryKind(this.icon);
  final IconData icon;

  String nameFor(AppLocalizations l) => switch (this) {
    chat => l.chatTitle,
    drive => l.driveTitle,
    cms => l.cmsTitleApp,
    education => l.educationTitle,
    meet => l.meetTitle,
  };

  String contentFor(AppLocalizations l) => switch (this) {
    chat => l.guestDrafts,
    drive => l.guestTextFiles,
    cms => l.guestArticles,
    education => l.guestLessons,
    meet => l.guestMeetings,
  };

  String titleFor(AppLocalizations l) => switch (this) {
    chat => l.guestConversation,
    drive => l.guestFilename,
    _ => l.guestTitle,
  };

  String? groupFor(AppLocalizations l) => switch (this) {
    chat => null,
    drive => l.driveFolderLabel,
    cms => l.cmsSlug,
    education => l.educationCourseNameLabel,
    meet => l.guestParticipants,
  };
}
