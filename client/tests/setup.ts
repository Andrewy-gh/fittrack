// Setup for tests that need a DOM. The network guard must install first.
import "./setup.node";
import { beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";

// Clean up after each test
afterEach(() => {
  cleanup();
});

// jsdom provides localStorage, but we want to ensure it's clean before each test
beforeEach(() => {
  if (typeof window !== "undefined") window.localStorage.clear();
});
