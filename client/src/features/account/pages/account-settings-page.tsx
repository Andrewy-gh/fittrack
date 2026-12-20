import { useRef, useState } from "react";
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

type AccountDeletionState =
  | { status: "idle"; confirmed: boolean }
  | { status: "deleting_remote" }
  | { status: "remote_delete_failed"; error: string }
  | { status: "cleaning_device" }
  | { status: "cleanup_failed"; error: string }
  | { status: "signing_out" }
  | { status: "sign_out_failed"; error: string }
  | { status: "exited" };

type ChatHistoryDeletionState =
  | { status: "idle"; confirmed: boolean }
  | { status: "deleting_remote" }
  | { status: "remote_delete_failed"; error: string }
  | { status: "cleaning_client" }
  | { status: "cleanup_failed"; error: string }
  | { status: "deleted" };

const REMOTE_DELETE_ERROR =
  "Could not delete your training data. Please try again.";
const INITIAL_LOCAL_CLEANUP_ERROR =
  "Your FitTrack training data was deleted, but local data could not be removed. Allow site storage or free space, then retry cleanup before signing out.";
const RETRY_LOCAL_CLEANUP_ERROR =
  "Local cleanup still failed. Allow site storage or free space and retry, or sign out and clear this site's data in your browser settings.";
const SIGN_OUT_ERROR =
  "Your FitTrack training data was deleted, but FitTrack could not finish signing you out on this device. Refresh the page if you still see account details.";
const REMOTE_CHAT_HISTORY_DELETE_ERROR =
  "Could not delete your AI chat history. Please try again.";
const INITIAL_CHAT_HISTORY_CLEANUP_ERROR =
  "Your AI chat history was deleted, but local chat drafts or session state could not be cleared on this device. Retry local cleanup or refresh the page.";
const RETRY_CHAT_HISTORY_CLEANUP_ERROR =
  "Local chat cleanup still failed. Retry local cleanup or refresh the page to clear local session state.";

export const accountDeletionBillingCopy =
  "To manage or cancel your subscription separately, open Billing before deleting your data. Deleting data also cancels an active subscription, but does not cancel one already marked unpaid or erase outstanding charges.";

export function AccountSettingsPage({ user }: AccountSettingsPageProps) {
  const navigate = useNavigate();
  const chatDraftStore = useChatDraftStore();
  const [accountDeletion, setAccountDeletion] = useState<AccountDeletionState>({
    status: "idle",
    confirmed: false,
  });
  const accountDeletionRef = useRef(accountDeletion);
  const [isOpeningBilling, setIsOpeningBilling] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [chatHistoryDeletion, setChatHistoryDeletion] =
    useState<ChatHistoryDeletionState>({
      status: "idle",
      confirmed: false,
    });
  const chatHistoryDeletionRef = useRef(chatHistoryDeletion);

  function transitionAccountDeletion(next: AccountDeletionState) {
    accountDeletionRef.current = next;
    setAccountDeletion(next);
  }

  function transitionChatHistoryDeletion(next: ChatHistoryDeletionState) {
    chatHistoryDeletionRef.current = next;
    setChatHistoryDeletion(next);
  }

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

  async function runSignOutAndNavigate() {
    transitionAccountDeletion({ status: "signing_out" });

    try {
      await user.signOut();
      await navigate({ to: "/" });
      transitionAccountDeletion({ status: "exited" });
    } catch {
      transitionAccountDeletion({
        status: "sign_out_failed",
        error: SIGN_OUT_ERROR,
      });
    }
  }

  async function runLocalCleanupAndSignOut(cleanupErrorMessage: string) {
    transitionAccountDeletion({ status: "cleaning_device" });

    try {
      clearCurrentDeviceAccountState(user.id);
    } catch {
      transitionAccountDeletion({
        status: "cleanup_failed",
        error: cleanupErrorMessage,
      });
      return;
    }

    await runSignOutAndNavigate();
  }

  async function handleDeleteAccount() {
    const current = accountDeletionRef.current;
    const canDelete =
      (current.status === "idle" && current.confirmed) ||
      current.status === "remote_delete_failed";
    if (!canDelete) {
      return;
    }

    transitionAccountDeletion({ status: "deleting_remote" });

    try {
      await deleteAccount();
    } catch {
      transitionAccountDeletion({
        status: "remote_delete_failed",
        error: REMOTE_DELETE_ERROR,
      });
      return;
    }

    await runLocalCleanupAndSignOut(INITIAL_LOCAL_CLEANUP_ERROR);
  }

  async function handleRetryLocalCleanup() {
    if (accountDeletionRef.current.status !== "cleanup_failed") {
      return;
    }

    await runLocalCleanupAndSignOut(RETRY_LOCAL_CLEANUP_ERROR);
  }

  async function handleFinishSignOut() {
    const { status } = accountDeletionRef.current;
    if (status !== "cleanup_failed" && status !== "sign_out_failed") {
      return;
    }

    await runSignOutAndNavigate();
  }

  function runChatHistoryClientCleanup(cleanupErrorMessage: string) {
    transitionChatHistoryDeletion({ status: "cleaning_client" });

    try {
      clearDeletedAIChatClientState(chatDraftStore);
      transitionChatHistoryDeletion({ status: "deleted" });
    } catch {
      transitionChatHistoryDeletion({
        status: "cleanup_failed",
        error: cleanupErrorMessage,
      });
    }
  }

  async function handleDeleteAllAIChatHistory() {
    const current = chatHistoryDeletionRef.current;
    const canDelete =
      (current.status === "idle" && current.confirmed) ||
      current.status === "remote_delete_failed";
    if (!canDelete) {
      return;
    }

    transitionChatHistoryDeletion({ status: "deleting_remote" });

    try {
      await deleteAllAIChatHistory();
    } catch {
      transitionChatHistoryDeletion({
        status: "remote_delete_failed",
        error: REMOTE_CHAT_HISTORY_DELETE_ERROR,
      });
      return;
    }

    runChatHistoryClientCleanup(INITIAL_CHAT_HISTORY_CLEANUP_ERROR);
  }

  function handleRetryChatHistoryCleanup() {
    if (chatHistoryDeletionRef.current.status !== "cleanup_failed") {
      return;
    }

    runChatHistoryClientCleanup(RETRY_CHAT_HISTORY_CLEANUP_ERROR);
  }

  const isDeletionConfirmed =
    accountDeletion.status === "idle" ? accountDeletion.confirmed : true;
  const isDeletionCheckboxDisabled =
    accountDeletion.status !== "idle" &&
    accountDeletion.status !== "remote_delete_failed";
  const canSubmitAccountDeletion =
    (accountDeletion.status === "idle" && accountDeletion.confirmed) ||
    accountDeletion.status === "remote_delete_failed";
  const deleteAccountButtonLabel =
    accountDeletion.status === "deleting_remote"
      ? "Deleting training data..."
      : accountDeletion.status === "cleaning_device" ||
          accountDeletion.status === "cleanup_failed" ||
          accountDeletion.status === "signing_out" ||
          accountDeletion.status === "sign_out_failed" ||
          accountDeletion.status === "exited"
        ? "Training data deleted"
        : "Delete training data";
  const deleteAccountError =
    accountDeletion.status === "remote_delete_failed" ||
    accountDeletion.status === "cleanup_failed" ||
    accountDeletion.status === "sign_out_failed"
      ? accountDeletion.error
      : null;

  const isChatHistoryDeletionConfirmed =
    chatHistoryDeletion.status === "idle"
      ? chatHistoryDeletion.confirmed
      : chatHistoryDeletion.status === "deleted"
        ? false
        : true;
  const isChatHistoryDeletionCheckboxDisabled =
    chatHistoryDeletion.status !== "idle" &&
    chatHistoryDeletion.status !== "remote_delete_failed";
  const canSubmitChatHistoryDeletion =
    (chatHistoryDeletion.status === "idle" && chatHistoryDeletion.confirmed) ||
    chatHistoryDeletion.status === "remote_delete_failed";
  const deleteChatHistoryButtonLabel =
    chatHistoryDeletion.status === "deleting_remote"
      ? "Deleting AI chat history..."
      : chatHistoryDeletion.status === "cleaning_client" ||
          chatHistoryDeletion.status === "cleanup_failed" ||
          chatHistoryDeletion.status === "deleted"
        ? "AI chat history deleted"
        : "Delete all AI chat history";
  const chatHistoryDeleteError =
    chatHistoryDeletion.status === "remote_delete_failed" ||
    chatHistoryDeletion.status === "cleanup_failed"
      ? chatHistoryDeletion.error
      : null;

  return (
    <main
      id="main-content"
      className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6"
    >
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Account settings
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage your billing, profile, and training data.
        </p>
      </header>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-4">
        <div className="space-y-2">
          <h2 className="text-lg font-semibold tracking-tight">
            Connected assistants
          </h2>
          <p className="text-sm text-muted-foreground">
            Choose who can read your training data or propose workouts.
          </p>
        </div>
        <Button
          asChild
          variant="outline"
        >
          <Link
            to="/settings/assistants"
            search={{ mcp: undefined }}
          >
            Manage access
          </Link>
        </Button>
      </section>

      <section className="rounded-lg border bg-card p-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold tracking-tight">
              Training Profile
            </h2>
            <p className="text-sm text-muted-foreground">
              Check the goals, equipment and preferences the AI coach plans
              around.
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
              Manage your AI chat subscription, payment method and invoices, or
              cancel, in Stripe.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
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
              Permanently delete all your AI chat conversations, messages and
              drafts. You don't need an active AI chat subscription to do this.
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
              className="mt-0.5 size-[18px] shrink-0 cursor-pointer rounded accent-primary"
              checked={isChatHistoryDeletionConfirmed}
              disabled={isChatHistoryDeletionCheckboxDisabled}
              onChange={(event) => {
                const { status } = chatHistoryDeletionRef.current;
                if (status === "idle" || status === "remote_delete_failed") {
                  transitionChatHistoryDeletion({
                    status: "idle",
                    confirmed: event.currentTarget.checked,
                  });
                }
              }}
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
            disabled={!canSubmitChatHistoryDeletion}
          >
            <Trash2 className="size-4" />
            {deleteChatHistoryButtonLabel}
          </Button>
          {chatHistoryDeletion.status === "deleted" ? (
            <p className="text-sm text-muted-foreground">
              All AI chat history deleted.
            </p>
          ) : null}
          {chatHistoryDeleteError ? (
            <p className="text-sm text-destructive">{chatHistoryDeleteError}</p>
          ) : null}
          {chatHistoryDeletion.status === "cleanup_failed" ? (
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={handleRetryChatHistoryCleanup}
              >
                Retry local cleanup
              </Button>
            </div>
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
              className="mt-0.5 size-[18px] shrink-0 cursor-pointer rounded accent-primary"
              checked={isDeletionConfirmed}
              disabled={isDeletionCheckboxDisabled}
              onChange={(event) => {
                const { status } = accountDeletionRef.current;
                if (status === "idle" || status === "remote_delete_failed") {
                  transitionAccountDeletion({
                    status: "idle",
                    confirmed: event.currentTarget.checked,
                  });
                }
              }}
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
            disabled={!canSubmitAccountDeletion}
          >
            <Trash2 className="size-4" />
            {deleteAccountButtonLabel}
          </Button>
          {deleteAccountError ? (
            <p className="text-sm text-destructive">{deleteAccountError}</p>
          ) : null}
          {accountDeletion.status === "cleanup_failed" ? (
            <div className="flex gap-2">
              <Button
                type="button"
                onClick={handleRetryLocalCleanup}
              >
                Retry local cleanup
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleFinishSignOut}
              >
                Sign out without cleanup
              </Button>
            </div>
          ) : null}
          {accountDeletion.status === "sign_out_failed" ? (
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={handleFinishSignOut}
              >
                Retry sign-out
              </Button>
            </div>
          ) : null}
        </div>
      </section>
    </main>
  );
}
