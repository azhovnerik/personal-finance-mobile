import { useFinancialAccess } from "../../src/features/subscriptions/FinancialAccessProvider";
import { translate } from "../../src/localization";
import { useLocalization } from "../../src/localization/LocalizationProvider";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useFocusEffect } from "@react-navigation/native";
import { useQueryClient } from "@tanstack/react-query";
import Svg, { Circle } from "react-native-svg";

import { useDashboardSummary } from "../../src/features/dashboard/useDashboardSummary";
import { logout } from "../../src/features/auth/logout";
import { subscribeTransactionsChanged } from "../../src/shared/lib/events/transactions";
import { Button, Card, Chip, DateInput, ScreenContainer, Text, colors, spacing } from "../../src/shared/ui";
import { formatCurrency, formatDateRange } from "../../src/shared/utils/format";

const CHART_SIZE = 160;
const CHART_RADIUS = CHART_SIZE / 2;
const DONUT_STROKE_WIDTH = 44;
const DONUT_RADIUS = (CHART_SIZE - DONUT_STROKE_WIDTH) / 2;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

type PeriodPreset = "THIS_MONTH" | "LAST_30_DAYS" | "CUSTOM";

const CHART_COLORS = [
  colors.danger,
  colors.warning,
  colors.info,
  colors.success,
  colors.accent,
  colors.primary,
  "#9b51e0",
  "#14b8a6",
];

const toYmd = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const fromYmd = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};

const getThisMonthPeriod = (today: string) => {
  const now = fromYmd(today);
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return {
    startDate: toYmd(start),
    endDate: today,
  };
};

const getLast30DaysPeriod = (today: string) => {
  const start = fromYmd(today);
  start.setDate(start.getDate() - 29);
  return {
    startDate: toYmd(start),
    endDate: today,
  };
};

export default function DashboardScreen() {
  const { allowWrite } = useFinancialAccess();
  useLocalization();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>("THIS_MONTH");
  const [today, setToday] = useState(() => toYmd(new Date()));
  const [initialThisMonthPeriod] = useState(() => getThisMonthPeriod(today));
  const [customStartDate, setCustomStartDate] = useState(initialThisMonthPeriod.startDate);
  const [customEndDate, setCustomEndDate] = useState(initialThisMonthPeriod.endDate);
  const [breakdownType, setBreakdownType] = useState<"expenses" | "income">("expenses");

  const filters = useMemo(() => {
    if (periodPreset === "LAST_30_DAYS") {
      return getLast30DaysPeriod(today);
    }
    if (periodPreset === "CUSTOM") {
      return {
        startDate: customStartDate || null,
        endDate: customEndDate || null,
      };
    }
    return getThisMonthPeriod(today);
  }, [customEndDate, customStartDate, periodPreset, today]);

  const { summary, isLoading, isRefreshing, error, refresh } = useDashboardSummary(filters);

  // Rolls the period forward when the calendar day changes. Returns true when the active filters change,
  // because the new query key then triggers a fresh fetch by itself.
  const syncToday = useCallback(() => {
    const next = toYmd(new Date());
    if (next === today) {
      return false;
    }
    const previousDefault = getThisMonthPeriod(today);
    const nextDefault = getThisMonthPeriod(next);
    // Custom dates follow the day only while the user has not edited the end date, so the range never inverts.
    const rollCustom = customEndDate === previousDefault.endDate;
    setToday(next);
    if (rollCustom) {
      setCustomEndDate(nextDefault.endDate);
      if (customStartDate === previousDefault.startDate) {
        setCustomStartDate(nextDefault.startDate);
      }
    }
    return periodPreset !== "CUSTOM" || rollCustom;
  }, [customEndDate, customStartDate, periodPreset, today]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        syncToday();
      }
    });
    return () => subscription.remove();
  }, [syncToday]);

  useEffect(() => {
    return subscribeTransactionsChanged(() => {
      if (!syncToday()) {
        void refresh();
      }
    });
  }, [refresh, syncToday]);

  useFocusEffect(
    useCallback(() => {
      if (!syncToday()) {
        void refresh();
      }
    }, [refresh, syncToday]),
  );

  const breakdownList = useMemo(() => {
    if (!summary) {
      return [];
    }
    return breakdownType === "expenses" ? summary.expenseBreakdown : summary.incomeBreakdown;
  }, [breakdownType, summary]);

  const categorySegments = useMemo(() => {
    const total = breakdownList.reduce((sum, item) => sum + item.amount, 0);
    let currentAngle = 0;

    return breakdownList.map((item, index) => {
      const ratio = total > 0 ? item.amount / total : 0;
      const startAngle = currentAngle;
      const endAngle = currentAngle + ratio * 360;
      currentAngle = endAngle;

      return {
        ...item,
        color: CHART_COLORS[index % CHART_COLORS.length],
        startAngle,
        endAngle,
        ratio,
      };
    });
  }, [breakdownList]);

  const totalAmount = useMemo(() => {
    return breakdownList.reduce((sum, item) => sum + item.amount, 0);
  }, [breakdownList]);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } finally {
      queryClient.clear();
      router.replace("/login");
    }
  }, [queryClient, router]);

  const dateRangeLabel = useMemo(() => {
    if (!summary?.startDate || !summary?.endDate) {
      return translate("No period selected");
    }
    return formatDateRange(summary.startDate, summary.endDate);
  }, [summary?.endDate, summary?.startDate]);

  const baseCurrency = summary?.baseCurrency ?? "UAH";

  return (
    <ScreenContainer>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefreshing && !isLoading} onRefresh={() => void refresh()} />}
      >
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text variant="title">{translate("Dashboard")}</Text>
            <Text variant="caption">{translate("Period: {{period}}", { period: dateRangeLabel })}</Text>
          </View>
          <Button title={translate("Logout")} variant="outline" tone="danger" size="sm" onPress={handleLogout} />
        </View>

        <Card style={styles.filterCard}>
          <Text variant="subtitle">{translate("Analytics period")}</Text>
          <View style={styles.toggleRow}>
            <Chip label={translate("Month")} isActive={periodPreset === "THIS_MONTH"} onPress={() => setPeriodPreset("THIS_MONTH")} />
            <Chip
              label={translate("30 days")}
              isActive={periodPreset === "LAST_30_DAYS"}
              onPress={() => setPeriodPreset("LAST_30_DAYS")}
            />
            <Chip label={translate("Custom")} isActive={periodPreset === "CUSTOM"} onPress={() => setPeriodPreset("CUSTOM")} />
          </View>
          {periodPreset === "CUSTOM" ? (
            <View style={styles.customDateRow}>
              <DateInput value={customStartDate} placeholder={translate("Start date")} onChange={setCustomStartDate} />
              <DateInput value={customEndDate} placeholder={translate("End date")} onChange={setCustomEndDate} />
            </View>
          ) : null}
        </Card>

        {isLoading && !summary ? <Text variant="caption">{translate("Loading dashboard...")}</Text> : null}

        {!isLoading && error && !summary ? (
          <Card style={styles.sectionCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Button title={translate("Retry")} size="sm" onPress={() => void refresh()} />
          </Card>
        ) : null}

        {summary ? (
          <>
            <Card style={styles.chartCardWrapper}>
              <View style={styles.sectionHeader}>
                <Text variant="subtitle">{translate("Expenses and income")}</Text>
                <View style={styles.toggleRow}>
                  <Chip
                    label={translate("Expenses")}
                    isActive={breakdownType === "expenses"}
                    onPress={() => setBreakdownType("expenses")}
                  />
                  <Chip label={translate("Income")} isActive={breakdownType === "income"} onPress={() => setBreakdownType("income")} />
                </View>
              </View>
              <Text variant="caption">{translate("Segments show amounts by category.")}</Text>
              {categorySegments.length === 0 ? (
                <Text variant="caption">{translate("No data for the selected period.")}</Text>
              ) : (
                <View style={styles.pieRow}>
                  <View style={styles.pieChartWrapper}>
                    <Svg width={CHART_SIZE} height={CHART_SIZE} viewBox={`0 0 ${CHART_SIZE} ${CHART_SIZE}`}>
                      {categorySegments.map((segment) => (
                        <Circle
                          key={`${segment.categoryId}-${segment.name}`}
                          cx={CHART_RADIUS}
                          cy={CHART_RADIUS}
                          r={DONUT_RADIUS}
                          stroke={segment.color}
                          strokeWidth={DONUT_STROKE_WIDTH}
                          fill="none"
                          strokeDasharray={`${segment.ratio * DONUT_CIRCUMFERENCE} ${DONUT_CIRCUMFERENCE}`}
                          strokeDashoffset={-(segment.startAngle / 360) * DONUT_CIRCUMFERENCE}
                          transform={`rotate(-90 ${CHART_RADIUS} ${CHART_RADIUS})`}
                        />
                      ))}
                    </Svg>
                    <View style={styles.pieCenter}>
                      <Text variant="caption">{translate("Total")}</Text>
                      <Text style={styles.pieTotal}>{formatCurrency(totalAmount, baseCurrency)}</Text>
                    </View>
                  </View>
                  <View style={styles.chartLegend}>
                    {categorySegments.map((segment) => (
                      <View key={`${segment.categoryId}-${segment.name}-legend`} style={styles.legendRow}>
                        <View style={[styles.legendDot, { backgroundColor: segment.color }]} />
                        <View>
                          <Text>{segment.name}</Text>
                          <Text variant="caption">{formatCurrency(segment.amount, baseCurrency)}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              )}
            </Card>

            <View style={styles.summaryGrid}>
              <Card style={styles.summaryCard}>
                <Text variant="caption">{translate("Total balance")}</Text>
                <Text variant="heading">{formatCurrency(summary.totalBalance, baseCurrency)}</Text>
                <Text variant="caption">{translate("Across all accounts")}</Text>
              </Card>
              <Card style={styles.summaryCard}>
                <Text variant="caption">{translate("Income this period")}</Text>
                <Text style={[styles.summaryValue, styles.positiveValue]}>{formatCurrency(summary.totalIncome, baseCurrency)}</Text>
                <Text variant="caption">{translate("All recorded income categories")}</Text>
              </Card>
              <Card style={styles.summaryCard}>
                <Text variant="caption">{translate("Expenses this period")}</Text>
                <Text style={[styles.summaryValue, styles.negativeValue]}>{formatCurrency(summary.totalExpenses, baseCurrency)}</Text>
                <Text variant="caption">{translate("Spending across all accounts")}</Text>
              </Card>
            </View>

            <Card style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text variant="subtitle">{translate("Accounts")}</Text>
                <Button title={translate("Add account")} variant="outline" tone="primary" size="sm" onPress={() => { if (allowWrite()) router.push("/accounts/edit"); }} />
              </View>
              <View style={styles.accountList}>
                {summary.accounts.length === 0 ? <Text variant="caption">{translate("No accounts.")}</Text> : null}
                {summary.accounts.map((account) => (
                  <View key={account.id} style={styles.accountRow}>
                    <View>
                      <Text variant="caption">{account.type}</Text>
                      <Text>{account.name}</Text>
                    </View>
                    <View style={styles.accountAmount}>
                      <Text style={styles.summaryValue}>{formatCurrency(account.balance, account.currency ?? baseCurrency)}</Text>
                      {account.currency && account.currency !== baseCurrency ? (
                        <Text variant="caption">
                          ≈ {formatCurrency(account.balanceInBase ?? account.balance, baseCurrency)}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ))}
              </View>
            </Card>

            <Card style={styles.sectionCard}>
              <Text variant="subtitle">{translate("Popular categories")}</Text>
              <Text variant="caption">
                {translate("Top categories by spending ({{currency}})", { currency: baseCurrency })}
              </Text>
              <View style={styles.breakdownList}>
                {summary.topExpenseCategories.length === 0 ? <Text variant="caption">{translate("No data.")}</Text> : null}
                {summary.topExpenseCategories.map((item, index) => (
                  <View key={`${item.categoryId}-${index}`} style={styles.breakdownRow}>
                    <Text>{`${index + 1}. ${item.name}`}</Text>
                    <Text style={[styles.summaryValue, styles.negativeValue]}>{formatCurrency(item.amount, baseCurrency)}</Text>
                  </View>
                ))}
              </View>
            </Card>

            <Card style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text variant="subtitle">{translate("Budget progress")}</Text>
                <Button
                  title={translate("View budgets")}
                  variant="outline"
                  tone="primary"
                  size="sm"
                  onPress={() => router.push("/budgets")}
                />
              </View>
              <View style={styles.progressList}>
                {summary.budgetProgress.length === 0 ? <Text variant="caption">{translate("No budgets for the selected period.")}</Text> : null}
                {summary.budgetProgress.map((budget) => (
                  <View key={budget.budgetId} style={styles.progressCard}>
                    <View style={styles.progressHeader}>
                      <Text>{budget.monthLabel}</Text>
                      <Text variant="caption">
                        {formatCurrency(budget.actualExpense, baseCurrency)} / {formatCurrency(budget.plannedExpense, baseCurrency)}
                      </Text>
                    </View>
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${budget.expenseCompletionPercent}%` }]} />
                    </View>
                  </View>
                ))}
              </View>
            </Card>

            <Card style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text variant="subtitle">{translate("Recent transactions")}</Text>
                <Button
                  title={translate("View all")}
                  variant="outline"
                  tone="primary"
                  size="sm"
                  onPress={() => router.push("/transactions")}
                />
              </View>
              <View style={styles.transactionList}>
                {summary.recentTransactions.length === 0 ? <Text variant="caption">{translate("No transactions yet.")}</Text> : null}
                {summary.recentTransactions.map((transaction) => (
                  <View key={transaction.id} style={styles.transactionRow}>
                    <View>
                      <Text>{transaction.categoryName}</Text>
                      <Text variant="caption">{transaction.accountName}</Text>
                    </View>
                    <View style={styles.transactionAmount}>
                      <Text style={transaction.direction === "DECREASE" ? styles.negativeValue : styles.positiveValue}>
                        {transaction.direction === "DECREASE" ? "-" : "+"}
                        {formatCurrency(transaction.amount, transaction.currency ?? baseCurrency)}
                      </Text>
                      <Text variant="caption">{transaction.dateLabel}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </Card>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </>
        ) : null}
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
  headerCopy: {
    flex: 1,
    gap: 4,
  },
  filterCard: {
    gap: spacing.sm,
  },
  customDateRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  chartCardWrapper: {
    gap: spacing.sm,
  },
  summaryGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  summaryCard: {
    flex: 1,
    minWidth: 150,
    gap: spacing.xs,
  },
  summaryValue: {
    fontWeight: "600",
  },
  sectionCard: {
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  accountList: {
    gap: spacing.sm,
  },
  accountRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: spacing.sm,
  },
  accountAmount: {
    alignItems: "flex-end",
  },
  toggleRow: {
    flexDirection: "row",
    gap: spacing.xs,
    flexWrap: "wrap",
  },
  breakdownList: {
    gap: spacing.sm,
  },
  pieRow: {
    flexDirection: "row",
    gap: spacing.lg,
    alignItems: "center",
  },
  pieChartWrapper: {
    width: CHART_SIZE,
    height: CHART_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  pieCenter: {
    position: "absolute",
    width: 86,
    height: 86,
    borderRadius: 43,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  pieTotal: {
    fontWeight: "600",
    textAlign: "center",
  },
  chartLegend: {
    flex: 1,
    gap: spacing.md,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  legendDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  breakdownRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: spacing.sm,
  },
  progressList: {
    gap: spacing.md,
  },
  progressCard: {
    gap: spacing.xs,
  },
  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: "rgba(15, 118, 110, 0.08)",
  },
  progressFill: {
    height: 8,
    borderRadius: 999,
    backgroundColor: colors.primary,
  },
  transactionList: {
    gap: spacing.sm,
  },
  transactionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: spacing.sm,
  },
  transactionAmount: {
    alignItems: "flex-end",
  },
  negativeValue: {
    color: colors.danger,
    fontWeight: "600",
  },
  positiveValue: {
    color: colors.success,
    fontWeight: "600",
  },
  errorText: {
    color: colors.danger,
  },
});
