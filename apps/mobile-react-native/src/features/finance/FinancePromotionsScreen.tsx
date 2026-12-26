import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Dialog,
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { FinanceHeaderActions } from './FinanceDialogs';
import {
  formatPromotionDiscount,
  isPromotionUsedUp,
  promotionUsageRatio,
  resolvePromotionErrorMessage,
} from './promotionLogic';
import { PromotionFormSheet } from './PromotionFormSheet';
import type {
  FinancePromotionRecord,
  PromotionSavePayload,
} from './promotionTypes';

export interface FinancePromotionsScreenProps {
  /** Required account + workspace scope key; closes sheets and clears state on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  currency: string;
  promotions: readonly FinancePromotionRecord[];
  showAmounts?: boolean;
  /** Mirrors Flutter `create_inventory` permission. */
  canCreatePromotion?: boolean;
  /** Mirrors Flutter `update_inventory` permission. */
  canUpdatePromotion?: boolean;
  /** Mirrors Flutter `delete_inventory` permission. */
  canDeletePromotion?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onToggleAmounts?: () => void;
  onSavePromotion?: (payload: PromotionSavePayload) => void | Promise<void>;
  onDeletePromotion?: (promotionId: string) => void | Promise<void>;
  describeError?: (error: unknown) => string | null | undefined;
  onRetry?: () => void;
  onBack?: () => void;
}

export function FinancePromotionsScreen(props: FinancePromotionsScreenProps) {
  return <FinancePromotionsScreenBody key={props.scopeKey} {...props} />;
}

function FinancePromotionsScreenBody({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  currency,
  promotions,
  showAmounts = false,
  canCreatePromotion = false,
  canUpdatePromotion = false,
  canDeletePromotion = false,
  refreshing = false,
  onRefresh,
  onToggleAmounts,
  onSavePromotion,
  onDeletePromotion,
  describeError,
  onRetry,
  onBack,
}: FinancePromotionsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSnapshot, setEditingSnapshot] =
    useState<FinancePromotionRecord | null>(null);
  const [deletingPromotion, setDeletingPromotion] =
    useState<FinancePromotionRecord | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);

  useEffect(() => {
    return () => {
      scopeEpochRef.current += 1;
    };
  }, []);

  const isNoPermission = status === 'no-permission';
  const canCreate =
    !isNoPermission && canCreatePromotion && Boolean(onSavePromotion);
  const canUpdate =
    !isNoPermission && canUpdatePromotion && Boolean(onSavePromotion);
  const canDelete =
    !isNoPermission && canDeletePromotion && Boolean(onDeletePromotion);

  useEffect(() => {
    if (isNoPermission) {
      setSheetOpen(false);
      setDeletingPromotion(null);
      return;
    }
    if (sheetOpen) {
      if (editingId === null && !canCreate) setSheetOpen(false);
      if (editingId !== null && !canUpdate) setSheetOpen(false);
    }
    if (deletingPromotion !== null && !canDelete) {
      setDeletingPromotion(null);
    }
  }, [
    isNoPermission,
    sheetOpen,
    editingId,
    canCreate,
    canUpdate,
    deletingPromotion,
    canDelete,
  ]);

  const editingPromotion = useMemo(
    () =>
      editingId
        ? (promotions.find((p) => p.id === editingId) ?? editingSnapshot)
        : null,
    [promotions, editingId, editingSnapshot]
  );

  const deleteLock = useSubmitLock();

  const openCreate = () => {
    if (!canCreate) return;
    setActionError(null);
    setEditingId(null);
    setEditingSnapshot(null);
    setSheetOpen(true);
  };

  const openEdit = (promotion: FinancePromotionRecord) => {
    if (!canUpdate) return;
    setActionError(null);
    setEditingId(promotion.id);
    setEditingSnapshot(promotion);
    setSheetOpen(true);
  };

  const handleConfirmDelete = () => {
    if (!canDelete || !onDeletePromotion || !deletingPromotion) return;
    const id = deletingPromotion.id;
    const epoch = scopeEpochRef.current;
    setActionError(null);
    deleteLock.run(async () => {
      try {
        await onDeletePromotion(id);
        if (scopeEpochRef.current === epoch) {
          setDeletingPromotion(null);
          setSheetOpen(false);
          setEditingId(null);
          setEditingSnapshot(null);
        }
      } catch (err: unknown) {
        if (scopeEpochRef.current === epoch) {
          setDeletingPromotion(null);
          setActionError(
            resolvePromotionErrorMessage(
              err,
              describeError,
              m.commonSomethingWentWrong
            )
          );
        }
      }
    });
  };

  return (
    <Screen
      testID="finance-promotions-screen"
      title={m.financePromotions}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <FinanceHeaderActions
            locale={locale}
            showAmounts={showAmounts}
            canCreate={canCreate}
            createLabel={m.financePromotionNew}
            createTestID="finance-promotions-create"
            toggleTestID="finance-promotions-toggle-amounts"
            onToggleAmounts={onToggleAmounts}
            onCreate={openCreate}
          />
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={promotions.length > 0}
        errorBanner={errorBanner}
        emptyIcon="pricetag-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? openCreate : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financePromotionsEmpty,
          emptyDescription: m.financePromotionsEmptyBody,
          emptyActionLabel: canCreate ? m.financePromotionNew : undefined,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        <ScrollView
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={theme.colors.primary}
              />
            ) : undefined
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          }}
        >
          {actionError ? (
            <Banner
              testID="finance-promotions-action-error"
              tone="error"
              title={actionError}
            />
          ) : null}

          {promotions.length === 0 ? (
            <EmptyState
              testID="finance-promotions-empty"
              icon="pricetag-outline"
              tone="blue"
              title={m.financePromotionsEmpty}
              description={m.financePromotionsEmptyBody}
              actionLabel={canCreate ? m.financePromotionNew : undefined}
              onAction={canCreate ? openCreate : undefined}
            />
          ) : (
            <Section>
              {promotions.map((promotion, index) => {
                const usedUp = isPromotionUsedUp(promotion);
                const usageLabel =
                  promotion.maxUses === null
                    ? formatMessage(
                        m.financePromotionUsesUnlimited,
                        { used: promotion.currentUses },
                        locale
                      )
                    : formatMessage(
                        m.financePromotionUses,
                        {
                          used: promotion.currentUses,
                          max: promotion.maxUses,
                        },
                        locale
                      );
                const discount = formatPromotionDiscount(promotion, currency, {
                  showAmounts,
                  hiddenLabel: m.financeHiddenAmount,
                  unreadableLabel: m.financeUnreadableAmount,
                });
                const ratio = promotionUsageRatio(promotion);
                const rowA11y = [
                  promotion.name,
                  promotion.code,
                  usageLabel,
                  discount.accessibilityLabel,
                  usedUp ? m.financePromotionUsedUp : null,
                ]
                  .filter(Boolean)
                  .join(', ');

                return (
                  <View key={promotion.id}>
                    <ListRow
                      testID={`finance-promotion-row-${promotion.id}`}
                      title={promotion.name}
                      subtitle={`${promotion.code} · ${usageLabel}`}
                      leadingIcon="pricetag-outline"
                      leadingTone={usedUp ? 'gray' : 'blue'}
                      divider={
                        promotion.maxUses === null &&
                        index < promotions.length - 1
                      }
                      accessibilityLabel={rowA11y}
                      onPress={
                        canUpdate ? () => openEdit(promotion) : undefined
                      }
                      trailing={
                        <View
                          style={[styles.trailing, { gap: theme.space['1'] }]}
                        >
                          <Text
                            variant="numeric"
                            accessibilityLabel={discount.accessibilityLabel}
                          >
                            {discount.text}
                          </Text>
                          {usedUp ? (
                            <Badge
                              testID={`finance-promotion-used-up-${promotion.id}`}
                              label={m.financePromotionUsedUp}
                              tone="orange"
                              calm
                            />
                          ) : null}
                        </View>
                      }
                    />
                    {promotion.maxUses !== null ? (
                      <View
                        style={[
                          styles.meterRow,
                          {
                            paddingHorizontal: theme.space['4'],
                            paddingBottom: theme.space['3'],
                            borderBottomWidth:
                              index < promotions.length - 1
                                ? StyleSheet.hairlineWidth
                                : 0,
                            borderBottomColor: theme.colors.border,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.meterTrack,
                            {
                              backgroundColor: theme.colors.surfaceSunken,
                              borderRadius: theme.radius.full,
                            },
                          ]}
                        >
                          <View
                            testID={`finance-promotion-meter-${promotion.id}`}
                            style={[
                              styles.meterFill,
                              {
                                width: `${Math.round(ratio * 100)}%`,
                                backgroundColor: usedUp
                                  ? theme.hues.orange.ink
                                  : theme.colors.primary,
                                borderRadius: theme.radius.full,
                              },
                            ]}
                          />
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Section>
          )}
        </ScrollView>
      </ScreenStateGate>

      <PromotionFormSheet
        scopeKey={scopeKey}
        visible={sheetOpen}
        locale={locale}
        currency={currency}
        promotion={editingPromotion}
        showAmounts={showAmounts}
        canDelete={canDelete}
        onSave={onSavePromotion}
        onRequestDelete={(target) => {
          if (!canDelete) return;
          setSheetOpen(false);
          setDeletingPromotion(target);
        }}
        describeError={describeError}
        onClose={() => {
          setSheetOpen(false);
          setEditingId(null);
          setEditingSnapshot(null);
        }}
      />

      <Dialog
        visible={deletingPromotion !== null}
        title={formatMessage(
          m.financePromotionDeleteTitle,
          { name: deletingPromotion?.name ?? '' },
          locale
        )}
        description={m.financePromotionDeleteBody}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleteLock.isLocked) setDeletingPromotion(null);
        }}
        testID="finance-promotion-delete-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  trailing: {
    alignItems: 'flex-end',
  },
  meterRow: {
    width: '100%',
  },
  meterTrack: {
    height: 6,
    width: '100%',
    overflow: 'hidden',
  },
  meterFill: {
    height: 6,
  },
});
