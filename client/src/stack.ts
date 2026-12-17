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
  let timer: number | undefined;
  const check = () => {
    window.clearTimeout(timer);
    if (active || document.visibilityState === "hidden") return;
    if (hasSessionHint()) {
      activateStackAuth();
    } else if (!window.cookieStore) {
      // A different tab may finish signing in after this one regains focus.
      timer = window.setTimeout(check, 1000);
    }
  };
  listeners.add(listener);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  window.cookieStore?.addEventListener("change", check);
  check();
  return () => {
    window.clearTimeout(timer);
    listeners.delete(listener);
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
    window.cookieStore?.removeEventListener("change", check);
  };
}

async function redirectToAuth(handler: "signIn" | "signUp") {
  // Stack's redirect helpers read location at call time, after the lazy import.
  const from = new URL(window.location.href);
  const { app } = await import("./stack-runtime");
  const target = new URL(app.urls[handler], from);
  if (target.origin !== from.origin) throw new Error("Invalid auth handler");
  target.searchParams.set(
    "after_auth_return_to",
    from.searchParams.get("after_auth_return_to") ??
      from.pathname + from.search + from.hash,
  );
  window.location.assign(target.href);
}

export const stackClientApp = stackConfig
  ? {
      async getUser() {
        if (!active && !hasSessionHint()) return null;
        activateStackAuth();
        const { app } = await import("./stack-runtime");
        return app.getUser();
      },
      redirectToSignIn: () => redirectToAuth("signIn"),
      redirectToSignUp: () => redirectToAuth("signUp"),
    }
  : null;
