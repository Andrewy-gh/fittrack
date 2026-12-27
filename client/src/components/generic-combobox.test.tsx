import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GenericCombobox } from "@/components/generic-combobox";

const originalResizeObserver = globalThis.ResizeObserver;
const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
const originalMatchMedia = globalThis.matchMedia;

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  Object.defineProperty(globalThis, "ResizeObserver", {
    value: ResizeObserverMock,
    writable: true,
  });

  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    value: () => {},
    writable: true,
  });

  Object.defineProperty(globalThis, "matchMedia", {
    value: (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
    writable: true,
  });
});

afterAll(() => {
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: originalResizeObserver,
    writable: true,
  });

  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    value: originalScrollIntoView,
    writable: true,
  });

  Object.defineProperty(globalThis, "matchMedia", {
    value: originalMatchMedia,
    writable: true,
  });
});

function touchStart(target: Element, x = 8, y = 12) {
  fireEvent.touchStart(target, {
    touches: [{ clientX: x, clientY: y }],
    changedTouches: [{ clientX: x, clientY: y }],
  });
}

function touchEnd(target: Element, x = 8, y = 12) {
  const event = createEvent.touchEnd(target, {
    changedTouches: [{ clientX: x, clientY: y }],
  });

  fireEvent(target, event);
  return event;
}

function touchTap(target: Element, x = 8, y = 12) {
  touchStart(target, x, y);
  return touchEnd(target, x, y);
}

async function renderGenericCombobox({
  onChange = vi.fn(),
  onCreate = vi.fn(),
}: {
  onChange?: (option: { name: string }) => void;
  onCreate?: (label: string) => void;
} = {}) {
  render(
    <GenericCombobox
      options={[{ name: "Squat" }]}
      selected=""
      ariaLabel="Exercise type"
      inputAriaLabel="Search options"
      onChange={onChange}
      onCreate={onCreate}
    />,
  );

  fireEvent.click(screen.getByRole("combobox", { name: "Exercise type" }));

  return { onChange, onCreate };
}

describe("GenericCombobox", () => {
  it("keeps search above the keyboard as Safari resizes and pans, then restores the drawer", async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 852,
      offsetTop: 0,
      scale: 1,
    });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerHeight", 852);
    try {
      await renderGenericCombobox();
      const drawer = await screen.findByRole("dialog");
      const search = screen.getByPlaceholderText("Search options...");
      search.focus();
      viewport.height = 340;
      act(() => {
        viewport.dispatchEvent(new Event("resize"));
      });
      expect(drawer.style.bottom).toBe("512px");
      expect(drawer.style.maxHeight).toBe("340px");

      viewport.offsetTop = 80;
      act(() => {
        viewport.dispatchEvent(new Event("scroll"));
      });
      expect(drawer.style.bottom).toBe("432px");
      fireEvent.change(search, { target: { value: "Legs" } });

      viewport.height = 852;
      viewport.offsetTop = 0;
      act(() => {
        viewport.dispatchEvent(new Event("resize"));
      });
      expect(drawer.style.bottom).toBe("");
      expect(drawer.style.maxHeight).toBe("");
      expect(drawer.style.height).toBe("");
      expect(search).toHaveValue("Legs");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not reuse the last keyboard position when reopened zoomed", async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 340,
      offsetTop: 0,
      scale: 1,
    });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerHeight", 852);
    try {
      await renderGenericCombobox();
      expect(screen.getByRole("dialog").style.bottom).toBe("512px");
      touchTap(await screen.findByRole("option", { name: "Squat" }));
      viewport.scale = 2;
      viewport.height = 426;
      const trigger = screen.getByLabelText("Exercise type", {
        selector: "button",
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(trigger);
      const drawer = await screen.findByRole("dialog");
      expect(drawer.style.bottom).toBe("");
      expect(drawer.style.maxHeight).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps Vaul input handling in standalone mode", async () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 852,
      offsetTop: 0,
      scale: 1,
    });
    vi.stubGlobal("visualViewport", viewport);
    vi.stubGlobal("innerHeight", 852);
    const matchMedia = window.matchMedia;
    vi.stubGlobal("matchMedia", (query: string) => ({
      ...matchMedia(query),
      matches: query === "(display-mode: standalone)",
    }));
    try {
      await renderGenericCombobox();
      const drawer = screen.getByRole("dialog");
      screen.getByPlaceholderText("Search options...").focus();
      viewport.height = 340;
      act(() => {
        viewport.dispatchEvent(new Event("resize"));
      });
      expect(drawer.style.bottom).toBe("512px");
      expect(drawer.style.maxHeight).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps mobile list gestures from dragging the drawer", async () => {
    await renderGenericCombobox();

    const option = await screen.findByRole("option", { name: "Squat" });
    const list = option.closest('[data-slot="command-list"]');

    expect(list?.hasAttribute("data-vaul-no-drag")).toBe(true);
  });

  it("selects an existing option on touch release in the mobile drawer path", async () => {
    const onChange = vi.fn();
    await renderGenericCombobox({ onChange });

    const option = await screen.findByRole("option", { name: "Squat" });
    const releasedTouch = touchTap(option);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ name: "Squat" });
    expect(releasedTouch.defaultPrevented).toBe(true);
  });

  it("does not select an existing option after a drag gesture", async () => {
    const onChange = vi.fn();
    await renderGenericCombobox({ onChange });

    const option = await screen.findByRole("option", { name: "Squat" });

    touchStart(option);
    fireEvent.touchMove(option, {
      touches: [{ clientX: 8, clientY: 40 }],
      changedTouches: [{ clientX: 8, clientY: 40 }],
    });
    touchEnd(option, 8, 40);

    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not select an existing option twice after a follow-up click", async () => {
    const onChange = vi.fn();
    await renderGenericCombobox({ onChange });

    const option = await screen.findByRole("option", { name: "Squat" });

    touchTap(option);
    fireEvent.click(option);

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("supports exercise-specific labels, search text, and touch creation", async () => {
    const onCreate = vi.fn();

    render(
      <GenericCombobox
        options={[{ id: 1, name: "Squat" }]}
        selected=""
        ariaLabel="Select exercise"
        inputAriaLabel="Search exercises"
        onChange={vi.fn()}
        onCreate={onCreate}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Select exercise" });
    fireEvent.click(trigger);

    expect(
      await screen.findByRole("dialog", { name: "Select exercise" }),
    ).toBeTruthy();
    const searchInput = await screen.findByRole("combobox", {
      name: "Search exercises",
    });
    fireEvent.change(searchInput, { target: { value: "Bench" } });

    const [createRow] = await screen.findAllByRole("option", {
      name: 'Create "Bench"',
    });
    const releasedTouch = touchTap(createRow);

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith("Bench");
    expect(releasedTouch.defaultPrevented).toBe(true);
  });

  it("does not create an option after touch tracking is canceled", async () => {
    const { onCreate } = await renderGenericCombobox();

    fireEvent.change(screen.getByPlaceholderText("Search options..."), {
      target: { value: "Bench" },
    });

    const [createRow] = await screen.findAllByRole("option", {
      name: 'Create "Bench"',
    });

    touchStart(createRow);
    fireEvent.touchCancel(createRow);
    touchEnd(createRow);

    expect(onCreate).not.toHaveBeenCalled();
  });

  it("does not create a duplicate option after a follow-up click", async () => {
    const { onCreate } = await renderGenericCombobox();

    fireEvent.change(screen.getByPlaceholderText("Search options..."), {
      target: { value: "Bench" },
    });

    const [createRow] = await screen.findAllByRole("option", {
      name: 'Create "Bench"',
    });

    touchTap(createRow);
    fireEvent.click(createRow);

    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("creates an option via Enter from the search input when no existing option matches", async () => {
    const { onCreate } = await renderGenericCombobox();

    const searchInput = screen.getByPlaceholderText("Search options...");
    fireEvent.change(searchInput, { target: { value: "Bench" } });

    await screen.findByRole("option", { name: 'Create "Bench"' });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith("Bench");
  });

  it("navigates between Create and matching options with ArrowDown and Enter", async () => {
    const { onChange, onCreate } = await renderGenericCombobox();

    const searchInput = screen.getByPlaceholderText("Search options...");
    fireEvent.change(searchInput, { target: { value: "Sq" } });

    await screen.findByRole("option", { name: 'Create "Sq"' });
    await screen.findByRole("option", { name: "Squat" });

    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ name: "Squat" });
    expect(onCreate).not.toHaveBeenCalled();
  });
});
