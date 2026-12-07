/**
 * Chained CMS server TLS env (#274)
 *
 * The chained SDK refuses to start when NODE_TLS_REJECT_UNAUTHORIZED=0 is set
 * for a non-loopback base URL, so we must only set it for local Umbraco.
 */

import { describe, it, expect, afterEach } from "@jest/globals";
import { chainedTlsEnv, isWorkersRuntime } from "../mcp-servers.js";

describe("chainedTlsEnv", () => {
  it.each([
    "https://localhost:44391",
    "http://127.0.0.1:5000",
    "https://[::1]:44391",
  ])("disables TLS verification for loopback %s", (baseUrl) => {
    expect(chainedTlsEnv(baseUrl)).toEqual({ NODE_TLS_REJECT_UNAUTHORIZED: "0" });
  });

  it.each([
    "https://example.euwest01.umbraco.io",
    "https://www.example.com",
    "not a url",
  ])("leaves TLS verification on for %s", (baseUrl) => {
    expect(chainedTlsEnv(baseUrl)).toEqual({});
  });
});

/**
 * Workers-runtime detection (#408)
 *
 * workerd's node:process compat shim now provides a process.env, so
 * buildServers()'s old `!process.env` guard no longer catches the Workers
 * runtime on its own — it fell through to `findPackageJSON`, which workerd
 * doesn't implement. `isWorkersRuntime()` is the guard that must short-circuit
 * first, via Cloudflare's documented `navigator.userAgent` detection.
 */
describe("isWorkersRuntime", () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, "navigator", originalDescriptor);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  });

  it("detects the Cloudflare Workers runtime via navigator.userAgent", () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { userAgent: "Cloudflare-Workers" },
      configurable: true,
    });
    expect(isWorkersRuntime()).toBe(true);
  });

  it("returns false for Node's own navigator.userAgent", () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { userAgent: "Node.js/22" },
      configurable: true,
    });
    expect(isWorkersRuntime()).toBe(false);
  });

  it("returns false when navigator is undefined", () => {
    delete (globalThis as { navigator?: unknown }).navigator;
    expect(isWorkersRuntime()).toBe(false);
  });
});
