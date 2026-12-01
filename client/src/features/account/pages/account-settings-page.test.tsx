import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockNavigate = vi.fn();
const { mockCreateBillingCustomerPortalSession, mockRedirectToBillingPortal } =
  vi.hoisted(() => ({
    mockCreateBillingCustomerPortalSession: vi.fn(),
    mockRedirectToBillingPortal: vi.fn(),
  }));
const { mockDeleteAccount } = vi.hoisted(() => ({
  mockDeleteAccount: vi.fn(),
}));
const { mockDeleteAllAIChatHistory, mockChatDraftStore } = vi.hoisted(() => ({
  mockDeleteAllAIChatHistory: vi.fn(),
  mockChatDraftStore: { clear: vi.fn() },
}));
const { mockClearCurrentDeviceAccountState } = vi.hoisted(() => ({
  mockClearCurrentDeviceAccountState: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    className,
  }: {
    children: ReactNode;
    to: string;
    className?: string;
  }) => (
    <a
      href={to}
      className={className}
    >
      {children}
    </a>
  ),
  useNavigate: () => mockNavigate,
}));

vi.mock("@/features/chat/api/billing", () => ({
  createBillingCustomerPortalSession: mockCreateBillingCustomerPortalSession,
  redirectToBillingPortal: mockRedirectToBillingPortal,
}));

vi.mock("@/features/account/api/account", () => ({
  deleteAccount: mockDeleteAccount,
}));

vi.mock("@/features/account/utils/current-device-state", () => ({
  clearCurrentDeviceAccountState: mockClearCurrentDeviceAccountState,
}));

vi.mock("@/features/chat/api/ai-chat", () => ({
  deleteAllAIChatHistory: mockDeleteAllAIChatHistory,
}));

vi.mock("@/features/chat/utils/chat-draft-context", () => ({
  useChatDraftStore: () => mockChatDraftStore,
}));

import { AccountSettingsPage } from "@/features/account/pages/account-settings-page";

const testUserSignOut = vi.fn();
const testUser = {
  id: "user-123",
  signOut: testUserSignOut,
};

describe("AccountSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateBillingCustomerPortalSession.mockResolvedValue({
      url: "https://billing.stripe.test/session",
    });
    mockDeleteAccount.mockResolvedValue(undefined);
    mockDeleteAllAIChatHistory.mockResolvedValue(undefined);
  });

  it("offers a separate local cleanup retry after deletion", async () => {
    const user = userEvent.setup();
    mockClearCurrentDeviceAccountState.mockImplementationOnce(() => {
      throw new Error("storage blocked");
    });
    render(<AccountSettingsPage user={testUser} />);
    await user.click(
      screen.getByRole("checkbox", {
        name: /I understand this deletes my FitTrack app data/i,
      }),
    );
    await user.click(
      screen.getByRole("button", { name: "Delete training data" }),
    );
    expect(
      await screen.findByText(/local data could not be removed/i),
    ).toBeInTheDocument();
    expect(testUserSignOut).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Retry local cleanup" }),
    );
    expect(testUserSignOut).toHaveBeenCalled();
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
  });

  it("separates billing management from checkbox-confirmed account deletion", async () => {
    const user = userEvent.setup();

    render(<AccountSettingsPage user={testUser} />);

    expect(
      screen.getByRole("heading", { name: "Account settings" }),
    ).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /Open profile/i })).toHaveAttribute(
      "href",
      "/settings/training-profile",
    );

    const billingSection = screen
      .getByRole("heading", { name: "Billing" })
      .closest("section");
    expect(billingSection).not.toBeNull();
    expect(
      within(billingSection as HTMLElement).getByRole("button", {
        name: "Manage billing",
      }),
    ).toBeEnabled();

    const deletionSection = screen
      .getByRole("heading", { name: "Delete training data" })
      .closest("section");
    expect(deletionSection).not.toBeNull();

    const deletion = within(deletionSection as HTMLElement);
    expect(
      deletion.getByText(
        "To manage or cancel your subscription separately, open Billing before deleting your data. Deleting data also cancels an active subscription, but does not cancel one already marked unpaid or erase outstanding charges.",
      ),
    ).toBeInTheDocument();
    expect(
      deletion.getByText(
        /contact privacy@fittrack\.andrewy\.me before deleting/i,
      ),
    ).toBeInTheDocument();

    const deleteButton = deletion.getByRole("button", {
      name: "Delete training data",
    });
    expect(deleteButton).toBeDisabled();

    await user.click(
      deletion.getByRole("checkbox", {
        name: /I understand this deletes my FitTrack app data/i,
      }),
    );

    expect(deleteButton).toBeEnabled();
  }, 10_000);

  it("opens the Stripe billing portal from account settings", async () => {
    const user = userEvent.setup();

    render(<AccountSettingsPage user={testUser} />);

    await user.click(screen.getByRole("button", { name: "Manage billing" }));

    expect(mockCreateBillingCustomerPortalSession).toHaveBeenCalledWith(
      "settings",
    );
    expect(mockRedirectToBillingPortal).toHaveBeenCalledWith(
      "https://billing.stripe.test/session",
    );
  });

  it("lets a signed-in former subscriber permanently delete all AI chat history without signing out", async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem(
      "fittrack.ai-chat.resume:41",
      JSON.stringify({ runId: 2, sequence: 3, assistantMessageId: 4 }),
    );
    window.sessionStorage.setItem("unrelated", "keep");

    render(<AccountSettingsPage user={testUser} />);

    const privacySection = screen
      .getByRole("heading", { name: "Data & Privacy" })
      .closest("section");
    expect(privacySection).not.toBeNull();
    const privacy = within(privacySection as HTMLElement);
    const trainingProfileLink = privacy.getByRole("link", {
      name: /Training Profile/i,
    });
    expect(trainingProfileLink.closest("p")).toHaveTextContent(
      /keeps your Training Profile values, saved workouts, copied workout-form draft, billing details, and account/i,
    );
    expect(trainingProfileLink).toHaveAttribute(
      "href",
      "/settings/training-profile",
    );

    await user.click(
      privacy.getByRole("checkbox", {
        name: /I understand this permanently deletes all of my AI chat history/i,
      }),
    );
    await user.click(
      privacy.getByRole("button", { name: "Delete all AI chat history" }),
    );

    expect(mockDeleteAllAIChatHistory).toHaveBeenCalledOnce();
    expect(mockChatDraftStore.clear).toHaveBeenCalledOnce();
    expect(
      window.sessionStorage.getItem("fittrack.ai-chat.resume:41"),
    ).toBeNull();
    expect(window.sessionStorage.getItem("unrelated")).toBe("keep");
    expect(testUserSignOut).not.toHaveBeenCalled();
    expect(
      await privacy.findByText("All AI chat history deleted."),
    ).toBeInTheDocument();
  });

  it("keeps local chat state when the server cannot atomically delete history", async () => {
    const user = userEvent.setup();
    mockDeleteAllAIChatHistory.mockRejectedValueOnce({ status: 409 });
    window.sessionStorage.setItem("fittrack.ai-chat.resume:41", "cursor");

    render(<AccountSettingsPage user={testUser} />);
    const privacySection = screen
      .getByRole("heading", { name: "Data & Privacy" })
      .closest("section");
    const privacy = within(privacySection as HTMLElement);

    await user.click(
      privacy.getByRole("checkbox", {
        name: /I understand this permanently deletes all of my AI chat history/i,
      }),
    );
    await user.click(
      privacy.getByRole("button", { name: "Delete all AI chat history" }),
    );

    expect(
      await privacy.findByText(
        "Could not delete your AI chat history. Please try again.",
      ),
    ).toBeInTheDocument();
    expect(mockChatDraftStore.clear).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("fittrack.ai-chat.resume:41")).toBe(
      "cursor",
    );
    expect(testUserSignOut).not.toHaveBeenCalled();
  });

  it("clears local app state, signs out, and navigates home after account deletion succeeds", async () => {
    const user = userEvent.setup();

    render(<AccountSettingsPage user={testUser} />);

    const deletionSection = screen
      .getByRole("heading", { name: "Delete training data" })
      .closest("section");
    const deletion = within(deletionSection as HTMLElement);

    await user.click(
      deletion.getByRole("checkbox", {
        name: /I understand this deletes my FitTrack app data/i,
      }),
    );
    await user.click(
      deletion.getByRole("button", { name: "Delete training data" }),
    );

    expect(mockDeleteAccount).toHaveBeenCalledOnce();
    expect(mockClearCurrentDeviceAccountState).toHaveBeenCalledWith("user-123");
    expect(testUserSignOut).toHaveBeenCalledOnce();
    expect(mockNavigate).toHaveBeenCalledWith({ to: "/" });
  });

  it("does not report a deletion failure when post-delete sign-out fails", async () => {
    const user = userEvent.setup();
    testUserSignOut.mockRejectedValueOnce(new Error("sign out failed"));

    render(<AccountSettingsPage user={testUser} />);

    const deletionSection = screen
      .getByRole("heading", { name: "Delete training data" })
      .closest("section");
    const deletion = within(deletionSection as HTMLElement);

    await user.click(
      deletion.getByRole("checkbox", {
        name: /I understand this deletes my FitTrack app data/i,
      }),
    );
    await user.click(
      deletion.getByRole("button", { name: "Delete training data" }),
    );

    expect(mockDeleteAccount).toHaveBeenCalledOnce();
    expect(mockClearCurrentDeviceAccountState).toHaveBeenCalledWith("user-123");
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(
      deletion.queryByText(
        "Could not delete your training data. Please try again.",
      ),
    ).not.toBeInTheDocument();
    expect(
      await deletion.findByText(
        "Your FitTrack training data was deleted, but FitTrack could not finish signing you out on this device. Refresh the page if you still see account details.",
      ),
    ).toBeInTheDocument();
    expect(
      deletion.getByRole("button", { name: "Training data deleted" }),
    ).toBeDisabled();
  });

  it("keeps local app state and the signed-in session when account deletion fails", async () => {
    const user = userEvent.setup();
    mockDeleteAccount.mockRejectedValueOnce(new Error("delete failed"));

    render(<AccountSettingsPage user={testUser} />);

    const deletionSection = screen
      .getByRole("heading", { name: "Delete training data" })
      .closest("section");
    const deletion = within(deletionSection as HTMLElement);

    await user.click(
      deletion.getByRole("checkbox", {
        name: /I understand this deletes my FitTrack app data/i,
      }),
    );
    await user.click(
      deletion.getByRole("button", { name: "Delete training data" }),
    );

    expect(
      await deletion.findByText(
        "Could not delete your training data. Please try again.",
      ),
    ).toBeInTheDocument();
    expect(mockClearCurrentDeviceAccountState).not.toHaveBeenCalled();
    expect(testUserSignOut).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
