import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/models/finance/category.dart';
import 'package:mobile/data/models/finance/wallet.dart';
import 'package:mobile/data/models/inventory/inventory_checkout_defaults.dart';
import 'package:mobile/data/models/inventory/inventory_models.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/data/repositories/inventory_repository.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/inventory/controllers/inventory_season_pricing_controller.dart';
import 'package:mobile/features/inventory/view/inventory_checkout_page.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/helpers.dart';
import '../season_pricing/sale_journal_fixture.dart';

class _Workspace extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

class _Inventory extends InventoryRepository {
  @override
  Future<InventoryCheckoutDefaults> getCheckoutDefaults(String wsId) async =>
      const InventoryCheckoutDefaults();

  @override
  Future<List<InventorySalesPeriod>> getCheckoutSalesPeriods(
    String wsId,
  ) async => const [];

  @override
  Future<List<InventoryProduct>> getProductOptions(
    String wsId, {
    bool forceRefresh = false,
  }) async => const [
    InventoryProduct(
      id: 'product',
      name: 'Test product',
      categoryId: 'product-category',
      ownerId: 'owner',
      wsId: 'ws',
      financeCategoryId: 'category',
      inventory: [
        InventoryStockEntry(
          unitId: 'unit',
          warehouseId: 'warehouse',
          amount: 10,
          minAmount: 0,
          price: 3,
          unitName: 'Each',
          warehouseName: 'Main',
        ),
      ],
    ),
  ];

  @override
  Future<InventorySaleDetail> updateSale({
    required String wsId,
    required String saleId,
    String? notice,
    String? note,
    String? walletId,
    String? categoryId,
    List<Map<String, dynamic>>? products,
    InventorySaleDetail? previous,
  }) async => throw const ApiException(
    message: 'server message',
    statusCode: 409,
    code: 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED',
  );
}

class _Finance extends FinanceRepository {
  @override
  Future<List<Wallet>> getWallets(String wsId) async => const [
    Wallet(id: 'wallet', name: 'Wallet', currency: 'USD'),
  ];

  @override
  Future<List<TransactionCategory>> getCategories(String wsId) async => const [
    TransactionCategory(id: 'category', name: 'Sales', isExpense: false),
  ];
}

class _Settings extends SettingsRepository {
  @override
  Future<String?> getLastIncomeCategory(String wsId) async => null;
}

void main() {
  testWidgets('a sale names the refused currency in the language of the app', (
    tester,
  ) async {
    tester.view
      ..devicePixelRatio = 1
      ..physicalSize = const Size(768, 1600);
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    const state = WorkspaceState(
      currentWorkspace: Workspace(id: 'ws', name: 'Workspace'),
    );
    final workspace = _Workspace();
    when(() => workspace.state).thenReturn(state);
    whenListen(
      workspace,
      const Stream<WorkspaceState>.empty(),
      initialState: state,
    );

    final controller = InventorySeasonPricingController(
      journal: MemorySaleStore().journal,
      fetch: (_, _) async => throw StateError('No season is involved'),
      send: (_, _) async => throw StateError('No season is involved'),
      isOnline: () async => true,
    );
    addTearDown(controller.dispose);

    await tester.pumpApp(
      BlocProvider<WorkspaceCubit>.value(
        value: workspace,
        child: InventoryCheckoutPage(
          sale: const InventorySaleDetail(
            id: 'sale',
            paidAmount: 3,
            itemsCount: 1,
            totalQuantity: 1,
            owners: [],
            source: 'finance_invoice',
            walletId: 'wallet',
            categoryId: 'category',
            lines: [
              InventorySaleLine(
                productId: 'product',
                productName: 'Test product',
                quantity: 1,
                price: 3,
                unitId: 'unit',
                warehouseId: 'warehouse',
              ),
            ],
          ),
          inventoryRepository: _Inventory(),
          financeRepository: _Finance(),
          settingsRepository: _Settings(),
          seasonController: controller,
          actorId: () => 'actor',
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cart'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save sale'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(
      find.textContaining('An invoice keeps its currency'),
      findsOneWidget,
    );
    expect(find.text('server message'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.drainShadToastTimers();
  });
}
