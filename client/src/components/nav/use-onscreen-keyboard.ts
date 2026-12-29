import { useEffect, useState } from "react";

// Ignore browser chrome and small viewport changes. Infer keyboard visibility
// from the viewport because Safari and the Home Screen app both lacked
// navigator.virtualKeyboard on iOS 27.3 Simulator (2026-12-28).
// See docs/ios-keyboard.md for the check.
const minKeyboardHeight = 120;

function acceptsKeyboard(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.closest('[inputmode="none"]')) return false;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement) {
    return (
      !element.readOnly &&
      ["text", "search", "email", "url", "tel", "password", "number"].includes(
        element.type,
      )
    );
  }
  return element.isContentEditable;
}

/** Detects keyboard-sized visual viewport occlusion while editing. */
export function useOnscreenKeyboard(): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const update = () => {
      // Scale back to layout pixels so pinch zoom alone cannot look like a keyboard.
      const occludedHeight =
        document.documentElement.clientHeight -
        viewport.height * viewport.scale;
      const editing = acceptsKeyboard(document.activeElement);

      // Keep the bar in place through a navigation tap that blurs the field
      // before the keyboard has finished closing.
      setVisible(
        (wasVisible) =>
          occludedHeight >= minKeyboardHeight && (editing || wasVisible),
      );
    };

    viewport.addEventListener("resize", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
    };
  }, []);

  return visible;
}
