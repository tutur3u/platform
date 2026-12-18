import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/auth/widgets/auth_google_button.dart';
import 'package:mobile/l10n/l10n.dart';

import '../../../helpers/helpers.dart';

void main() {
  Future<void> pump(WidgetTester tester, {VoidCallback? onApple}) async {
    await tester.pumpApp(
      Scaffold(
        body: SizedBox(
          width: 360,
          child: AuthSocialButtons(
            isLoading: false,
            onGooglePressed: () {},
            onApplePressed: onApple ?? () {},
            onGithubPressed: () {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('iOS shows full-width Apple above full-width Google', (
    tester,
  ) async {
    var applePressed = 0;
    await pump(tester, onApple: () => applePressed++);

    final apple = find.byKey(const ValueKey('auth-provider-apple'));
    final google = find.byKey(const ValueKey('auth-provider-google'));
    expect(apple, findsOneWidget);
    expect(google, findsOneWidget);
    expect(find.text('Continue with Apple'), findsOneWidget);
    expect(find.text('Continue with Google'), findsOneWidget);

    final appleRect = tester.getRect(apple);
    final googleRect = tester.getRect(google);
    expect(appleRect.width, googleRect.width);
    expect(appleRect.height, googleRect.height);
    expect(appleRect.width, 360);
    expect(appleRect.bottom, lessThanOrEqualTo(googleRect.top));

    await tester.tap(find.text('Continue with Apple'));
    expect(applePressed, 1);
  }, variant: TargetPlatformVariant.only(TargetPlatform.iOS));

  testWidgets('Android has no Apple button', (tester) async {
    await pump(tester);
    expect(find.byKey(const ValueKey('auth-provider-apple')), findsNothing);
    expect(find.text('Continue with Apple'), findsNothing);
    expect(find.text('Continue with Google'), findsOneWidget);
  }, variant: TargetPlatformVariant.only(TargetPlatform.android));

  test('provider labels are translated in English and Vietnamese', () {
    final en = lookupAppLocalizations(const Locale('en'));
    final vi = lookupAppLocalizations(const Locale('vi'));
    expect(en.authContinueWithApple, 'Continue with Apple');
    expect(vi.authContinueWithApple, 'Tiếp tục với Apple');
    expect(en.authContinueWithGoogle, 'Continue with Google');
    expect(vi.authContinueWithGoogle, 'Tiếp tục với Google');
  });

  test('Apple sign-in is offered only on iOS', () {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    expect(authAppleSignInAvailable, isTrue);
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    expect(authAppleSignInAvailable, isFalse);
    debugDefaultTargetPlatformOverride = null;
  });
}
