import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_PREFERENCES,
  getPreferences,
  PREFERENCES_KEY,
  reloadPreferences,
  resetPreferences,
  setPreference,
} from "./preferences";

describe("preferences persistence", () => {
  beforeEach(() => {
    GlobalRegistrator.register();
    localStorage.clear();
    reloadPreferences();
  });

  afterEach(async () => {
    localStorage.clear();
    reloadPreferences();
    await GlobalRegistrator.unregister();
  });

  test("starts from defaults when storage is empty", () => {
    expect(getPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  test("persists each preference change immediately and restores on reload", () => {
    setPreference("sendKey", "mod-enter");
    setPreference("timeDisplay", "absolute");
    setPreference("expandReasoning", true);

    const raw = localStorage.getItem(`ao:${PREFERENCES_KEY}`);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toEqual({
      sendKey: "mod-enter",
      timeDisplay: "absolute",
      expandReasoning: true,
    });

    // Simulate a fresh page load reading from localStorage.
    expect(reloadPreferences()).toEqual({
      sendKey: "mod-enter",
      timeDisplay: "absolute",
      expandReasoning: true,
    });
  });

  test("ignores malformed or unknown values in storage", () => {
    localStorage.setItem(
      `ao:${PREFERENCES_KEY}`,
      JSON.stringify({ sendKey: "invalid", timeDisplay: 42, expandReasoning: "yes" }),
    );
    expect(reloadPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  test("resetPreferences restores defaults and writes them to storage", () => {
    setPreference("sendKey", "mod-enter");
    resetPreferences();
    expect(getPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(JSON.parse(localStorage.getItem(`ao:${PREFERENCES_KEY}`)!)).toEqual(DEFAULT_PREFERENCES);
  });
});
