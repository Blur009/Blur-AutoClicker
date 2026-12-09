import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultSettings, sanitizeSettings } from "../settingsSchema";
import { isSnowSeason } from "../seasonal";

const VERSION = "3.10.2";

describe("snow season", () => {
  it("runs from December 1 through January 31", () => {
    expect(isSnowSeason(new Date(2026, 11, 1))).toBe(true);
    expect(isSnowSeason(new Date(2026, 11, 31))).toBe(true);
    expect(isSnowSeason(new Date(2027, 0, 1))).toBe(true);
    expect(isSnowSeason(new Date(2027, 0, 31))).toBe(true);
  });

  it("is off for the rest of the year", () => {
    expect(isSnowSeason(new Date(2026, 10, 30))).toBe(false);
    expect(isSnowSeason(new Date(2027, 1, 1))).toBe(false);
  });

  it("defaults the snow setting on", () => {
    expect(createDefaultSettings(VERSION).snowEnabled).toBe(true);
  });

  it("defaults snow amount to 100 and clamps saved values", () => {
    expect(createDefaultSettings(VERSION).snowAmount).toBe(100);
    expect(sanitizeSettings({ snowAmount: 900 }, VERSION).snowAmount).toBe(250);
    expect(sanitizeSettings({ snowAmount: 0 }, VERSION).snowAmount).toBe(1);
    expect(sanitizeSettings({ snowAmount: 137 }, VERSION).snowAmount).toBe(137);
  });

  it("freezes snow when unfocused by default", () => {
    expect(createDefaultSettings(VERSION).snowPauseWhenUnfocused).toBe(true);
    expect(
      sanitizeSettings({ snowPauseWhenUnfocused: false }, VERSION)
        .snowPauseWhenUnfocused,
    ).toBe(false);
  });

  it("keeps a saved snow setting and fills a missing one", () => {
    expect(sanitizeSettings({ snowEnabled: false }, VERSION).snowEnabled).toBe(
      false,
    );
    expect(sanitizeSettings({}, VERSION).snowEnabled).toBe(true);
  });
});

describe("season at launch", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  it("captures an active season on January 31", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 0, 31, 23, 59, 59));
    vi.resetModules();

    // Dynamic import re-evaluates the module under the mocked launch clock.
    const seasonal = await import("../seasonal");
    expect(seasonal.SNOW_SEASON_ACTIVE_AT_LAUNCH).toBe(true);
  });

  it("captures an inactive season on February 1", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 1, 1, 0, 0, 1));
    vi.resetModules();

    // Dynamic import re-evaluates the module under the mocked launch clock.
    const seasonal = await import("../seasonal");
    expect(seasonal.SNOW_SEASON_ACTIVE_AT_LAUNCH).toBe(false);
  });
});
