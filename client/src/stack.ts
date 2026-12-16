function parseEnvironmentString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

const projectId = parseEnvironmentString(import.meta.env.VITE_PROJECT_ID);
const publishableClientKey = parseEnvironmentString(
  import.meta.env.VITE_PUBLISHABLE_CLIENT_KEY,
);

export const stackConfig =
  projectId && publishableClientKey
    ? { projectId, publishableClientKey }
    : null;

// Stack's cookie store supports legacy and project/branch-specific names.
// This is only a load hint. The SDK still owns session validation and redirects.
function hasSessionHint() {
  if (!stackConfig || typeof document === "undefined") return false;
  try {
    return document.cookie.split(";").some((entry) => {
      const name = entry.split("=", 1)[0].trim();
      return (
        name === "stack-access" ||
        name === "stack-refresh" ||
        name.startsWith("stack-refresh-") ||
        name.startsWith("__Host-stack-refresh-")
      );
    });
  } catch {
    // If the browser blocks cookie inspection, let Stack resolve the session.
    return true;
  }
}

let active =
  !!stackConfig &&
  (hasSessionHint() ||
    (typeof window !== "undefined" &&
      /^\/handler(?:\/|$)/.test(window.location.pathname)));
const listeners = new Set<() => void>();

export function isStackAuthActivated() {
  return active;
}

export function activateStackAuth() {
  if (!stackConfig || active) return;
  active = true;
  for (const listener of listeners) listener();
}

export function subscribeStackAuthActivation(listener: () => void) {
  if (!stackConfig || active) return () => {};
  const check = () => {
    if (hasSessionHint()) activateStackAuth();
  };
  listeners.add(listener);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  window.cookieStore?.addEventListener("change", check);
  check();
  return () => {
    listeners.delete(listener);
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
    window.cookieStore?.removeEventListener("change", check);
  };
}

async function redirectToAuth(method: "redirectToSignIn" | "redirectToSignUp") {
  const { app } = await import("./stack-runtime");
  if (!app) throw new Error("Auth is not configured");
  await app[method]();
}

export const stackClientApp = stackConfig
  ? {
      async getUser() {
        if (!active && !hasSessionHint()) return null;
        activateStackAuth();
        const { app } = await import("./stack-runtime");
        return app ? app.getUser() : null;
      },
      redirectToSignIn: () => redirectToAuth("redirectToSignIn"),
      redirectToSignUp: () => redirectToAuth("redirectToSignUp"),
    }
  : null;
