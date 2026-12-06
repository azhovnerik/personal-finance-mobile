import { useFinancialAccess } from "../../subscriptions/FinancialAccessProvider";
import { localizeSystemMessage, translate } from "../../../localization";
import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, DateInput, Input, Select, Text, colors, spacing } from "../../../shared/ui";
import { mockTransactions, mockUser } from "../../../shared/mocks";
import { useAccounts } from "../../accounts/useAccounts";
import {
  Account,
  Category,
  CategoryType,
  CurrencyCode,
  TransactionDirection,
  TransactionDto,
  TransactionType,
} from "../../../shared/api/dto";
import client from "../../../shared/lib/api/client";
import { notifyTransactionsChanged } from "../../../shared/lib/events/transactions";
import { getToken } from "../../../storage/auth";
import { useUnauthorizedRedirect } from "../../auth/useUnauthorizedRedirect";

import { AmountKeypad } from "../components/AmountKeypad";
import { CategoryPickerField } from "../../categories/components/CategoryPickerField";

type CreateTransactionModalProps = {
  visible: boolean;
  onClose: () => void;
};

type TransactionFormState = {
  amount: string;
  categoryId: string | null;
  note: string;
  date: string;
  accountId: string | null;
};

const toYmd = (d: Date) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatDateTime = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");

  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
};

const toBackendDateTime = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  const now = new Date();
  const localDate = new Date(
    year,
    month - 1,
    day,
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
  );

  return formatDateTime(localDate);
};

const getInitialFormState = (accountId: string | null = null): TransactionFormState => ({
  amount: "0",
  categoryId: null,
  note: "",
  date: toYmd(new Date()),
  accountId,
});

const getApiErrorMessage = (apiError: unknown, fallback: string) => {
  if (apiError && typeof apiError === "object" && "message" in apiError) {
    const message = (apiError as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return localizeSystemMessage(message, fallback);
    }
  }

  return fallback;
};

const toCategory = (category: Category): Category => ({
  id: category.id,
  name: category.name,
  type: category.type,
  disabled: category.disabled,
  icon: category.icon ?? null,
});

const toAccount = (
  account:
    | TransactionDto["account"]
    | { id?: string; name: string; type: Account["type"]; currency?: Account["currency"] | null }
    | null
    | undefined,
): Account | null => {
  if (!account?.id) {
    return null;
  }
  return {
    id: account.id,
    name: account.name,
    type: account.type,
    currency: account.currency ?? null,
  };
};

export const CreateTransactionModal = ({ visible, onClose }: CreateTransactionModalProps) => {
  const { allowWrite } = useFinancialAccess();
  const handleUnauthorized = useUnauthorizedRedirect();
  const insets = useSafeAreaInsets();
  const [formState, setFormState] = useState<TransactionFormState>(() => getInitialFormState());
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const useMocks = __DEV__ && process.env.EXPO_PUBLIC_USE_MOCKS === "true";

  const { accounts, refresh: refreshAccounts } = useAccounts();

  const accountOptions = useMemo(
    () =>
      accounts
        .filter((account) => Boolean(account.id))
        .map((account) => ({ value: account.id!, label: account.name })),
    [accounts],
  );

  const defaultAccountId = useMemo(
    () => accounts.find((account) => account.defaultAccount && account.id)?.id ?? null,
    [accounts],
  );

  const selectedAccount = useMemo(
    () => toAccount(accounts.find((account) => account.id === formState.accountId)),
    [accounts, formState.accountId],
  );

  useEffect(() => {
    if (!visible || !defaultAccountId) {
      return;
    }

    setFormState((prev) => (prev.accountId ? prev : { ...prev, accountId: defaultAccountId }));
  }, [defaultAccountId, visible]);

  const updateAmount = (value: string) => {
    setFormState((prev) => ({ ...prev, amount: value }));
  };

  const handleCategorySelect = (categoryId: string) => {
    setFormState((prev) => ({ ...prev, categoryId }));
  };

  const resetForm = () => {
    setFormState(getInitialFormState(defaultAccountId));
    setSelectedCategory(null);
    setErrorMessage(null);
  };

  const directionForCategoryType = (type: CategoryType): TransactionDirection =>
    type === "INCOME" ? "INCREASE" : "DECREASE";

  const transactionTypeForCategoryType = (type: CategoryType): TransactionType =>
    type === "INCOME" ? "INCOME" : "EXPENSE";

  const generateId = () => {
    if (globalThis.crypto?.randomUUID) {
      return globalThis.crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random()}`;
  };

  const handleSave = async () => {
    if (!allowWrite()) { onClose(); return; }
    if (isSaving) {
      return;
    }

    setErrorMessage(null);

    if (!formState.categoryId || !formState.accountId) {
      setErrorMessage(translate("Select a category and an account."));
      return;
    }

    if (!selectedCategory || selectedCategory.disabled) {
      setErrorMessage(translate("Category unavailable."));
      return;
    }

    const normalizedAmount = formState.amount.replace(",", ".");
    const amountValue = Number(normalizedAmount);
    if (!Number.isFinite(amountValue) || amountValue <= 0) {
      setErrorMessage(translate("Enter a valid amount."));
      return;
    }

    const direction = directionForCategoryType(selectedCategory.type);
    const type = transactionTypeForCategoryType(selectedCategory.type);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
    const comment = formState.note.trim();

    if (useMocks) {
      if (!selectedAccount) {
        setErrorMessage(translate("Account unavailable."));
        return;
      }
      const currency: CurrencyCode = selectedAccount.currency ?? mockUser.baseCurrency ?? "UAH";
      const mockTransaction: TransactionDto = {
        id: generateId(),
        date: formState.date,
        category: selectedCategory,
        account: selectedAccount,
        direction,
        type,
        amount: amountValue,
        amountInBase: amountValue,
        currency,
        comment: comment.length > 0 ? comment : null,
      };
      mockTransactions.unshift(mockTransaction);
      notifyTransactionsChanged();
      resetForm();
      onClose();
      return;
    }

    setIsSaving(true);
    try {
      const currentAccounts = await refreshAccounts();
      const currentAccount = toAccount(currentAccounts.find((account) => account.id === formState.accountId));
      if (!currentAccount) {
        const nextAccountId = currentAccounts.find((account) => account.defaultAccount && account.id)?.id ?? null;
        setFormState((prev) => ({ ...prev, accountId: nextAccountId }));
        setErrorMessage(translate("Account unavailable."));
        return;
      }

      const token = await getToken();
      if (!token) {
        await handleUnauthorized();
        setErrorMessage(translate("Your session has expired. Sign in again."));
        return;
      }

      const payload = {
        date: toBackendDateTime(formState.date),
        timezone,
        categoryId: formState.categoryId,
        accountId: formState.accountId,
        direction,
        type,
        changeBalanceId: null,
        amount: amountValue,
        amountInBase: amountValue,
        currency: currentAccount.currency ?? mockUser.baseCurrency ?? "UAH",
        comment: comment.length > 0 ? comment : undefined,
        transfer: null,
      };

      const { data, error: apiError, response } = await client.POST("/api/v2/transactions" as any, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: payload,
      });

      if (response.status === 401) {
        await handleUnauthorized();
        setErrorMessage(translate("Your session has expired. Sign in again."));
        return;
      }

      if (apiError || !data) {
        setErrorMessage(getApiErrorMessage(apiError, translate("Unable to save the transaction.")));
        return;
      }

      notifyTransactionsChanged();
      resetForm();
      onClose();
    } catch {
      setErrorMessage(translate("Unable to save the transaction."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <View style={styles.modalContainer}>
        <View style={[styles.modalHeader, { paddingTop: insets.top + spacing.sm }]}>
          <Pressable onPress={onClose}>
            <Text style={styles.modalAction}>{translate("Cancel")}</Text>
          </Pressable>
          <Text variant="subtitle">{translate("Add transaction")}</Text>
          <View style={styles.modalActionSpacer} />
        </View>
        <ScrollView
          contentContainerStyle={styles.modalContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
        >
          <View style={styles.amountRow}>
            <View style={styles.currencyBadge}>
              <Text style={styles.currencyText}>{selectedAccount?.currency ?? mockUser.baseCurrency ?? "UAH"}</Text>
            </View>
            <View style={styles.amountInput}>
              <Text variant="caption">{translate("Amount")}</Text>
              <Input keyboardType="numeric" value={formState.amount} onChangeText={updateAmount} />
            </View>
          </View>

          <CategoryPickerField
            value={formState.categoryId}
            onChange={handleCategorySelect}
            onResolvedCategoryChange={(category) => setSelectedCategory(category ? toCategory(category) : null)}
            defaultType="EXPENSES"
            placeholder={translate("Select a category")}
          />

          <Input
            placeholder={translate("Note")}
            value={formState.note}
            onChangeText={(value) => setFormState((prev) => ({ ...prev, note: value }))}
          />

          <DateInput
            placeholder={translate("Date")}
            value={formState.date}
            onChange={(value) => setFormState((prev) => ({ ...prev, date: value }))}
          />

          <Select
            placeholder={translate("Account")}
            value={formState.accountId}
            options={accountOptions}
            onChange={(value) => setFormState((prev) => ({ ...prev, accountId: value }))}
          />

          <Pressable style={styles.detailsToggle}>
            <Text style={styles.detailsText}>{translate("Add details")}</Text>
          </Pressable>
        </ScrollView>

        <View style={styles.modalFooter}>
          {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
          <Button
            title={isSaving ? translate("Saving...") : translate("Save")}
            size="lg"
            disabled={isSaving}
            onPress={handleSave}
            style={isSaving ? styles.buttonDisabled : undefined}
          />
        </View>

        <AmountKeypad value={formState.amount} onChange={updateAmount} onDone={onClose} />
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    backgroundColor: colors.surfaceMuted,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.card,
  },
  modalAction: {
    color: colors.textSecondary,
    fontWeight: "600",
  },
  modalActionSpacer: {
    width: 60,
  },
  modalContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  currencyBadge: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.card,
  },
  currencyText: {
    fontWeight: "600",
  },
  amountInput: {
    flex: 1,
    gap: spacing.xs,
  },
  detailsToggle: {
    alignItems: "center",
    paddingVertical: spacing.sm,
  },
  detailsText: {
    color: "#2ecc71",
    fontWeight: "600",
  },
  modalFooter: {
    padding: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
    gap: spacing.sm,
  },
  errorText: {
    color: colors.danger,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
});
