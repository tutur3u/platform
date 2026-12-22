import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/crm/crm_models.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/crm/view/contact_merge_sheet.dart';

import '../../../helpers/pump_app.dart';

void main() {
  testWidgets('a refused merge names the data and keeps the sheet open', (
    tester,
  ) async {
    await tester.pumpThemedHome(
      ContactMergeSheet(
        result: const CrmDuplicateDetectionResult(
          totalDuplicates: 1,
          clusters: [
            CrmDuplicateCluster(
              clusterId: 7,
              matchReason: 'email',
              suggestedTargetId: 'keep',
              users: [
                CrmDuplicateUser(id: 'drop', isLinked: false, fullName: 'Ada'),
                CrmDuplicateUser(id: 'keep', isLinked: true, fullName: 'Ada L'),
              ],
            ),
          ],
        ),
        onMerge: (sourceId, targetId) async => throw const ApiException(
          message: 'Refused',
          statusCode: 409,
          code: 'CONTACT_MERGE_BLOCKED:bank_accounts,tutoring_sessions',
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('contact-merge-7')));
    await tester.pumpAndSettle();
    expect(
      find.textContaining('bank account, tutoring sessions'),
      findsOneWidget,
    );
    expect(find.byType(ContactMergeSheet), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
