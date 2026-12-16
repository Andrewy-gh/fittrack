import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { StackProvider, StackTheme, useUser } from "@stackframe/react";
import { stackClientApp } from "./stack.ts";
import { ThemeProvider } from "./components/theme-provider.tsx";
import { getLocalDevRouteUser } from "./lib/local-dev-auth.ts";
import { createAppRouter } from "./router";
import { startWebVitalsReporting } from "./lib/web-vitals.ts";

import "./styles.css";

import { App } from "./app.tsx";

// Register the router instance for type safety
declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

// Render the app
const rootElement = document.getElementById("app");
if (rootElement && !rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement);

  function AppWithStack() {
    const user = useUser() ?? getLocalDevRouteUser();
    return <App user={user} />;
  }

  root.render(
    <StrictMode>
      {stackClientApp ? (
        <StackProvider app={stackClientApp}>
          <StackTheme>
            <ThemeProvider>
              <AppWithStack />
            </ThemeProvider>
          </StackTheme>
        </StackProvider>
      ) : (
        <ThemeProvider>
          <App user={null} />
        </ThemeProvider>
      )}
    </StrictMode>,
  );

  startWebVitalsReporting();
}
