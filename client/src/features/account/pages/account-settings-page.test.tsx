import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockClearCurrentDeviceAccountState.mockReset();
    mockChatDraftStore.clear.mockReset();
    window.sessionStorage.clear();
    mockCreateBillingCustomerPortalSession.mockResolvedValue({
      url: "https://billing.stripe.test/session",
    });
    mockDeleteAccount.mockResolvedValue(undefined);
    mockDeleteAllAIChatHistory.mockResolvedValue(undefined);
  });

  it.each(["workout-entry-form-data", "luna-workout-form-data"])(
    "offers a separate local cleanup retry after deletion when %s cannot be removed",
    async (prefix) => {
      const user = userEvent.setup();
      const { clearCurrentDeviceAccountState } = await vi.importActual<
        typeof import("@/features/account/utils/current-device-state")
      >("@/features/account/utils/current-device-state");
      mockClearCurrentDeviceAccountState.mockImplementation(
        clearCurrentDeviceAccountState,
      );
      const key = prefix + "-" + testUser.id;
      const otherKey = prefix + "-other";
      localStorage.setItem(key, "draft");
      localStorage.setItem(otherKey, "other draft");
      const remove = Storage.prototype.removeItem;
      const blocked = vi
        .spyOn(Storage.prototype, "removeItem")
        .mockImplementation(function (this: Storage, k: string) {
          if (k === key) throw new Error("storage blocked");
          remove.call(this, k);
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
      expect(localStorage.getItem(key)).toBe("draft");
      blocked.mockRestore();
      await user.click(
        screen.getByRole("button", { name: "Retry local cleanup" }),
      );
      expect(localStorage.getItem(key)).toBeNull();
      expect(localStorage.getItem(otherKey)).toBe("other draft");
      localStorage.removeItem(otherKey);
      expect(testUserSignOut).toHaveBeenCalled();
      expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    },
  );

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

  it("retries remote AI chat history deletion after an initial server failure", async () => {
    const user = userEvent.setup();
    mockDeleteAllAIChatHistory
      .mockRejectedValueOnce({ status: 409 })
      .mockResolvedValueOnce(undefined);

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
    expect(
      privacy.queryByRole("button", { name: "Retry local cleanup" }),
    ).not.toBeInTheDocument();

    const retryDeleteButton = privacy.getByRole("button", {
      name: "Delete all AI chat history",
    });
    expect(retryDeleteButton).toBeEnabled();

    await user.click(retryDeleteButton);

    expect(mockDeleteAllAIChatHistory).toHaveBeenCalledTimes(2);
    expect(mockChatDraftStore.clear).toHaveBeenCalledOnce();
    expect(
      await privacy.findByText("All AI chat history deleted."),
    ).toBeInTheDocument();
  });

  it("retries only local cleanup without re-deleting AI chat history when client cleanup throws", async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem("fittrack.ai-chat.resume:41", "cursor");
    mockChatDraftStore.clear
      .mockImplementationOnce(() => {
        throw new Error("storage blocked");
      })
      .mockImplementationOnce(() => {
        throw new Error("storage still blocked");
      })
      .mockImplementationOnce(() => undefined);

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

    expect(mockDeleteAllAIChatHistory).toHaveBeenCalledTimes(1);
    expect(
      privacy.queryByText(
        "Could not delete your AI chat history. Please try again.",
      ),
    ).not.toBeInTheDocument();
    expect(
      await privacy.findByText(
        /local chat drafts or session state could not be cleared/i,
      ),
    ).toBeInTheDocument();
    expect(
      privacy.getByRole("button", { name: "AI chat history deleted" }),
    ).toBeDisabled();
    expect(
      privacy.getByRole("checkbox", {
        name: /I understand this permanently deletes all of my AI chat history/i,
      }),
    ).toBeDisabled();

    await user.click(
      privacy.getByRole("button", { name: "Retry local cleanup" }),
    );

    expect(mockDeleteAllAIChatHistory).toHaveBeenCalledTimes(1);
    expect(mockChatDraftStore.clear).toHaveBeenCalledTimes(2);
    expect(
      await privacy.findByText(/Local chat cleanup still failed/i),
    ).toBeInTheDocument();

    await user.click(
      privacy.getByRole("button", { name: "Retry local cleanup" }),
    );

    expect(mockDeleteAllAIChatHistory).toHaveBeenCalledTimes(1);
    expect(mockChatDraftStore.clear).toHaveBeenCalledTimes(3);
    expect(
      window.sessionStorage.getItem("fittrack.ai-chat.resume:41"),
    ).toBeNull();
    expect(
      await privacy.findByText("All AI chat history deleted."),
    ).toBeInTheDocument();
    expect(
      privacy.queryByRole("button", { name: "Retry local cleanup" }),
    ).not.toBeInTheDocument();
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
      await deletion.findByText(/could not finish signing you out/i),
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

  it("retries remote training data deletion after an initial request failure", async () => {
    const user = userEvent.setup();
    mockDeleteAccount
      .mockRejectedValueOnce(new Error("delete failed"))
      .mockResolvedValueOnce(undefined);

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
    expect(
      deletion.queryByRole("button", { name: "Retry local cleanup" }),
    ).not.toBeInTheDocument();

    const retryDeleteButton = deletion.getByRole("button", {
      name: "Delete training data",
    });
    expect(retryDeleteButton).toBeEnabled();

    await user.click(retryDeleteButton);

    expect(mockDeleteAccount).toHaveBeenCalledTimes(2);
    expect(mockClearCurrentDeviceAccountState).toHaveBeenCalledWith("user-123");
    expect(testUserSignOut).toHaveBeenCalledOnce();
    expect(mockNavigate).toHaveBeenCalledWith({ to: "/" });
  });

  it("keeps remote deletion single-flight and lets the user sign out without cleanup after repeated cleanup failures", async () => {
    const user = userEvent.setup();
    mockClearCurrentDeviceAccountState
      .mockImplementationOnce(() => {
        throw new Error("storage blocked");
      })
      .mockImplementationOnce(() => {
        throw new Error("storage still blocked");
      });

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
      await deletion.findByText(/local data could not be removed/i),
    ).toBeInTheDocument();
    expect(
      deletion.getByRole("button", { name: "Training data deleted" }),
    ).toBeDisabled();
    expect(
      deletion.getByRole("checkbox", {
        name: /I understand this deletes my FitTrack app data/i,
      }),
    ).toBeDisabled();

    await user.click(
      deletion.getByRole("button", { name: "Retry local cleanup" }),
    );

    expect(
      await deletion.findByText(/Local cleanup still failed/i),
    ).toBeInTheDocument();
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    expect(mockClearCurrentDeviceAccountState).toHaveBeenCalledTimes(2);

    await user.click(
      deletion.getByRole("button", { name: "Sign out without cleanup" }),
    );

    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    expect(testUserSignOut).toHaveBeenCalledOnce();
    expect(mockNavigate).toHaveBeenCalledWith({ to: "/" });
    expect(
      deletion.queryByRole("button", { name: "Retry local cleanup" }),
    ).not.toBeInTheDocument();
    expect(
      deletion.queryByRole("button", { name: "Sign out without cleanup" }),
    ).not.toBeInTheDocument();
  });

  it("retries only sign-out and navigation when post-delete exit fails", async () => {
    const user = userEvent.setup();
    testUserSignOut
      .mockRejectedValueOnce(new Error("sign out failed"))
      .mockResolvedValue(undefined);
    mockNavigate
      .mockRejectedValueOnce(new Error("navigation failed"))
      .mockResolvedValueOnce(undefined);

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
      await deletion.findByText(/could not finish signing you out/i),
    ).toBeInTheDocument();
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    expect(mockClearCurrentDeviceAccountState).toHaveBeenCalledTimes(1);

    await user.click(deletion.getByRole("button", { name: "Retry sign-out" }));

    expect(
      await deletion.findByText(/could not finish signing you out/i),
    ).toBeInTheDocument();
    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    expect(mockClearCurrentDeviceAccountState).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledTimes(1);

    await user.click(deletion.getByRole("button", { name: "Retry sign-out" }));

    expect(mockDeleteAccount).toHaveBeenCalledTimes(1);
    expect(mockClearCurrentDeviceAccountState).toHaveBeenCalledTimes(1);
    expect(testUserSignOut).toHaveBeenCalledTimes(3);
    expect(mockNavigate).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenLastCalledWith({ to: "/" });
    expect(
      deletion.queryByRole("button", { name: "Retry sign-out" }),
    ).not.toBeInTheDocument();
  });
});
