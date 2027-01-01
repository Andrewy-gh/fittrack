import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NavigateFn } from "@tanstack/react-router";
import {
  billingStatusQueryOptions,
  createBillingCheckoutSession,
  createBillingCustomerPortalSession,
  getBillingStatus,
  redirectToBillingCheckout,
  redirectToBillingPortal,
  type BillingStatusResponse,
} from "@/features/chat/api/billing";
import {
  featureAccessQueryOptions,
  getFeatureAccess,
  hasAIChatFeatureAccess,
  type FeatureAccessGrant,
} from "@/features/chat/api/feature-access";
import { showErrorToast } from "@/lib/errors";

type CheckoutSearch = "success" | "cancelled";
type BillingSearch = "cancelled" | "portal-return";

type UseAIChatBillingAccessOptions = {
  userId?: string;
  checkout?: CheckoutSearch;
  billing?: BillingSearch;
  conversationId?: string;
  navigate: NavigateFn;
};

export type CheckoutAccessPollResult = {
  billingStatus: BillingStatusResponse;
  featureAccess: FeatureAccessGrant[];
};

export type CheckoutAccessPollingView =
  | { status: "idle" }
  | { status: "polling" }
  | { status: "ready"; result: CheckoutAccessPollResult }
  | { status: "payment-confirming"; result: CheckoutAccessPollResult }
  | { status: "activating"; result: CheckoutAccessPollResult }
  | { status: "failed"; error: unknown };

export type AIChatBillingAccess = {
  billingStatus?: BillingStatusResponse;
  checkoutNotice: CheckoutSearch | null;
  billingNotice: BillingSearch | null;
  accessState: AIChatAccessState;
  hasChatAccess: boolean;
  isBillingCardLoading: boolean;
  isBillingError: boolean;
  isRefreshingAccess: boolean;
  isCheckoutLoading: boolean;
  isBillingPortalLoading: boolean;
  startCheckout: () => void;
  manageBilling: () => void;
  refreshAccess: () => void;
};

const checkoutAccessRetryDelaysMs =
  import.meta.env.MODE === "test"
    ? ([1, 1, 1, 1] as const)
    : ([1000, 2000, 4000, 8000] as const);
const checkoutPollRetryOptions = {
  retry: checkoutAccessRetryDelaysMs.length,
  retryDelay: (failureCount: number) =>
    checkoutAccessRetryDelaysMs[
      Math.min(
        Math.max(failureCount - 1, 0),
        checkoutAccessRetryDelaysMs.length - 1,
      )
    ] ?? checkoutAccessRetryDelaysMs[0],
};
const checkoutAccessAutoRefreshDelayMs =
  import.meta.env.MODE === "test" ? 25 : 5000;

export type AIChatAccessState =
  | "checking"
  | "ready"
  | "payment-confirming"
  | "activating"
  | "blocked"
  | "billing-error"
  | "checkout-activation-error";

type AIChatAccessErrorSource = "billing" | "checkout-activation";

class CheckoutAccessPendingError extends Error {
  result: CheckoutAccessPollResult;

  constructor(result: CheckoutAccessPollResult) {
    super("checkout access is still pending");
    this.name = "CheckoutAccessPendingError";
    this.result = result;
  }
}

class BillingCancellationPendingError extends Error {
  result: CheckoutAccessPollResult;

  constructor(result: CheckoutAccessPollResult) {
    super("billing cancellation is still pending");
    this.name = "BillingCancellationPendingError";
    this.result = result;
  }
}

type StripeReturnState =
  | { kind: "none"; pollingAccess: boolean }
  | { kind: "checkout-cancelled" }
  | {
      kind: "checkout-success";
      polling: boolean;
      settledView: CheckoutAccessPollingView;
    }
  | {
      kind: "billing-return";
      notice: BillingSearch;
      polling: boolean;
    };

type StripeReturnEvent =
  | { type: "checkout_returned"; checkout: CheckoutSearch }
  | { type: "billing_returned"; billing: BillingSearch }
  | {
      type: "checkout_poll_settled";
      view: CheckoutAccessPollingView;
      querySettled: boolean;
    }
  | { type: "billing_poll_settled" }
  | { type: "restart_access_polling" };

const IDLE_CHECKOUT_POLLING_VIEW: CheckoutAccessPollingView = {
  status: "idle",
};

function createInitialStripeReturnState({
  checkout,
  billing,
}: {
  checkout?: CheckoutSearch;
  billing?: BillingSearch;
}): StripeReturnState {
  if (checkout === "success") {
    return {
      kind: "checkout-success",
      polling: true,
      settledView: IDLE_CHECKOUT_POLLING_VIEW,
    };
  }
  if (checkout === "cancelled") {
    return { kind: "checkout-cancelled" };
  }
  if (billing) {
    return { kind: "billing-return", notice: billing, polling: true };
  }
  return { kind: "none", pollingAccess: false };
}

function stripeReturnReducer(
  state: StripeReturnState,
  event: StripeReturnEvent,
): StripeReturnState {
  switch (event.type) {
    case "checkout_returned":
      if (event.checkout === "success") {
        if (state.kind === "checkout-success") {
          return state;
        }
        return {
          kind: "checkout-success",
          polling: true,
          settledView: IDLE_CHECKOUT_POLLING_VIEW,
        };
      }
      return state.kind === "checkout-cancelled"
        ? state
        : { kind: "checkout-cancelled" };
    case "billing_returned":
      if (state.kind === "billing-return" && state.notice === event.billing) {
        return state;
      }
      return {
        kind: "billing-return",
        notice: event.billing,
        polling: true,
      };
    case "checkout_poll_settled":
      if (state.kind === "checkout-success") {
        const nextSettledView = isTerminalCheckoutPollingView(event.view)
          ? event.view
          : state.settledView;
        const nextPolling = event.querySettled ? false : state.polling;
        if (
          nextSettledView === state.settledView &&
          nextPolling === state.polling
        ) {
          return state;
        }
        return {
          kind: "checkout-success",
          polling: nextPolling,
          settledView: nextSettledView,
        };
      }
      if (state.kind === "none" && event.querySettled && state.pollingAccess) {
        return { kind: "none", pollingAccess: false };
      }
      return state;
    case "billing_poll_settled":
      if (state.kind === "billing-return" && state.polling) {
        return { ...state, polling: false };
      }
      return state;
    case "restart_access_polling":
      if (state.kind === "checkout-success") {
        return {
          kind: "checkout-success",
          polling: true,
          settledView: IDLE_CHECKOUT_POLLING_VIEW,
        };
      }
      return { kind: "none", pollingAccess: true };
  }
}

export function useAIChatBillingAccess({
  userId,
  checkout,
  billing,
  conversationId,
  navigate,
}: UseAIChatBillingAccessOptions): AIChatBillingAccess {
  const [returnState, dispatchReturn] = useReducer(
    stripeReturnReducer,
    { checkout, billing },
    createInitialStripeReturnState,
  );
  // Once the ordinary grant has been seen, a finished checkout result is old
  // news and must not hide a later revocation.
  const [ordinaryGrantSeen, setOrdinaryGrantSeen] = useState(false);
  const checkoutNotice: CheckoutSearch | null =
    returnState.kind === "checkout-success"
      ? "success"
      : returnState.kind === "checkout-cancelled"
        ? "cancelled"
        : null;
  const billingNotice: BillingSearch | null =
    returnState.kind === "billing-return" ? returnState.notice : null;
  const shouldPollCheckoutAccess =
    returnState.kind === "checkout-success"
      ? returnState.polling
      : returnState.kind === "none"
        ? returnState.pollingAccess
        : false;
  const shouldPollBillingCancellation =
    returnState.kind === "billing-return" ? returnState.polling : false;
  const settledCheckoutPollingView =
    returnState.kind === "checkout-success"
      ? returnState.settledView
      : IDLE_CHECKOUT_POLLING_VIEW;
  const isSignedIn = Boolean(userId);
  const queryClient = useQueryClient();

  const billingQuery = useQuery({
    ...billingStatusQueryOptions(userId),
    enabled: isSignedIn,
  });
  const featureAccessQuery = useQuery({
    ...featureAccessQueryOptions(userId),
    enabled: isSignedIn,
  });
  const checkoutAccessQuery = useQuery({
    queryKey: [
      "billing",
      "ai-chatbot",
      "checkout-access",
      userId,
      conversationId,
    ],
    queryFn: async ({ signal }) => {
      const result = await waitForCheckoutAccess({ signal });
      // Hand the result to the ordinary queries, so their next refresh decides
      // access. Requests already in flight may predate the grant.
      const billingKey = billingStatusQueryOptions(userId).queryKey;
      const grantsKey = featureAccessQueryOptions(userId).queryKey;
      await Promise.all([
        queryClient.cancelQueries({ queryKey: billingKey, exact: true }),
        queryClient.cancelQueries({ queryKey: grantsKey, exact: true }),
      ]);
      queryClient.setQueryData(billingKey, result.billingStatus);
      queryClient.setQueryData(grantsKey, result.featureAccess);
      return result;
    },
    enabled: isSignedIn && shouldPollCheckoutAccess,
    ...checkoutPollRetryOptions,
  });
  const billingCancellationQuery = useQuery({
    queryKey: [
      "billing",
      "ai-chatbot",
      "billing-cancellation",
      userId,
      conversationId,
    ],
    queryFn: waitForBillingCancellation,
    enabled: isSignedIn && shouldPollBillingCancellation,
    ...checkoutPollRetryOptions,
  });

  const billingPortalMutation = useMutation({
    mutationFn: () => createBillingCustomerPortalSession(),
    onSuccess: (session) => redirectToBillingPortal(session.url),
    onError: (error) => showErrorToast(error, "Could not open billing"),
  });
  const checkoutMutation = useMutation({
    mutationFn: createBillingCheckoutSession,
    onSuccess: (session) => redirectToBillingCheckout(session.url),
    onError: (error) => {
      showErrorToast(error, "Could not open Checkout");
      if (
        error &&
        typeof error === "object" &&
        "status" in error &&
        error.status === 409
      ) {
        // The Stripe subscription can predate the webhook and the current tab's data.
        void billingQuery.refetch();
        void featureAccessQuery.refetch();
        billingPortalMutation.mutate();
      }
    },
  });
  const hasOrdinaryGrant = hasAIChatFeatureAccess(featureAccessQuery.data);
  useEffect(() => {
    if (hasOrdinaryGrant && !shouldPollCheckoutAccess) {
      setOrdinaryGrantSeen(true);
    }
  }, [hasOrdinaryGrant, shouldPollCheckoutAccess]);
  const restartCheckoutAccessPolling = useCallback(() => {
    setOrdinaryGrantSeen(false);
    dispatchReturn({ type: "restart_access_polling" });
    void billingQuery.refetch();
    void featureAccessQuery.refetch();
  }, [billingQuery.refetch, featureAccessQuery.refetch]);

  useEffect(() => {
    if (!checkout && !billing) {
      return;
    }

    if (checkout) {
      setOrdinaryGrantSeen(false);
      dispatchReturn({ type: "checkout_returned", checkout });
    } else if (billing) {
      dispatchReturn({ type: "billing_returned", billing });
      if (billing === "portal-return") {
        void billingQuery.refetch();
        void featureAccessQuery.refetch();
      }
    }

    void navigate({
      to: "/chat",
      search: { conversationId },
      replace: true,
    });
  }, [
    billing,
    billingQuery.refetch,
    checkout,
    conversationId,
    featureAccessQuery.refetch,
    navigate,
  ]);

  useEffect(() => {
    if (
      billingCancellationQuery.isSuccess ||
      billingCancellationQuery.isError
    ) {
      dispatchReturn({ type: "billing_poll_settled" });
    }
  }, [billingCancellationQuery.isError, billingCancellationQuery.isSuccess]);

  const currentCheckoutPollingView = useMemo(
    () =>
      resolveCheckoutAccessPollingView({
        data: checkoutAccessQuery.data,
        error: checkoutAccessQuery.error,
        isFetching: checkoutAccessQuery.isFetching,
        isError: checkoutAccessQuery.isError,
      }),
    [
      checkoutAccessQuery.data,
      checkoutAccessQuery.error,
      checkoutAccessQuery.isError,
      checkoutAccessQuery.isFetching,
    ],
  );

  useEffect(() => {
    dispatchReturn({
      type: "checkout_poll_settled",
      view: currentCheckoutPollingView,
      querySettled:
        !checkoutAccessQuery.isFetching &&
        (checkoutAccessQuery.isSuccess || checkoutAccessQuery.isError),
    });
  }, [
    checkoutAccessQuery.isError,
    checkoutAccessQuery.isFetching,
    checkoutAccessQuery.isSuccess,
    currentCheckoutPollingView,
  ]);

  const accessView = resolveBillingAccess({
    checkoutNotice,
    billingNotice,
    currentCheckoutPollingView,
    settledCheckoutPollingView,
    ordinaryGrantSeen,
    billingQuery,
    featureAccessQuery,
    checkoutAccessQuery,
    billingCancellationQuery,
  });
  const { isRefreshingAccess } = accessView;

  useEffect(() => {
    if (checkoutNotice !== "success" && accessView.state !== "activating") {
      return;
    }

    if (
      accessView.state !== "payment-confirming" &&
      accessView.state !== "activating"
    ) {
      return;
    }

    if (isRefreshingAccess) {
      return;
    }

    const timeoutId = window.setTimeout(
      restartCheckoutAccessPolling,
      checkoutAccessAutoRefreshDelayMs,
    );

    return () => window.clearTimeout(timeoutId);
  }, [
    accessView.state,
    checkoutNotice,
    isRefreshingAccess,
    restartCheckoutAccessPolling,
  ]);

  return {
    billingStatus: accessView.billingStatus,
    checkoutNotice,
    billingNotice,
    accessState: accessView.state,
    hasChatAccess: accessView.hasChatAccess,
    isBillingCardLoading: accessView.state === "checking",
    isBillingError: isAIChatAccessErrorState(accessView.state),
    isRefreshingAccess,
    isCheckoutLoading:
      checkoutMutation.isPending || billingPortalMutation.isPending,
    isBillingPortalLoading: billingPortalMutation.isPending,
    startCheckout: () => checkoutMutation.mutate(),
    manageBilling: () => billingPortalMutation.mutate(),
    refreshAccess: () => {
      if (
        accessView.state === "activating" ||
        accessView.state === "payment-confirming" ||
        accessView.state === "checkout-activation-error"
      ) {
        restartCheckoutAccessPolling();
        return;
      }
      void billingQuery.refetch();
      void featureAccessQuery.refetch();
    },
  };
}

type AccessQuerySnapshot<T> = {
  readonly data?: T;
  readonly error: unknown;
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly isLoading: boolean;
  readonly isPending: boolean;
};

// Keep source precedence and state priority together: effects consume the final
// decision without needing to know which query currently owns access.
function resolveBillingAccess({
  checkoutNotice,
  billingNotice,
  currentCheckoutPollingView,
  settledCheckoutPollingView,
  ordinaryGrantSeen,
  billingQuery,
  featureAccessQuery,
  checkoutAccessQuery,
  billingCancellationQuery,
}: {
  readonly checkoutNotice: CheckoutSearch | null;
  readonly billingNotice: BillingSearch | null;
  readonly currentCheckoutPollingView: CheckoutAccessPollingView;
  readonly settledCheckoutPollingView: CheckoutAccessPollingView;
  readonly ordinaryGrantSeen: boolean;
  readonly billingQuery: AccessQuerySnapshot<BillingStatusResponse>;
  readonly featureAccessQuery: AccessQuerySnapshot<FeatureAccessGrant[]>;
  readonly checkoutAccessQuery: { readonly isFetching: boolean };
  readonly billingCancellationQuery: Pick<
    AccessQuerySnapshot<CheckoutAccessPollResult>,
    "data" | "error" | "isError" | "isFetching"
  >;
}) {
  const checkoutPollingView =
    checkoutNotice === "success" &&
    isTerminalCheckoutPollingView(settledCheckoutPollingView) &&
    !isTerminalCheckoutPollingView(currentCheckoutPollingView)
      ? settledCheckoutPollingView
      : currentCheckoutPollingView;
  const checkoutAccessOverride = getCheckoutAccessOverride({
    checkoutPollingView,
    ordinaryGrantSeen:
      ordinaryGrantSeen || hasAIChatFeatureAccess(featureAccessQuery.data),
  });
  const billingCancellationOverride = getBillingCancellationOverride({
    data: billingCancellationQuery.data,
    error: billingCancellationQuery.error,
    isError: billingCancellationQuery.isError,
  });
  const errorSource = getAIChatAccessErrorSource({
    isBillingError: billingQuery.isError || featureAccessQuery.isError,
    checkoutPollingView,
    isCheckoutReturn: checkoutNotice === "success",
  });
  // Poll results own both billing and grants together. A ready checkout yields
  // to fresher queries for good once ordinary feature grants have caught up.
  const access = checkoutAccessOverride ??
    billingCancellationOverride ?? {
      billingStatus: billingQuery.data,
      featureAccess: featureAccessQuery.data,
    };
  const accessView = resolveAIChatAccessView({
    ...access,
    isPaymentConfirming: checkoutPollingView.status === "payment-confirming",
    isChecking:
      billingQuery.isLoading ||
      billingQuery.isPending ||
      featureAccessQuery.isLoading ||
      featureAccessQuery.isPending ||
      checkoutPollingView.status === "polling" ||
      (billingNotice === "cancelled" && billingCancellationQuery.isFetching),
    errorSource,
  });
  return {
    ...accessView,
    isRefreshingAccess:
      checkoutAccessQuery.isFetching ||
      billingCancellationQuery.isFetching ||
      Boolean(billingQuery.isFetching) ||
      Boolean(featureAccessQuery.isFetching),
  };
}

export function resolveAIChatAccessView({
  billingStatus,
  featureAccess,
  isPaymentConfirming,
  isChecking,
  errorSource,
}: {
  billingStatus?: BillingStatusResponse;
  featureAccess?: FeatureAccessGrant[];
  isPaymentConfirming?: boolean;
  isChecking?: boolean;
  errorSource?: AIChatAccessErrorSource;
}) {
  const hasChatAccess = hasAIChatFeatureAccess(featureAccess);
  const state = resolveAIChatAccessState({
    billingStatus,
    hasChatAccess,
    isPaymentConfirming,
    isChecking,
    errorSource,
  });

  return {
    billingStatus,
    state,
    hasChatAccess,
  };
}

export function resolveCheckoutAccessPollingView({
  data,
  error,
  isError,
  isFetching,
}: {
  data?: CheckoutAccessPollResult;
  error?: unknown;
  isError?: boolean;
  isFetching?: boolean;
}): CheckoutAccessPollingView {
  if (isFetching) {
    return { status: "polling" };
  }

  if (data) {
    return resolveCheckoutAccessSettledView(data);
  }

  if (error instanceof CheckoutAccessPendingError && isError !== false) {
    return resolveCheckoutAccessSettledView(error.result);
  }

  if (error && isError !== false) {
    return { status: "failed", error };
  }

  if (error) {
    return { status: "polling" };
  }

  return { status: "idle" };
}

function getCheckoutAccessOverride({
  checkoutPollingView,
  ordinaryGrantSeen,
}: {
  checkoutPollingView: CheckoutAccessPollingView;
  ordinaryGrantSeen: boolean;
}): CheckoutAccessPollResult | undefined {
  switch (checkoutPollingView.status) {
    case "payment-confirming":
    case "activating":
      return checkoutPollingView.result;
    case "ready":
      return ordinaryGrantSeen ? undefined : checkoutPollingView.result;
    case "idle":
    case "polling":
    case "failed":
      return undefined;
  }
}

function getBillingCancellationOverride({
  data,
  error,
  isError,
}: {
  data?: CheckoutAccessPollResult;
  error?: unknown;
  isError?: boolean;
}): CheckoutAccessPollResult | undefined {
  if (data) {
    return data;
  }

  if (error instanceof BillingCancellationPendingError && isError !== false) {
    return error.result;
  }

  return undefined;
}

function resolveCheckoutAccessSettledView(
  result: CheckoutAccessPollResult,
): Exclude<
  CheckoutAccessPollingView,
  { status: "idle" | "polling" | "failed" }
> {
  if (hasAIChatFeatureAccess(result.featureAccess)) {
    return { status: "ready", result };
  }

  if (result.billingStatus.has_access) {
    return { status: "activating", result };
  }

  return { status: "payment-confirming", result };
}

function isTerminalCheckoutPollingView(
  view: CheckoutAccessPollingView,
): view is Extract<
  CheckoutAccessPollingView,
  { status: "ready" | "payment-confirming" | "activating" | "failed" }
> {
  return (
    view.status === "ready" ||
    view.status === "payment-confirming" ||
    view.status === "activating" ||
    view.status === "failed"
  );
}

function resolveAIChatAccessState({
  billingStatus,
  hasChatAccess,
  isPaymentConfirming,
  isChecking,
  errorSource,
}: {
  billingStatus?: BillingStatusResponse;
  hasChatAccess: boolean;
  isPaymentConfirming?: boolean;
  isChecking?: boolean;
  errorSource?: AIChatAccessErrorSource;
}): AIChatAccessState {
  if (hasChatAccess) {
    return "ready";
  }

  if (errorSource === "checkout-activation") {
    return "checkout-activation-error";
  }

  if (errorSource === "billing") {
    return "billing-error";
  }

  if (isPaymentConfirming) {
    return "payment-confirming";
  }

  if (isChecking) {
    return "checking";
  }

  if (billingStatus?.has_access === true) {
    return "activating";
  }

  return "blocked";
}

function getAIChatAccessErrorSource({
  isBillingError,
  checkoutPollingView,
  isCheckoutReturn,
}: {
  isBillingError: boolean;
  checkoutPollingView: CheckoutAccessPollingView;
  isCheckoutReturn: boolean;
}): AIChatAccessErrorSource | undefined {
  switch (checkoutPollingView.status) {
    case "failed":
      return "checkout-activation";
    case "polling":
    case "ready":
    case "payment-confirming":
    case "activating":
      return undefined;
    case "idle":
      if (isCheckoutReturn && isBillingError) {
        return "checkout-activation";
      }

      return isBillingError ? "billing" : undefined;
  }
}

function isAIChatAccessErrorState(state: AIChatAccessState): boolean {
  return state === "billing-error" || state === "checkout-activation-error";
}

async function waitForCheckoutAccess({
  signal,
}: {
  signal: AbortSignal;
}): Promise<CheckoutAccessPollResult> {
  const [featureAccess, billingStatus] = await Promise.all([
    getFeatureAccess({ signal }),
    getBillingStatus({ signal }),
  ]);

  if (!hasAIChatFeatureAccess(featureAccess)) {
    throw new CheckoutAccessPendingError({ billingStatus, featureAccess });
  }

  return { billingStatus, featureAccess };
}

async function waitForBillingCancellation({
  signal,
}: {
  signal: AbortSignal;
}): Promise<CheckoutAccessPollResult> {
  const [featureAccess, billingStatus] = await Promise.all([
    getFeatureAccess({ signal }),
    getBillingStatus({ signal }),
  ]);

  if (!isBillingCancellationReflected(billingStatus)) {
    throw new BillingCancellationPendingError({ billingStatus, featureAccess });
  }

  return { billingStatus, featureAccess };
}

function isBillingCancellationReflected(
  billingStatus: BillingStatusResponse,
): boolean {
  const subscription = billingStatus.subscription;
  return (
    !subscription ||
    subscription.cancellation_scheduled ||
    subscription.status === "canceled"
  );
}
