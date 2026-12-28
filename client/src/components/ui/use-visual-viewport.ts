import * as React from "react";

interface VisualViewportBounds {
  top: number;
  bottom: number;
  bottomInset: number;
}

type DialogViewportStyle = React.CSSProperties & {
  "--dialog-viewport-top"?: string;
  "--dialog-viewport-bottom"?: string;
};

interface DialogViewportProps {
  "data-dialog-viewport-active"?: "true";
  style?: DialogViewportStyle;
}

const PINCH_ZOOM_THRESHOLD = 1.01;
const VIEWPORT_EPSILON = 1;
const KEYBOARD_SETTLE_MS = 500;

function readVisualViewportBounds(
  viewport: VisualViewport,
): VisualViewportBounds | null {
  if (viewport.height <= 0) return null;

  const layoutHeight =
    document.documentElement.clientHeight || window.innerHeight;
  const isShrunk = viewport.height < layoutHeight - VIEWPORT_EPSILON;
  const isShifted = viewport.offsetTop > VIEWPORT_EPSILON;

  if (!isShrunk && !isShifted) return null;

  const top = Math.max(0, Math.round(viewport.offsetTop));
  const bottom = Math.round(viewport.offsetTop + viewport.height);
  if (bottom <= top) return null;

  return { top, bottom, bottomInset: Math.max(0, layoutHeight - bottom) };
}

/**
 * Tracks changes to the visible area relative to the layout viewport so
 * fixed surfaces can stay inside it when the on-screen keyboard opens.
 */
export function useVisualViewportBounds(enabled: boolean) {
  const [bounds, setBounds] = React.useState<VisualViewportBounds | null>(null);

  React.useLayoutEffect(() => {
    if (!enabled) {
      setBounds(null);
      return;
    }
    const viewport = window.visualViewport;
    if (!viewport) return;

    let frame = 0;
    let lastEditingFrame = -Infinity;
    const supportsTouch = navigator.maxTouchPoints > 0;
    let previous: VisualViewportBounds | null = null;
    const update = () => {
      // Ignore pinch-zoom so zooming into a dialog neither shrinks an
      // unconstrained dialog nor clears active keyboard positioning.
      if ((viewport.scale ?? 1) > PINCH_ZOOM_THRESHOLD) return;

      const next = readVisualViewportBounds(viewport);
      if (
        previous?.top === next?.top &&
        previous?.bottom === next?.bottom &&
        previous?.bottomInset === next?.bottomInset
      ) {
        return;
      }
      previous = next;
      setBounds(next);
    };

    const measureFrame = (now: number) => {
      update();
      // On touch browsers, recheck during editing because browser chrome and
      // the software keyboard can change the measured area after resize.
      if (!supportsTouch) return;
      const editing = document.activeElement?.matches(
        "input:not([readonly]), textarea:not([readonly]), [contenteditable='true'], [contenteditable='plaintext-only']",
      );
      if (editing) lastEditingFrame = now;
      // Blurring the input can start another keyboard transition.
      if (
        editing ||
        (previous && now - lastEditingFrame < KEYBOARD_SETTLE_MS)
      ) {
        frame = requestAnimationFrame(measureFrame);
      }
    };

    const measure = () => {
      update();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measureFrame);
    };

    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    window.addEventListener("resize", measure);
    document.addEventListener("focusin", measure);
    document.addEventListener("focusout", measure);

    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      document.removeEventListener("focusin", measure);
      document.removeEventListener("focusout", measure);
    };
  }, [enabled]);

  return enabled ? bounds : null;
}

/** Fits a centered dialog to the visible area while its layout viewport is occluded. */
export function useDialogViewportProps(
  style?: React.CSSProperties,
): DialogViewportProps {
  const bounds = useVisualViewportBounds(true);

  if (!bounds) {
    return { style };
  }

  return {
    "data-dialog-viewport-active": "true",
    style: {
      ...style,
      "--dialog-viewport-top": `${bounds.top}px`,
      "--dialog-viewport-bottom": `${bounds.bottom}px`,
    },
  };
}
