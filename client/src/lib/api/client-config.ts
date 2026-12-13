import { client } from "@/client/client.gen";
import { applyLocalDevAuthHeader } from "@/lib/local-dev-auth";
import { stackClientApp } from "@/stack";
import { isApiError, type ApiError } from "@/lib/errors";
import {
  requestPrincipal,
  handleSessionExpiry,
  type RequestPrincipal,
} from "./session-expiry";

export const AUTH_SESSION_UNAVAILABLE_MESSAGE =
  "We couldn't verify your session. Please check your connection and try again.";

const BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.MODE === "test" ? "http://localhost/api" : "/api");

client.setConfig({
  baseUrl: BASE_URL,
});

const senders = new WeakMap<Request, RequestPrincipal>();

client.interceptors.request.use(async (request) => {
  // This is an internal request constraint, never an API header.
  const expectedUser = request.headers.get("x-fittrack-expected-user");
  request.headers.delete("x-fittrack-expected-user");
  const assertUser = (actual: string | null) => {
    if (expectedUser !== null && actual !== expectedUser) {
      throw { message: AUTH_SESSION_UNAVAILABLE_MESSAGE } satisfies ApiError;
    }
  };
  if (!stackClientApp) {
    applyLocalDevAuthHeader(request.headers);
    assertUser(request.headers.get("x-fittrack-dev-e2e-user"));
    return request;
  }

  try {
    const user = await stackClientApp.getUser();
    if (!user) {
      applyLocalDevAuthHeader(request.headers);
      assertUser(request.headers.get("x-fittrack-dev-e2e-user"));
      return request;
    }

    assertUser(user.id);
    const { accessToken } = await user.getAuthJson();
    if (accessToken) {
      request.headers.set("x-stack-access-token", accessToken);
      senders.set(request, requestPrincipal(user));
      return request;
    }
    if (expectedUser !== null) {
      throw { message: AUTH_SESSION_UNAVAILABLE_MESSAGE } satisfies ApiError;
    }
  } catch (err) {
    console.error("Failed to verify Stack Auth session.", err);
    const authUnavailableError: ApiError = {
      message: AUTH_SESSION_UNAVAILABLE_MESSAGE,
    };
    throw authUnavailableError;
  }

  applyLocalDevAuthHeader(request.headers);
  return request;
});

client.interceptors.response.use(async (response, request) => {
  // If response is ok, return as-is
  if (response.ok) {
    return response;
  }

  // Try to parse error response
  try {
    const parsedError: unknown = await response.json();
    const error = isApiError(parsedError)
      ? parsedError
      : { message: `${response.status} ${response.statusText}` };

    // Log request_id in development for debugging
    if (import.meta.env.DEV && error.request_id) {
      console.error(`[API Error] ${response.status} ${response.statusText}`, {
        message: error.message,
        request_id: error.request_id,
        url: response.url,
      });
    }

    if (response.status === 401)
      handleSessionExpiry(senders.get(request) ?? null);

    // Throw the structured error for mutation handlers to catch
    throw { ...error, status: response.status };
  } catch (err) {
    // If JSON parsing fails or error already thrown, re-throw
    if (isApiError(err)) {
      throw err;
    }

    // Fallback error if response body isn't valid JSON
    throw {
      status: response.status,
      message: `${response.status} ${response.statusText}`,
    };
  }
});
