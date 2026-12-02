import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { CreditCard, Dumbbell, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deleteAccount } from "@/features/account/api/account";
import { clearCurrentDeviceAccountState } from "@/features/account/utils/current-device-state";
import { deleteAllAIChatHistory } from "@/features/chat/api/ai-chat";
import {
  createBillingCustomerPortalSession,
  redirectToBillingPortal,
} from "@/features/chat/api/billing";
import { useChatDraftStore } from "@/features/chat/utils/chat-draft-context";
import { clearDeletedAIChatClientState } from "@/features/chat/utils/chat-history-deletion";

type AccountSettingsUser = {
  id: string;
  signOut: () => Promise<void>;
};

type AccountSettingsPageProps = {
  user: AccountSettingsUser;
};

export const accountDeletionBillingCopy =
  "To manage or cancel your subscription separately, open Billing before deleting your data. Deleting data also cancels an active subscription, but does not cancel one already marked unpaid or erase outstanding charges.";

export function AccountSettingsPage({ user }: AccountSettingsPageProps) {
  const navigate = useNavigate();
  const chatDraftStore = useChatDraftStore();
  const [isDeletionConfirmed, setIsDeletionConfirmed] = useState(false);
  const [isOpeningBilling, setIsOpeningBilling] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [isAccountDeleted, setIsAccountDeleted] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [cleanupFailed, setCleanupFailed] = useState(false);
  const [isChatHistoryDeletionConfirmed, setIsChatHistoryDeletionConfirmed] =
    useState(false);
  const [isDeletingChatHistory, setIsDeletingChatHistory] = useState(false);
  const [isChatHistoryDeleted, setIsChatHistoryDeleted] = useState(false);
  const [chatHistoryDeleteError, setChatHistoryDeleteError] = useState<
    string | null
  >(null);

  async function handleManageBilling() {
    setIsOpeningBilling(true);
    setBillingError(null);

    try {
      const session = await createBillingCustomerPortalSession("settings");
      redirectToBillingPortal(session.url);
    } catch {
      setBillingError("Could not open billing. Please try again.");
    } finally {
      setIsOpeningBilling(false);
    }
  }

  async function handleDeleteAccount() {
    if (!isDeletionConfirmed) {
      return;
    }

    setIsDeletingAccount(true);
    setDeleteError(null);

    try {
      await deleteAccount();
    } catch {
      setDeleteError("Could not delete your training data. Please try again.");
      setIsDeletingAccount(false);
      return;
    }

    setIsAccountDeleted(true);

    try {
      clearCurrentDeviceAccountState(user.id);
    } catch {
      setCleanupFailed(true);
      setDeleteError(
        "Your FitTrack training data was deleted, but local data could not be removed. Allow site storage or free space, then retry cleanup before signing out.",
      );
      setIsDeletingAccount(false);
      return;
    }
    await finishSignOut();
    setIsDeletingAccount(false);
  }

  async function finishSignOut() {
    try {
      await user.signOut();
    } catch {
      setDeleteError(
        "Your FitTrack training data was deleted, but FitTrack could not finish signing you out on this device. Refresh the page if you still see account details.",
      );
      return;
    }

    try {
      await navigate({ to: "/" });
    } catch {
      setDeleteError(
        "Your FitTrack training data was deleted, but FitTrack could not finish signing you out on this device. Refresh the page if you still see account details.",
      );
    }
  }

  async function retryCleanup() {
    try {
      clearCurrentDeviceAccountState(user.id);
      setCleanupFailed(false);
      setDeleteError(null);
      await finishSignOut();
    } catch {
      setDeleteError(
        "Local cleanup still failed. Allow site storage or free space and retry, or sign out and clear this site's data in your browser settings.",
      );
    }
  }

  async function handleDeleteAllAIChatHistory() {
    if (!isChatHistoryDeletionConfirmed) {
      return;
    }

    setIsDeletingChatHistory(true);
    setChatHistoryDeleteError(null);
    try {
      await deleteAllAIChatHistory();
      clearDeletedAIChatClientState(chatDraftStore);
      setIsChatHistoryDeleted(true);
      setIsChatHistoryDeletionConfirmed(false);
    } catch {
      setChatHistoryDeleteError(
        "Could not delete your AI chat history. Please try again.",
      );
    } finally {
      setIsDeletingChatHistory(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Account settings
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage your billing, profile, and training data.
        </p>
      </header>

      <section className="rounded-lg border bg-card p-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold tracking-tight">
              Training Profile
            </h2>
            <p className="text-sm text-muted-foreground">
              Review and correct the durable workout preferences used by the AI
              coach.
            </p>
          </div>
          <Button
            asChild
            variant="outline"
          >
            <Link to="/settings/training-profile">
              <Dumbbell className="size-4" />
              Open profile
            </Link>
          </Button>
        </div>
      </section>

      <section className="rounded-lg border bg-card p-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold tracking-tight">Billing</h2>
            <p className="text-sm text-muted-foreground">
              Open Stripe to manage your AI chat subscription, payment method,
              invoices, or normal subscription cancellation.
            </p>
          </div>
          <Button
            type="button"
            onClick={handleManageBilling}
            disabled={isOpeningBilling}
          >
            <CreditCard className="size-4" />
            {isOpeningBilling ? "Opening billing..." : "Manage billing"}
          </Button>
        </div>
        {billingError ? (
          <p className="mt-3 text-sm text-destructive">{billingError}</p>
        ) : null}
      </section>

      <section className="rounded-lg border border-destructive/30 bg-card p-4">
        <div className="space-y-4">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold tracking-tight">
              Data &amp; Privacy
            </h2>
            <p className="text-sm text-muted-foreground">
              Permanently delete every AI chat conversation, message, chat
              draft, run, and generated stream chunk in your account. You can do
              this without an active AI chat subscription.
            </p>
            <p className="text-sm text-muted-foreground">
              This keeps your{" "}
              <Link
                to="/settings/training-profile"
                className="underline underline-offset-4"
              >
                Training Profile
              </Link>{" "}
              values, saved workouts, copied workout-form draft, billing
              details, and account. Links showing which chat informed your
              Training Profile are removed.
            </p>
          </div>

          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={isChatHistoryDeletionConfirmed}
              disabled={isDeletingChatHistory || isChatHistoryDeleted}
              onChange={(event) =>
                setIsChatHistoryDeletionConfirmed(event.currentTarget.checked)
              }
            />
            <span>
              I understand this permanently deletes all of my AI chat history
              and cannot be undone.
            </span>
          </label>

          <Button
            type="button"
            variant="destructive"
            onClick={handleDeleteAllAIChatHistory}
            disabled={
              !isChatHistoryDeletionConfirmed ||
              isDeletingChatHistory ||
              isChatHistoryDeleted
            }
          >
            <Trash2 className="size-4" />
            {isChatHistoryDeleted
              ? "AI chat history deleted"
              : isDeletingChatHistory
                ? "Deleting AI chat history..."
                : "Delete all AI chat history"}
          </Button>
          {isChatHistoryDeleted ? (
            <p className="text-sm text-muted-foreground">
              All AI chat history deleted.
            </p>
          ) : null}
          {chatHistoryDeleteError ? (
            <p className="text-sm text-destructive">{chatHistoryDeleteError}</p>
          ) : null}
        </div>
      </section>

      <section className="rounded-lg border border-destructive/30 bg-card p-4">
        <div className="space-y-4">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold tracking-tight text-destructive">
              Delete training data
            </h2>
            <p className="text-sm text-muted-foreground">
              This permanently deletes your FitTrack training data and signs you
              out. Your sign-in account stays active. Signing in again starts a
              fresh profile. If you want a copy of your data, contact
              privacy@fittrack.andrewy.me before deleting.
            </p>
            <p className="text-sm text-muted-foreground">
              {accountDeletionBillingCopy}
            </p>
          </div>

          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={isDeletionConfirmed}
              onChange={(event) =>
                setIsDeletionConfirmed(event.currentTarget.checked)
              }
            />
            <span>
              I understand this deletes my FitTrack app data and signs me out on
              this device.
            </span>
          </label>

          <Button
            type="button"
            variant="destructive"
            onClick={handleDeleteAccount}
            disabled={
              !isDeletionConfirmed || isDeletingAccount || isAccountDeleted
            }
          >
            <Trash2 className="size-4" />
            {isAccountDeleted
              ? "Training data deleted"
              : isDeletingAccount
                ? "Deleting training data..."
                : "Delete training data"}
          </Button>
          {deleteError ? (
            <p className="text-sm text-destructive">{deleteError}</p>
          ) : null}
          {cleanupFailed && (
            <div className="flex gap-2">
              <Button
                type="button"
                onClick={retryCleanup}
              >
                Retry local cleanup
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={finishSignOut}
              >
                Sign out without cleanup
              </Button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
