import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/responsive/responsive_padding.dart';

void main() {
  group('AppLayout tokens', () {
    test('gutters match the web page padding: 16 on phones, 24 wider', () {
      expect(AppLayout.gutter(DeviceClass.compact), 16);
      expect(AppLayout.gutter(DeviceClass.medium), 24);
      expect(AppLayout.gutter(DeviceClass.expanded), 24);
    });

    test('spacing keeps one scale at every window width', () {
      for (final deviceClass in DeviceClass.values) {
        expect(AppLayout.spacingScale(deviceClass), 1);
      }
    });

    test('compact pages never constrain width', () {
      for (final kind in AppPageKind.values) {
        expect(AppLayout.maxContentWidth(kind, DeviceClass.compact), isNull);
      }
    });

    test('page kinds order from narrow form to wide root canvas', () {
      for (final deviceClass in [DeviceClass.medium, DeviceClass.expanded]) {
        final form = AppLayout.maxContentWidth(AppPageKind.form, deviceClass)!;
        final reading = AppLayout.maxContentWidth(
          AppPageKind.reading,
          deviceClass,
        )!;
        final detail = AppLayout.maxContentWidth(
          AppPageKind.detail,
          deviceClass,
        )!;
        final root = AppLayout.maxContentWidth(AppPageKind.root, deviceClass)!;
        expect(form, lessThan(reading));
        expect(form, lessThan(detail));
        expect(reading, lessThan(root));
        expect(detail, lessThan(root));
      }
    });

    test('desktop max widths allow laptop layouts and cap wide canvases', () {
      double? maxWidth(AppPageKind kind) =>
          AppLayout.maxContentWidth(kind, DeviceClass.expanded);
      expect(maxWidth(AppPageKind.root), 1680);
      expect(maxWidth(AppPageKind.detail), 1120);
      expect(maxWidth(AppPageKind.form), 528);
      expect(maxWidth(AppPageKind.reading), 768);
    });

    test('row divider inset aligns with the row text', () {
      expect(
        AppLayout.rowDividerInset,
        AppLayout.rowHorizontalPadding +
            AppLayout.rowLeadingSize +
            AppLayout.rowLeadingGap,
      );
      expect(AppLayout.rowCompactMinHeight, greaterThanOrEqualTo(48));
    });

    test('the rail starts at the web md breakpoint', () {
      expect(AppLayout.navigationRailMinWidth, 768);
    });
  });

  group('ResponsivePadding derives from AppLayout', () {
    for (final deviceClass in DeviceClass.values) {
      test('$deviceClass', () {
        expect(
          ResponsivePadding.horizontal(deviceClass),
          AppLayout.gutter(deviceClass),
        );
        expect(
          ResponsivePadding.maxContentWidth(deviceClass),
          AppLayout.maxContentWidth(AppPageKind.detail, deviceClass),
        );
        expect(
          ResponsivePadding.rootContentWidth(deviceClass),
          AppLayout.maxContentWidth(AppPageKind.root, deviceClass),
        );
        expect(
          ResponsivePadding.maxFormWidth(deviceClass),
          AppLayout.maxContentWidth(AppPageKind.form, deviceClass) ??
              double.infinity,
        );
      });
    }

    test('medium page caps and compact form behavior are preserved', () {
      expect(ResponsivePadding.maxContentWidth(DeviceClass.medium), 600);
      expect(ResponsivePadding.rootContentWidth(DeviceClass.medium), 1120);
      expect(
        ResponsivePadding.maxFormWidth(DeviceClass.compact),
        double.infinity,
      );
      expect(ResponsivePadding.maxFormWidth(DeviceClass.medium), 480);
    });
  });

  group('AppPageInsets.resolve', () {
    test('compact uses the 16dp gutter at full width', () {
      final insets = AppPageInsets.resolve(width: 390);
      expect(insets.left, 16);
      expect(insets.right, 16);
      expect(insets.top, AppLayout.pageTop);
    });

    test('medium centres detail content at 600dp', () {
      final insets = AppPageInsets.resolve(width: 700);
      expect(insets.left, 24 + 50);
      expect(insets.right, 24 + 50);
      expect(700 - insets.horizontal, 600 - 48);
    });

    test('expanded root pages keep gutters until 1680dp', () {
      expect(
        AppPageInsets.resolve(width: 1200, kind: AppPageKind.root).left,
        24,
      );
      expect(
        AppPageInsets.resolve(width: 1680, kind: AppPageKind.root).left,
        24,
      );
      final wide = AppPageInsets.resolve(width: 1800, kind: AppPageKind.root);
      expect(wide.left, 24 + 60);
    });

    test('expanded forms and reading surfaces center the intended width', () {
      const width = 1440.0;
      final form = AppPageInsets.resolve(width: width, kind: AppPageKind.form);
      final reading = AppPageInsets.resolve(
        width: width,
        kind: AppPageKind.reading,
      );
      expect(form.left, form.right);
      expect(width - form.horizontal, 480);
      expect(reading.left, reading.right);
      expect(width - reading.horizontal, 720);
    });

    test('safe areas apply inside the gutter without double counting', () {
      final notch = AppPageInsets.resolve(
        width: 390,
        safeArea: const EdgeInsets.only(left: 44),
      );
      expect(notch.left, 16 + 44);
      expect(notch.right, 16);
      final centred = AppPageInsets.resolve(
        width: 1200,
        safeArea: const EdgeInsets.only(left: 24),
      );
      expect(centred.left, 24 + 40);
    });

    test('full-bleed drops gutters but keeps safe areas and bottom', () {
      final insets = AppPageInsets.resolve(
        width: 1200,
        fullBleed: true,
        top: 0,
        bottom: 90,
        safeArea: const EdgeInsets.only(left: 10, right: 20),
      );
      expect(insets, const EdgeInsets.fromLTRB(10, 0, 20, 90));
    });
  });
}
