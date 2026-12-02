import { stackClientApp } from "@/stack";
import { toast } from "sonner";

type StackUser = NonNullable<
  Awaited<ReturnType<NonNullable<typeof stackClientApp>["getUser"]>>
>;

/** Opaque identity of the Stack session that authenticated a chat request. */
export type ChatRequestPrincipal = symbol;

const principalsBySession = new WeakMap<object, ChatRequestPrincipal>();
const pendingExpirations = new Set<ChatRequestPrincipal>();

/** Capture identity from the same user that supplied the request credential. */
export function chatRequestPrincipal(user: StackUser): ChatRequestPrincipal {
  // Stack 2.8.78 reuses this handle on access-token refresh for cookie
  // sessions and binds user.signOut() to it. Recheck on SDK upgrades.
  const session = user._internalSession;
  let principal = principalsBySession.get(session);
  if (principal === undefined) {
    principal = Symbol();
    principalsBySession.set(session, principal);
  }
  return principal;
}

function notifyExpiry(): void {
  toast.error("Session expired. Please log in again.");
}

/** Run expiry effects without delaying or replacing the chat operation error. */
export function handleChatSessionExpiry(
  principal: ChatRequestPrincipal | null,
): void {
  if (principal === null) {
    // Preserve the notice for requests without Stack auth, but never sign out
    // a Stack user on behalf of a request that didn't use their session.
    notifyExpiry();
    return;
  }

  if (pendingExpirations.has(principal)) return;
  pendingExpirations.add(principal);

  void (async () => {
    try {
      let currentUser: StackUser | null | undefined;
      try {
        currentUser = await stackClientApp?.getUser();
      } catch {
        notifyExpiry();
        console.error("Could not verify the current session on chat 401.");
        return;
      }
      if (!currentUser || chatRequestPrincipal(currentUser) !== principal) {
        return;
      }

      notifyExpiry();
      await currentUser.signOut();
    } catch {
      console.error("Could not complete session expiry handling on chat 401.");
    } finally {
      pendingExpirations.delete(principal);
    }
  })();
}
