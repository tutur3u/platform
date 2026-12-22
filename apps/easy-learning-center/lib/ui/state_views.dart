import 'package:easy_learning_center/data/parent_api.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:material_ui/material_ui.dart';

String failureMessage(AppStrings s, ApiFailure? failure) => switch (failure) {
  ApiFailure.offline => s.t('offline'),
  ApiFailure.unauthenticated => s.t('sessionExpired'),
  ApiFailure.forbidden => s.t('forbidden'),
  ApiFailure.notFound => s.t('notFound'),
  ApiFailure.rateLimited => s.t('rateLimited'),
  ApiFailure.invalidRequest => s.t('invalidRequest'),
  ApiFailure.unavailable => s.t('unavailable'),
  ApiFailure.malformed || null => s.t('loadFailed'),
};

/// Centered message with an icon and an optional action, scrollable so
/// pull-to-refresh and large text keep working.
class MessageView extends StatelessWidget {
  const MessageView({
    required this.icon,
    required this.title,
    this.body,
    this.actionLabel,
    this.onAction,
    this.onSignOut,
    super.key,
  });

  final IconData icon;
  final String title;
  final String? body;
  final String? actionLabel;
  final VoidCallback? onAction;
  final VoidCallback? onSignOut;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return LayoutBuilder(
      builder: (context, constraints) => SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: constraints.maxHeight - 48),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              ExcludeSemantics(
                child: Icon(icon, size: 48, color: theme.colorScheme.primary),
              ),
              const SizedBox(height: 16),
              Text(
                title,
                textAlign: TextAlign.center,
                style: theme.textTheme.titleMedium,
              ),
              if (body != null) ...[
                const SizedBox(height: 8),
                Text(
                  body!,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyMedium,
                ),
              ],
              if (actionLabel != null && onAction != null) ...[
                const SizedBox(height: 20),
                OutlinedButton.icon(
                  onPressed: onAction,
                  icon: const Icon(Icons.refresh),
                  label: Text(actionLabel!),
                ),
              ],
              if (onSignOut != null)
                TextButton(
                  onPressed: onSignOut,
                  child: Text(AppStrings.of(context).t('signOut')),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class ErrorView extends StatelessWidget {
  const ErrorView({
    required this.failure,
    required this.onRetry,
    required this.onSignOut,
    super.key,
  });

  final ApiFailure? failure;
  final VoidCallback onRetry;
  final VoidCallback onSignOut;

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    final accessIssue =
        failure == ApiFailure.forbidden || failure == ApiFailure.invalidRequest;
    return MessageView(
      body: accessIssue ? s.t('retryAccess') : null,
      onSignOut: accessIssue ? onSignOut : null,
      icon: failure == ApiFailure.offline
          ? Icons.cloud_off_outlined
          : Icons.error_outline,
      title: failureMessage(s, failure),
      actionLabel: s.t('retry'),
      onAction: onRetry,
    );
  }
}

/// Fixed-geometry placeholder rows for a cold load.
class SkeletonList extends StatelessWidget {
  const SkeletonList({super.key});

  @override
  Widget build(BuildContext context) {
    final color = Theme.of(context).colorScheme.surfaceContainerHighest;
    return Semantics(
      label: MaterialLocalizations.of(context).refreshIndicatorSemanticLabel,
      child: ListView.separated(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(16),
        itemCount: 4,
        separatorBuilder: (_, _) => const SizedBox(height: 12),
        itemBuilder: (_, _) => Container(
          height: 84,
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(12),
          ),
        ),
      ),
    );
  }
}
