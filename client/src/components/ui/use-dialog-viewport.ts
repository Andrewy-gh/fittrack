import * as React from "react";

interface DialogViewportBounds {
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

function readVisualViewportBounds(
  viewport: VisualViewport,
): DialogViewportBounds | null {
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
 * Tracks `window.visualViewport` while a dialog is open so fixed-positioned
 * dialogs stay centered above the on-screen virtual keyboard on iOS Safari,
 * iOS standalone PWAs, and Android Chrome.
 */
export function useDialogViewportBounds(enabled: boolean) {
  const [bounds, setBounds] = React.useState<DialogViewportBounds | null>(null);

  React.useLayoutEffect(() => {
    if (!enabled) {
      setBounds(null);
      return;
    }
    const viewport = window.visualViewport;
    if (!viewport) return;

    const update = () => {
      // Ignore pinch-zoom so zooming into a dialog neither shrinks an
      // unconstrained dialog nor clears active keyboard positioning.
      if ((viewport.scale ?? 1) > PINCH_ZOOM_THRESHOLD) return;

      const next = readVisualViewportBounds(viewport);
      setBounds((prev) => {
        if (prev === next) return prev;
        if (
          prev &&
          next &&
          prev.top === next.top &&
          prev.bottom === next.bottom &&
          prev.bottomInset === next.bottomInset
        ) {
          return prev;
        }
        return next;
      });
    };

    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);

    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [enabled]);

  return enabled ? bounds : null;
}

export function useDialogViewportProps(
  style?: React.CSSProperties,
): DialogViewportProps {
  const bounds = useDialogViewportBounds(true);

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
