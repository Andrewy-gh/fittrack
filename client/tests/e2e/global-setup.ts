import { setTimeout as delay } from "node:timers/promises";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type FullConfig,
} from "@playwright/test";
import { mkdir, readFile, access, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signInWithStack } from "./helpers/stack-auth";
import { browserStartupReadiness } from "./browser-startup";
import {
  e2eAuthReadiness,
  resolveStackAuthBootstrapConfig,
} from "../stack-auth-config";
import {
  AuthReadinessError,
  browserAuthReadinessError,
} from "./auth-readiness";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const authFile = path.join(__dirname, ".auth", "stack.json");
const localDevAuthStorageKey = "fittrack-local-e2e-auth";
const serverEnvPath = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "server",
  ".env",
);
const clientEnvPath = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "client",
  ".env",
);

type StackTokens = { refreshToken: string; accessToken: string };
type LocalAuthBootstrapResponse = {
  user_id: string;
  email: string;
  display_name: string;
};

function parseEnvFile(contents: string) {
  const result: Record<string, string> = {};
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

async function loadEnvFile(filePath: string) {
  try {
    const contents = await readFile(filePath, "utf8");
    return parseEnvFile(contents);
  } catch {
    return {};
  }
}

function buildStackHeaders(options: {
  accessType: "client" | "server" | "admin";
  projectId: string;
  publishableClientKey?: string;
  secretServerKey?: string;
}) {
  const headers: Record<string, string> = {};
  headers["content-type"] = "application/json";
  headers["x-stack-access-type"] = options.accessType;
  headers["x-stack-project-id"] = options.projectId;
  if (options.publishableClientKey) {
    headers["x-stack-publishable-client-key"] = options.publishableClientKey;
  }
  if (options.secretServerKey) {
    headers["x-stack-secret-server-key"] = options.secretServerKey;
  }
  return headers;
}

async function stackRequest<T>(
  baseUrl: string,
  pathName: string,
  options: {
    method?: "GET" | "POST";
    headers: Record<string, string>;
    body?: unknown;
  },
): Promise<{ status: number; body: T }> {
  const response = await fetch(`${baseUrl}${pathName}`, {
    method: options.method ?? "GET",
    headers: options.headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let data: T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    data = text as T;
  }
  return { status: response.status, body: data };
}

async function ensureUserId(options: {
  baseUrl: string;
  projectId: string;
  secretServerKey: string;
  publishableClientKey?: string;
  email: string;
}) {
  const headers = buildStackHeaders({
    accessType: "server",
    projectId: options.projectId,
    publishableClientKey: options.publishableClientKey,
    secretServerKey: options.secretServerKey,
  });

  const createResponse = await stackRequest<{ id?: string; code?: string }>(
    options.baseUrl,
    "/users",
    {
      method: "POST",
      headers,
      body: {
        primary_email: options.email,
      },
    },
  );

  if (createResponse.status === 201 && createResponse.body.id) {
    return createResponse.body.id;
  }

  if (
    createResponse.status !== 409 ||
    typeof createResponse.body !== "object" ||
    createResponse.body === null ||
    (createResponse.body as { code?: string }).code !==
      "USER_EMAIL_ALREADY_EXISTS"
  ) {
    const details =
      typeof createResponse.body === "string"
        ? createResponse.body
        : JSON.stringify(createResponse.body);
    throw new Error(
      `Failed to create Stack Auth user: ${createResponse.status} ${details}`,
    );
  }

  const listResponse = await stackRequest<{
    items?: Array<{ id: string; primary_email?: string }>;
  }>(options.baseUrl, `/users?query=${encodeURIComponent(options.email)}`, {
    headers,
  });

  const existingUser = listResponse.body.items?.find(
    (user) => user.primary_email?.toLowerCase() === options.email.toLowerCase(),
  );

  if (!existingUser) {
    throw new Error(
      "Stack Auth user exists but could not be found in list results.",
    );
  }

  return existingUser.id;
}

async function createSession(options: {
  baseUrl: string;
  projectId: string;
  secretServerKey: string;
  publishableClientKey?: string;
  userId: string;
}): Promise<StackTokens> {
  const headers = buildStackHeaders({
    accessType: "server",
    projectId: options.projectId,
    publishableClientKey: options.publishableClientKey,
    secretServerKey: options.secretServerKey,
  });

  const response = await stackRequest<{
    refresh_token: string;
    access_token: string;
  }>(options.baseUrl, "/auth/sessions", {
    method: "POST",
    headers,
    body: {
      user_id: options.userId,
      expires_in_millis: 1000 * 60 * 60 * 2,
    },
  });

  if (response.status !== 200) {
    throw new Error(`Failed to create Stack Auth session: ${response.status}`);
  }

  return {
    refreshToken: response.body.refresh_token,
    accessToken: response.body.access_token,
  };
}

function buildAuthCookies(options: {
  baseUrl: string;
  projectId: string;
  refreshToken: string;
  accessToken: string;
}) {
  const appUrl = new URL(options.baseUrl);
  const isSecure = appUrl.protocol === "https:";
  const cookieUrl = new URL("/", appUrl).toString();
  const refreshName = `${isSecure ? "__Host-" : ""}stack-refresh-${options.projectId}--default`;
  const legacyRefreshName = `stack-refresh-${options.projectId}`;
  const refreshPayload = JSON.stringify({
    refresh_token: options.refreshToken,
    updated_at_millis: Date.now(),
  });
  const accessPayload = JSON.stringify([
    options.refreshToken,
    options.accessToken,
  ]);

  const nowSeconds = Math.floor(Date.now() / 1000);
  return [
    {
      name: legacyRefreshName,
      value: options.refreshToken,
      url: cookieUrl,
      expires: nowSeconds + 60 * 60 * 24 * 365,
    },
    {
      name: refreshName,
      value: refreshPayload,
      url: cookieUrl,
      expires: nowSeconds + 60 * 60 * 24 * 365,
    },
    {
      name: "stack-access",
      value: accessPayload,
      url: cookieUrl,
      expires: nowSeconds + 60 * 60 * 24,
    },
  ];
}

async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use?.baseURL ?? "http://localhost:5173";
  const serverEnv = {
    ...(await loadEnvFile(serverEnvPath)),
    ...(await loadEnvFile(`${serverEnvPath}.local`)),
  };
  const clientEnv = {
    ...(await loadEnvFile(clientEnvPath)),
    ...(await loadEnvFile(`${clientEnvPath}.local`)),
  };
  const bootstrapConfig = resolveStackAuthBootstrapConfig({
    processEnv: process.env,
    clientEnv,
    serverEnv,
  });
  const {
    email,
    password,
    projectId,
    secretServerKey,
    publishableClientKey,
    apiBaseUrl,
    localAuthEnabled,
    localAuthApiBaseUrl,
  } = bootstrapConfig;

  const readiness = e2eAuthReadiness(bootstrapConfig, process.env);
  if (readiness.kind === "invalid")
    throw new AuthReadinessError(readiness.message);
  const canUseServerAuth = readiness.kind === "server";
  const canUseUiAuth = readiness.kind === "ui";

  if (readiness.kind === "guest") {
    const staleStateExists = await access(authFile).then(
      () => true,
      () => false,
    );
    if (staleStateExists) {
      throw new AuthReadinessError(
        "No auth bootstrap is configured, but a previous Playwright auth state file exists. Configure fresh authentication or archive that file before a guest-only run; it will not be reused as proof.",
      );
    }
    console.log(
      "Playwright guest-only run: no authentication configured; authenticated coverage is not verified.",
    );
  }

  let launch: Promise<Browser> | undefined;
  let context: BrowserContext | undefined;
  const deadlineMs = 120000;
  try {
    const startup = await browserStartupReadiness(async () => {
      launch = chromium.launch({ timeout: deadlineMs });
      const browser = await launch;
      context = await browser.newContext({ baseURL });
      return context.newPage();
    }, deadlineMs);
    const outputDir = config.projects[0]?.outputDir ?? "test-results";
    await mkdir(outputDir, { recursive: true });
    await writeFile(
      path.join(outputDir, "browser-startup.json"),
      JSON.stringify(startup, null, 2) + "\n",
    );
    if (startup.kind === "failed" || !context) {
      throw new Error(
        `Browser startup failed (${startup.kind === "failed" ? startup.reason : "bootstrap"}) after ${startup.elapsedMs}ms ` +
          `(deadline ${startup.deadlineMs}ms). Check the Chromium installation, frontend build logs ` +
          "and landing route. HTTP readiness alone does not prove the app mounted. " +
          "Sanitized stage evidence: browser-startup.json in the Playwright output directory.",
      );
    }
    console.log(
      `Playwright browser startup verified: landing navigation visible after ${startup.elapsedMs}ms (deadline ${startup.deadlineMs}ms).`,
    );
    if (readiness.kind === "guest") return;
    const timeoutMs = config.projects[0]?.timeout ?? 30000;
    context.setDefaultNavigationTimeout(timeoutMs);
    let mode: { kind: "local"; userId: string } | { kind: "stack" } = {
      kind: "stack",
    };

    if (localAuthEnabled) {
      const page = await context.newPage();
      const localAuth = await bootstrapLocalDevAuth(localAuthApiBaseUrl);
      mode = { kind: "local", userId: localAuth.user_id };
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.evaluate(
        ([storageKey, session]) => {
          window.localStorage.setItem(storageKey, JSON.stringify(session));
        },
        [
          localDevAuthStorageKey,
          {
            userId: localAuth.user_id,
            email: localAuth.email,
            displayName: localAuth.display_name,
          },
        ] satisfies [
          string,
          { userId: string; email: string; displayName: string },
        ],
      );
    } else if (canUseServerAuth) {
      if (!projectId || !secretServerKey) {
        return;
      }

      const generatedEmail = `e2e-${randomUUID()}@example.test`;
      const resolvedEmail = email ?? generatedEmail;
      const baseUrl = `${apiBaseUrl}/api/v1`;
      const userId = await ensureUserId({
        baseUrl,
        projectId,
        secretServerKey,
        publishableClientKey,
        email: resolvedEmail,
      });
      const tokens = await createSession({
        baseUrl,
        projectId,
        secretServerKey,
        publishableClientKey,
        userId,
      });

      await context.addCookies(
        buildAuthCookies({
          baseUrl: baseURL,
          projectId,
          refreshToken: tokens.refreshToken,
          accessToken: tokens.accessToken,
        }),
      );
    } else if (canUseUiAuth) {
      if (!email || !password) {
        return;
      }
      const page = await context.newPage();
      await signInWithStack(page, email, password);
    }

    const page = await context.newPage();
    const readinessError = await browserAuthReadinessError(page, {
      mode,
      timeoutMs,
    });
    if (readinessError) throw readinessError;
    await mkdir(path.dirname(authFile), { recursive: true });
    await context.storageState({ path: authFile });
    console.log(
      `Playwright authenticated readiness verified (${mode.kind}): browser GET /api/workouts succeeded.`,
    );
  } finally {
    // Still close a late launch, without masking the recorded startup result.
    if (launch)
      await Promise.race([
        launch.then((browser) => browser.close()).catch(() => {}),
        delay(5000, undefined, { ref: false }),
      ]);
  }
}

export default globalSetup;

async function bootstrapLocalDevAuth(
  apiBaseUrl: string,
): Promise<LocalAuthBootstrapResponse> {
  const response = await fetch(`${apiBaseUrl}/dev/e2e/auth/bootstrap`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(
      `Failed to bootstrap local E2E auth: ${response.status} ${await response.text()}`,
    );
  }

  return (await response.json()) as LocalAuthBootstrapResponse;
}
