import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrainingProfile } from "@/features/training-profile/api/training-profile";

const { mockGetTrainingProfile, mockUpdateTrainingProfile } = vi.hoisted(
  () => ({
    mockGetTrainingProfile: vi.fn(),
    mockUpdateTrainingProfile: vi.fn(),
  }),
);

const { mockToastSuccess } = vi.hoisted(() => ({
  mockToastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: mockToastSuccess,
  },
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
}));

vi.mock("@/features/training-profile/api/training-profile", async () => {
  const reactQuery = await vi.importActual<
    typeof import("@tanstack/react-query")
  >("@tanstack/react-query");

  return {
    trainingProfileQueryOptions: () =>
      reactQuery.queryOptions({
        queryKey: ["training-profile"],
        queryFn: () => mockGetTrainingProfile(),
      }),
    useUpdateTrainingProfileMutation: () =>
      reactQuery.useMutation({
        mutationFn: mockUpdateTrainingProfile,
      }),
  };
});

import { TrainingProfilePage } from "@/features/training-profile/pages/training-profile-page";

const emptyProfile: TrainingProfile = {
  primary_goal: null,
  goals: [],
  experience_level: null,
  preferred_session_duration_minutes: null,
  usual_training_location: null,
  available_equipment: [],
  avoided_exercises: [],
  movement_limitations: null,
};

function renderPage(profile: TrainingProfile = emptyProfile) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  mockGetTrainingProfile.mockResolvedValue(profile);
  mockUpdateTrainingProfile.mockImplementation(async (payload) => payload);

  render(
    <QueryClientProvider client={queryClient}>
      <TrainingProfilePage userId="test-user" />
    </QueryClientProvider>,
  );
}

function latestUpdatePayload(): TrainingProfile {
  return mockUpdateTrainingProfile.mock.calls.at(-1)?.[0] as TrainingProfile;
}

describe("TrainingProfilePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["composing", { isComposing: true }],
    ["Safari's late confirming", { keyCode: 229 }],
  ])("keeps the draft on a %s Enter", async (_, init) => {
    renderPage();
    const input = await screen.findByLabelText("Available equipment");
    fireEvent.change(input, { target: { value: "だんべ" } });

    const confirm = createEvent.keyDown(input, { key: "Enter", ...init });
    fireEvent(input, confirm);
    expect(input).toHaveValue("だんべ");
    expect(
      screen.queryByRole("button", { name: "Remove だんべ" }),
    ).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    expect(
      screen.getByRole("button", { name: "Remove だんべ" }),
    ).toBeInTheDocument();
  });

  it("moves focus to the invalid field and announces its error", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(
      await screen.findByRole("radio", { name: "I have limitations:" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    const details = screen.getByLabelText("Movement limitation details");
    expect(details).toHaveFocus();
    expect(details).toHaveAccessibleDescription(
      "Add at least one limitation, or choose another option.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Add at least one limitation",
    );
  });

  it("keeps save disabled until dirty and shows a success toast", async () => {
    const user = userEvent.setup();
    renderPage();

    const save = await screen.findByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: "Strength" }));
    await user.click(screen.getByRole("checkbox", { name: "Mobility" }));
    expect(save).toBeEnabled();
    await user.click(save);

    await waitFor(() => {
      expect(latestUpdatePayload()).toEqual(
        expect.objectContaining({
          primary_goal: "strength",
          goals: ["strength", "mobility"],
        }),
      );
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("Training profile saved");
  });

  it("sends null when movement limitations are not specified", async () => {
    const user = userEvent.setup();
    renderPage({
      ...emptyProfile,
      movement_limitations: [],
    });

    await user.click(
      await screen.findByRole("radio", { name: "Not specified" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(latestUpdatePayload()).toEqual(
        expect.objectContaining({ movement_limitations: null }),
      );
    });
  });

  it("adds a drafted limitation when Save is clicked", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("radio", { name: "I have limitations:" }),
    );
    await user.type(
      screen.getByLabelText("Movement limitation details"),
      "knee pain",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(latestUpdatePayload()).toEqual(
        expect.objectContaining({ movement_limitations: ["knee pain"] }),
      );
    });
  });

  it("blocks saving limitations mode without tags until another option is chosen", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("radio", { name: "I have limitations:" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mockUpdateTrainingProfile).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "Add at least one limitation, or choose another option.",
      ),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("radio", { name: "No known limitations" }),
    );

    expect(
      screen.queryByText(
        "Add at least one limitation, or choose another option.",
      ),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(latestUpdatePayload()).toEqual(
        expect.objectContaining({ movement_limitations: [] }),
      );
    });
  });
});
