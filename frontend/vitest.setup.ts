import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(cleanup);

// No test reaches a real backend: a developer's own API on this machine must not
// answer. A test that needs fetch stubs it (vi.stubGlobal).
globalThis.fetch = () => Promise.reject(new TypeError("no network in tests"));

// Coach asks once, before the first message, that the text about data is read (lib/data-step.ts).
// The tests of Coach are about what comes after it; tests/data-step.test.tsx takes this away.
vi.mock("@/lib/data-step", () => ({ dataSeen: () => true, noteDataSeen: () => {} }));
