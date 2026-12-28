import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "./alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./dialog";

class FakeVisualViewport extends EventTarget {
  height: number;
  offsetTop: number;
  scale: number;
  width = 393;
  offsetLeft = 0;
  pageLeft = 0;
  pageTop = 0;

  constructor(height: number, offsetTop = 0, scale = 1) {
    super();
    this.height = height;
    this.offsetTop = offsetTop;
    this.scale = scale;
  }

  update(next: { height?: number; offsetTop?: number; scale?: number }) {
    if (next.height !== undefined) this.height = next.height;
    if (next.offsetTop !== undefined) this.offsetTop = next.offsetTop;
    if (next.scale !== undefined) this.scale = next.scale;
  }
}

const originalVisualViewport = Object.getOwnPropertyDescriptor(
  window,
  "visualViewport",
);
const originalClientHeight = Object.getOwnPropertyDescriptor(
  document.documentElement,
  "clientHeight",
);

function installMockViewport(
  layoutHeight: number,
  visualHeight = layoutHeight,
) {
  const viewport = new FakeVisualViewport(visualHeight);
  Object.defineProperty(document.documentElement, "clientHeight", {
    configurable: true,
    value: layoutHeight,
  });
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: viewport,
  });
  return viewport;
}

afterEach(() => {
  if (originalVisualViewport) {
    Object.defineProperty(window, "visualViewport", originalVisualViewport);
  } else {
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: undefined,
    });
  }
  if (originalClientHeight) {
    Object.defineProperty(
      document.documentElement,
      "clientHeight",
      originalClientHeight,
    );
  } else {
    delete (document.documentElement as { clientHeight?: number }).clientHeight;
  }
  vi.restoreAllMocks();
});

describe("Dialog visual viewport keyboard handling", () => {
  it("does not attach visualViewport listeners while closed", () => {
    const viewport = installMockViewport(852);
    const addSpy = vi.spyOn(viewport, "addEventListener");

    render(
      <Dialog open={false}>
        <DialogContent>
          <DialogTitle>Add Set</DialogTitle>
          <DialogDescription>Enter load and reps.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    expect(addSpy).not.toHaveBeenCalled();
  });

  it("keeps desktop/unconstrained dialogs untouched and preserves consumer styles", () => {
    installMockViewport(852, 852);

    render(
      <Dialog open>
        <DialogContent style={{ minWidth: "240px" }}>
          <DialogTitle>Add Set</DialogTitle>
          <DialogDescription>Enter load and reps.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveAttribute("data-dialog-viewport-active");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe("");
    expect(dialog.style.minWidth).toBe("240px");
    expect(dialog).toHaveClass("overflow-y-auto", "overscroll-contain");
  });

  it("updates dialog viewport bounds on keyboard resize and iOS visual viewport scroll, then clears on close", () => {
    const viewport = installMockViewport(852, 852);

    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Add Set</DialogTitle>
          <DialogDescription>Enter load and reps.</DialogDescription>
          <input aria-label="Weight" />
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveAttribute("data-dialog-viewport-active");

    // Soft keyboard opens (352px tall -> 500px visual viewport remaining)
    act(() => {
      viewport.update({ height: 500, offsetTop: 0 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(dialog).toHaveAttribute("data-dialog-viewport-active", "true");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("0px");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe(
      "500px",
    );

    // iOS Safari shifts the visual viewport down while keeping the focused input in view
    act(() => {
      viewport.update({ height: 500, offsetTop: 48 });
      viewport.dispatchEvent(new Event("scroll"));
    });

    expect(dialog).toHaveAttribute("data-dialog-viewport-active", "true");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("48px");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe(
      "548px",
    );

    // Keyboard closes -> returns to default layout viewport centering
    act(() => {
      viewport.update({ height: 852, offsetTop: 0 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(dialog).not.toHaveAttribute("data-dialog-viewport-active");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe("");
  });

  it("recovers when the keyboard settles after the input loses focus", () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { maxTouchPoints: 1 });
    try {
      const viewport = installMockViewport(852);
      render(
        <Dialog open>
          <DialogContent>
            <DialogTitle>Add Set</DialogTitle>
            <DialogDescription>Enter load and reps.</DialogDescription>
            <input aria-label="Weight" />
            <button type="button">Done</button>
          </DialogContent>
        </Dialog>,
      );

      const dialog = screen.getByRole("dialog");
      act(() => {
        viewport.update({ height: 500 });
        viewport.dispatchEvent(new Event("resize"));
        vi.advanceTimersByTime(32);
      });
      expect(dialog).toHaveAttribute("data-dialog-viewport-active");

      act(() => {
        screen.getByRole("button", { name: "Done" }).focus();
        viewport.dispatchEvent(new Event("resize"));
        vi.advanceTimersByTime(100);
        viewport.update({ height: 852 });
        vi.advanceTimersByTime(32);
      });
      expect(dialog).not.toHaveAttribute("data-dialog-viewport-active");
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("ignores pinch-zoom so zooming into a dialog does not shrink it", () => {
    const viewport = installMockViewport(852, 852);

    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Notes</DialogTitle>
          <DialogDescription>Workout notes.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");

    act(() => {
      viewport.update({ height: 426, offsetTop: 120, scale: 2 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(dialog).not.toHaveAttribute("data-dialog-viewport-active");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe("");
  });

  it("preserves active keyboard positioning during pinch-zoom and recomputes when zoom ends", () => {
    const viewport = installMockViewport(852, 852);

    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Add Set</DialogTitle>
          <DialogDescription>Enter load and reps.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");

    // Keyboard opens -> positions dialog within the 500px visual viewport
    act(() => {
      viewport.update({ height: 500, offsetTop: 0, scale: 1 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(dialog).toHaveAttribute("data-dialog-viewport-active", "true");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("0px");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe(
      "500px",
    );

    // User pinch-zooms while keyboard is open -> preserve active keyboard bounds
    act(() => {
      viewport.update({ height: 250, offsetTop: 80, scale: 2 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(dialog).toHaveAttribute("data-dialog-viewport-active", "true");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("0px");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe(
      "500px",
    );

    // Zoom ends while keyboard is still open -> recomputes to current keyboard viewport
    act(() => {
      viewport.update({ height: 480, offsetTop: 20, scale: 1 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(dialog).toHaveAttribute("data-dialog-viewport-active", "true");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("20px");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe(
      "500px",
    );

    // Keyboard closes -> clears active viewport positioning
    act(() => {
      viewport.update({ height: 852, offsetTop: 0, scale: 1 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(dialog).not.toHaveAttribute("data-dialog-viewport-active");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe("");
  });

  it("applies viewport bounds immediately when opened while the keyboard is already visible", () => {
    installMockViewport(852, 480);

    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Edit Exercise Name</DialogTitle>
          <DialogDescription>Update the exercise name.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("data-dialog-viewport-active", "true");
    expect(dialog.style.getPropertyValue("--dialog-viewport-top")).toBe("0px");
    expect(dialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe(
      "480px",
    );
  });

  it("removes visualViewport and window listeners when the dialog closes", () => {
    const viewport = installMockViewport(852, 852);
    const addViewportSpy = vi.spyOn(viewport, "addEventListener");
    const removeViewportSpy = vi.spyOn(viewport, "removeEventListener");
    const addWindowSpy = vi.spyOn(window, "addEventListener");
    const removeWindowSpy = vi.spyOn(window, "removeEventListener");

    const { rerender } = render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Add Set</DialogTitle>
          <DialogDescription>Enter load and reps.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const resizeHandler = addViewportSpy.mock.calls.find(
      ([event]) => event === "resize",
    )?.[1];
    const scrollHandler = addViewportSpy.mock.calls.find(
      ([event]) => event === "scroll",
    )?.[1];
    const windowResizeHandler = addWindowSpy.mock.calls.find(
      ([event]) => event === "resize",
    )?.[1];

    expect(resizeHandler).toBeTypeOf("function");
    expect(scrollHandler).toBeTypeOf("function");
    expect(windowResizeHandler).toBeTypeOf("function");

    rerender(
      <Dialog open={false}>
        <DialogContent>
          <DialogTitle>Add Set</DialogTitle>
          <DialogDescription>Enter load and reps.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    expect(removeViewportSpy).toHaveBeenCalledWith("resize", resizeHandler);
    expect(removeViewportSpy).toHaveBeenCalledWith("scroll", scrollHandler);
    expect(removeWindowSpy).toHaveBeenCalledWith("resize", windowResizeHandler);
  });

  it("tracks visualViewport and enables keyboard-safe scrolling on AlertDialogContent", () => {
    const viewport = installMockViewport(852, 852);

    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>Delete workout?</AlertDialogTitle>
          <AlertDialogDescription>
            This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>,
    );

    const alertDialog = screen.getByRole("alertdialog");
    expect(alertDialog).toHaveClass("overflow-y-auto", "overscroll-contain");

    act(() => {
      viewport.update({ height: 490, offsetTop: 12 });
      viewport.dispatchEvent(new Event("resize"));
    });

    expect(alertDialog).toHaveAttribute("data-dialog-viewport-active", "true");
    expect(alertDialog.style.getPropertyValue("--dialog-viewport-top")).toBe(
      "12px",
    );
    expect(alertDialog.style.getPropertyValue("--dialog-viewport-bottom")).toBe(
      "502px",
    );
  });
});
