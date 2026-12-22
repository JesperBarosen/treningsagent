import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// No test reaches a real backend: a developer's own API on this machine must not
// answer. A test that needs fetch stubs it (vi.stubGlobal).
globalThis.fetch = () => Promise.reject(new TypeError("no network in tests"));
