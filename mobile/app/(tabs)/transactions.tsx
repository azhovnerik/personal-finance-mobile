import { translate } from "../../src/localization";
import { useLocalization } from "../../src/localization/LocalizationProvider";
import { AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useFocusEffect } from "@react-navigation/native";

import {Card, Chip, DateInput, ScreenContainer, Select, Text, colors, spacing} from "../../src/shared/ui";
import { mockUser } from "../../src/shared/mocks";
import { TransactionFilters, useTransactions } from "../../src/features/transactions/useTransactions";
import { useAccounts } from "../../src/features/accounts/useAccounts";
import { CategoryIcon } from "../../src/features/categories/components/CategoryIcon";
import { subscribeTransactionsChanged } from "../../src/shared/lib/events/transactions";

const toYmd = (d: Date) => {
    // локальная дата в YYYY-MM-DD без UTC-сдвига
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

const getDefaultPeriod = () => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return {
        startDate: toYmd(startOfMonth),
        endDate: toYmd(now), // “включительно” для UI — просто сегодня
    };
};

export default function TransactionsScreen() {
    useLocalization();
    const router = useRouter();
    const params = useLocalSearchParams<{ accountId?: string }>();
    const defaultPeriod = useMemo(() => getDefaultPeriod(), []);
    const baseCurrency = mockUser.baseCurrency ?? "UAH";
    const [filters, setFilters] = useState<TransactionFilters>({
        ...defaultPeriod,
        type: "ALL",
        accountId: null,
    });
    const { transactions } = useTransactions(filters);
    const defaultPeriodRef = useRef(defaultPeriod);

    // When the calendar day changes, roll forward only the dates the user has not edited.
    const syncDefaultPeriod = useCallback(() => {
        const previousDefault = defaultPeriodRef.current;
        const nextDefault = getDefaultPeriod();
        if (nextDefault.endDate === previousDefault.endDate) {
            return;
        }
        defaultPeriodRef.current = nextDefault;
        setFilters((prev) => {
            // A custom end date means a user-selected range: keep it whole so it can never become inverted.
            if (prev.endDate !== previousDefault.endDate) {
                return prev;
            }
            const startDate = prev.startDate === previousDefault.startDate ? nextDefault.startDate : prev.startDate;
            return { ...prev, startDate, endDate: nextDefault.endDate };
        });
    }, []);

    useFocusEffect(syncDefaultPeriod);

    useEffect(() => {
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active") {
                syncDefaultPeriod();
            }
        });
        return () => subscription.remove();
    }, [syncDefaultPeriod]);

    useEffect(() => subscribeTransactionsChanged(syncDefaultPeriod), [syncDefaultPeriod]);
    const { accounts } = useAccounts();

    useEffect(() => {
        if (params.accountId === undefined) {
            return;
        }
        setFilters((prev) => ({
            ...prev,
            accountId: params.accountId === "__all__" ? null : params.accountId,
        }));
    }, [params.accountId]);

    const typeOptions = [
        {value: "ALL", label: translate("All types")},
        {value: "INCOME", label: translate("Income")},
        {value: "EXPENSE", label: translate("Expense")},
    ];

    const selectedAccountLabel = useMemo(() => {
        if (!filters.accountId) {
            return translate("All accounts");
        }
        const selected = accounts.find((account) => account.id === filters.accountId);
        return selected?.name ?? translate("All accounts");
    }, [accounts, filters.accountId]);

    const periodLabel = useMemo(() => {
        if (filters.startDate && filters.endDate) {
            return `${filters.startDate} – ${filters.endDate}`;
        }
        if (filters.startDate) {
            return translate("From {{date}}", { date: filters.startDate });
        }
        if (filters.endDate) {
            return translate("Until {{date}}", { date: filters.endDate });
        }
        return translate("All time");
    }, [filters.endDate, filters.startDate]);

    const openEditScreen = (transaction: unknown) => {
        const payload = encodeURIComponent(JSON.stringify(transaction));
        router.push({ pathname: "/transactions/edit", params: { transaction: payload } });
    };

    const formatListDate = (value: string) => {
        const directMatch = value.match(/^(\d{4}-\d{2}-\d{2})/);
        if (directMatch) {
            return directMatch[1];
        }
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) {
            return value;
        }
        const year = parsed.getFullYear();
        const month = String(parsed.getMonth() + 1).padStart(2, "0");
        const day = String(parsed.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    };

    const getCategoryLabel = (transaction: unknown) => {
        const dto = transaction as {
            category?:
                | string
                | { name?: string | null; title?: string | null; label?: string | null }
                | null;
            categoryName?: string | null;
            categoryTitle?: string | null;
        };

        if (typeof dto.category === "string" && dto.category.trim().length > 0) {
            return dto.category;
        }

        if (dto.category && typeof dto.category === "object") {
            const nested = dto.category.name ?? dto.category.title ?? dto.category.label;
            if (nested && nested.trim().length > 0) {
                return nested;
            }
        }

        if (dto.categoryName && dto.categoryName.trim().length > 0) {
            return dto.categoryName;
        }

        if (dto.categoryTitle && dto.categoryTitle.trim().length > 0) {
            return dto.categoryTitle;
        }

        return translate("Uncategorized");
    };

    const getCategoryIcon = (transaction: unknown) => {
        const dto = transaction as {
            category?: string | { icon?: string | null } | null;
            categoryIcon?: string | null;
            icon?: string | null;
        };

        if (dto.category && typeof dto.category === "object" && dto.category.icon) {
            return dto.category.icon;
        }
        return dto.categoryIcon ?? dto.icon ?? null;
    };

    return (
        <ScreenContainer>
            <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
                <View style={styles.header}>
                    <View>
                        <Text variant="title">{translate("Transactions")}</Text>
                        <Text variant="caption">{translate("Period: {{period}}", { period: periodLabel })}</Text>
                    </View>
                    <Chip label={baseCurrency} isActive/>
                </View>

                <Card style={styles.filterCard}>
                    <View style={styles.filterRow}>
                        <DateInput
                            placeholder={translate("Start date")}
                            value={filters.startDate}
                            onChange={(value) => setFilters((prev) => ({...prev, startDate: value}))}
                        />
                        <DateInput
                            placeholder={translate("End date")}
                            value={filters.endDate}
                            onChange={(value) => setFilters((prev) => ({...prev, endDate: value}))}
                        />
                    </View>
                    <View style={styles.filterRow}>
                        <Select
                            placeholder={translate("Type")}
                            value={filters.type}
                            options={typeOptions}
                            onChange={(value) =>
                                setFilters((prev) => ({
                                    ...prev,
                                    type: value as TransactionFilters["type"],
                                }))
                            }
                        />
                        <Pressable
                            style={styles.accountFilterButton}
                            onPress={() =>
                                router.push({
                                    pathname: "/transactions/filter-account",
                                    params: { selectedAccountId: filters.accountId ?? "__all__" },
                                })
                            }
                        >
                            <Text numberOfLines={1} style={styles.accountFilterButtonText}>
                                {selectedAccountLabel}
                            </Text>
                        </Pressable>
                    </View>
                </Card>

                <View style={styles.list}>
                    {transactions.map((transaction) => (
                        <Card key={transaction.id} style={styles.transactionCard}>
                            <Pressable style={styles.transactionRow} onPress={() => openEditScreen(transaction)}>
                                <Text variant="caption" style={styles.dateText}>
                                    {formatListDate(transaction.date)}
                                </Text>
                                <View style={styles.categoryCell}>
                                    <View style={styles.categoryIcon}>
                                        <CategoryIcon name={getCategoryIcon(transaction)} size={28} />
                                    </View>
                                    <Text numberOfLines={1} style={styles.categoryText}>
                                        {getCategoryLabel(transaction)}
                                    </Text>
                                </View>
                                <Text
                                    numberOfLines={1}
                                    style={[
                                        styles.amountText,
                                        transaction.type === "INCOME" || transaction.direction === "INCREASE"
                                            ? styles.positiveValue
                                            : styles.negativeValue,
                                    ]}
                                >
                                    {transaction.amount} {transaction.currency ?? baseCurrency}
                                </Text>
                            </Pressable>
                        </Card>
                    ))}
                </View>
            </ScrollView>
        </ScreenContainer>
    );
}

const styles = StyleSheet.create({
    container: {
        paddingBottom: spacing.xl,
        gap: spacing.lg,
    },
    header: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        gap: spacing.sm,
    },
    filterCard: {
        gap: spacing.sm,
    },
    filterRow: {
        flexDirection: "row",
        gap: spacing.sm,
    },
    accountFilterButton: {
        flex: 1,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 8,
        backgroundColor: colors.surface,
        paddingHorizontal: spacing.md,
        justifyContent: "center",
    },
    accountFilterButtonText: {
        color: colors.textPrimary,
        fontSize: 14,
    },
    list: {
        gap: spacing.sm,
    },
    transactionCard: {
        paddingVertical: spacing.sm,
        paddingHorizontal: spacing.md,
    },
    transactionRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.sm,
    },
    dateText: {
        width: 88,
        color: colors.textSecondary,
    },
    categoryText: {
        flex: 1,
        minWidth: 0,
    },
    categoryCell: {
        flex: 1,
        minWidth: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.xs,
    },
    categoryIcon: {
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.surfaceMuted,
    },
    amountText: {
        marginLeft: spacing.xs,
        textAlign: "right",
        fontWeight: "600",
    },
    negativeValue: {
        color: colors.danger,
        fontWeight: "600",
    },
    positiveValue: {
        color: colors.success,
        fontWeight: "600",
    },
});
