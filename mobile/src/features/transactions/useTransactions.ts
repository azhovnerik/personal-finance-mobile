import { financialFetch as fetch } from "../subscriptions/financialAccessEvents";
import { localizeSystemMessage, translate } from "../../localization";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import client from "../../shared/lib/api/client";
import { notifyTransactionsChanged, subscribeTransactionsChanged } from "../../shared/lib/events/transactions";

import { getToken } from "../../storage/auth";
import { useUnauthorizedRedirect } from "../auth/useUnauthorizedRedirect";
import {
  CurrencyCode,
  TransactionDirection,
  TransactionDto,
  TransactionType,
  UUID,
} from "../../shared/api/dto";
import { mockTransactions } from "../../shared/mocks";
import { API_BASE_URL } from "../../shared/lib/api/config";

type UseTransactionsResult = {
  transactions: TransactionDto[];
  isLoading: boolean;
  error: string | null;
  refresh: (filters?: TransactionFilters) => Promise<void>;
  deleteTransaction: (id: string) => Promise<boolean>;
  editTransaction: (
    id: string,
    payload: EditTransactionPayload,
    updatedTransaction: TransactionDto,
  ) => Promise<boolean>;
};

export type TransactionFilters = {
  startDate?: string | null;
  endDate?: string | null;
  accountId?: UUID | null;
  type?: TransactionType | "ALL" | null;
};

export type EditTransactionPayload = {
  id: string;
  date: string;
  timezone: string;
  categoryId: string | null;
  accountId: string | null;
  direction: TransactionDirection;
  type: TransactionType;
  changeBalanceId: null;
  amount: number;
  amountInBase: number;
  currency: CurrencyCode;
  comment?: string;
  transfer: null;
};

const toQueryFilters = (filters?: TransactionFilters) => {
  if (!filters) {
    return undefined;
  }

  const query: Record<string, string> = {};

  if (filters.startDate) {
    query.startDate = filters.startDate;
  }
  if (filters.endDate) {
    query.endDate = filters.endDate;
  }
  if (filters.accountId) {
    query.accountId = filters.accountId;
  }
  if (filters.type && filters.type !== "ALL") {
    query.type = filters.type;
  }

  return Object.keys(query).length > 0 ? query : undefined;
};

const getApiErrorMessage = (apiError: unknown, fallback: string) => {
  if (apiError && typeof apiError === "object" && "message" in apiError) {
    const message = (apiError as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) {
      return localizeSystemMessage(message, fallback);
    }
  }

  return fallback;
};

export const useTransactions = (
  filters?: TransactionFilters,
): UseTransactionsResult => {
  const useMocks =
    __DEV__ && process.env.EXPO_PUBLIC_USE_MOCKS === "true";
  const handleUnauthorized = useUnauthorizedRedirect();
  const [transactions, setTransactions] = useState<TransactionDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latestRequestIdRef = useRef(0);

  const visibleTransactions = useCallback(
    (items: TransactionDto[]) => items.filter((transaction) => transaction.type !== "CHANGE_BALANCE"),
    [],
  );

  const loadTransactions = useCallback(async (nextFilters?: TransactionFilters) => {
    // Only the latest request may update state, so a slower response for older filters cannot overwrite newer data.
    const requestId = ++latestRequestIdRef.current;
    const isStale = () => requestId !== latestRequestIdRef.current;
    setIsLoading(true);
    setError(null);

    try {
      const token = await getToken();
      if (isStale()) {
        return;
      }
      if (!token) {
        setTransactions([]);
        setError(translate("Your session has expired. Sign in again."));
        await handleUnauthorized();
        return;
      }

      if (useMocks) {
        setTransactions(visibleTransactions([...mockTransactions]));
        return;
      }

      const headers = { Authorization: `Bearer ${token}` };
      const query = toQueryFilters(nextFilters ?? filters);
      const { data, error: apiError, response } = await client.GET("/api/v2/transactions" as any, {
        headers,
        params: query ? { query } : undefined,
      });
      if (isStale()) {
        return;
      }
      if (apiError || !data) {
        if (response.status === 401) {
          setError(translate("Your session has expired. Sign in again."));
          await handleUnauthorized();
          return;
        }
        setTransactions([]);
        setError(getApiErrorMessage(apiError, translate("Unable to load transactions.")));
      } else {
        setTransactions(visibleTransactions(data as TransactionDto[]));
      }
    } catch {
      if (isStale()) {
        return;
      }
      setTransactions([]);
      setError(translate("Unable to load transactions."));
    } finally {
      if (!isStale()) {
        setIsLoading(false);
      }
    }
  }, [filters, handleUnauthorized, useMocks, visibleTransactions]);

  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions, filters]);

  useEffect(() => {
    const unsubscribe = subscribeTransactionsChanged(() => {
      void loadTransactions();
    });

    return unsubscribe;
  }, [loadTransactions]);

  const refresh = useMemo(() => loadTransactions, [loadTransactions]);

  const deleteTransaction = useCallback(
    async (id: string) => {
      setError(null);

      try {
        const token = await getToken();
        if (!token) {
          setError(translate("Your session has expired. Sign in again."));
          await handleUnauthorized();
          return false;
        }

        if (useMocks) {
          const nextTransactions = mockTransactions.filter((transaction) => transaction.id !== id);
          mockTransactions.splice(0, mockTransactions.length, ...nextTransactions);
          setTransactions([...nextTransactions]);
          notifyTransactionsChanged();
          return true;
        }

        const response = await fetch(`${API_BASE_URL}/api/v2/transactions/${id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });

        if (response.status === 401) {
          setError(translate("Your session has expired. Sign in again."));
          await handleUnauthorized();
          return false;
        }

        if (!response.ok) {
          setError(translate("Unable to delete the transaction."));
          return false;
        }

        setTransactions((prev) => prev.filter((transaction) => transaction.id !== id));
        notifyTransactionsChanged();
        return true;
      } catch {
        setError(translate("Unable to delete the transaction."));
        return false;
      }
    },
    [handleUnauthorized, useMocks],
  );

  const editTransaction = useCallback(
    async (id: string, payload: EditTransactionPayload, updatedTransaction: TransactionDto) => {
      setError(null);

      try {
        const token = await getToken();
        if (!token) {
          setError(translate("Your session has expired. Sign in again."));
          await handleUnauthorized();
          return false;
        }

        if (useMocks) {
          const nextTransactions = mockTransactions.map((transaction) =>
            transaction.id === id ? { ...transaction, ...updatedTransaction } : transaction,
          );
          mockTransactions.splice(0, mockTransactions.length, ...nextTransactions);
          setTransactions([...nextTransactions]);
          notifyTransactionsChanged();
          return true;
        }

        const response = await fetch(`${API_BASE_URL}/api/v2/transactions`, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });

        if (response.status === 401) {
          setError(translate("Your session has expired. Sign in again."));
          await handleUnauthorized();
          return false;
        }

        if (!response.ok) {
          setError(translate("Unable to save the transaction."));
          return false;
        }

        setTransactions((prev) =>
          prev.map((transaction) =>
            transaction.id === id ? { ...transaction, ...updatedTransaction } : transaction,
          ),
        );
        notifyTransactionsChanged();
        return true;
      } catch {
        setError(translate("Unable to save the transaction."));
        return false;
      }
    },
    [handleUnauthorized, useMocks],
  );

  return {
    transactions,
    isLoading,
    error,
    refresh,
    deleteTransaction,
    editTransaction
  };
};
