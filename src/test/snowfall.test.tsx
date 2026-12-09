import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { SnowfallCanvas } from "react-snowfall";
import Snowfall from "../components/Snowfall";
import { installBrowserGlobals } from "./tauriHarness";

describe("snow focus pause", () => {
  beforeEach(() => {
    installBrowserGlobals();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(0);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pauses on blur and resumes on focus", () => {
    const pause = vi.spyOn(SnowfallCanvas.prototype, "pause");
    const play = vi.spyOn(SnowfallCanvas.prototype, "play");
    const view = render(<Snowfall amount={100} pauseWhenUnfocused />);

    const pausesBeforeBlur = pause.mock.calls.length;
    act(() => window.dispatchEvent(new Event("blur")));
    expect(pause.mock.calls.length).toBeGreaterThan(pausesBeforeBlur);

    const playsBeforeFocus = play.mock.calls.length;
    act(() => window.dispatchEvent(new Event("focus")));
    expect(play.mock.calls.length).toBeGreaterThan(playsBeforeFocus);

    view.unmount();
  });

  it("keeps running on blur when the pause toggle is off", () => {
    const pause = vi.spyOn(SnowfallCanvas.prototype, "pause");
    const view = render(<Snowfall amount={100} pauseWhenUnfocused={false} />);

    const pausesBeforeBlur = pause.mock.calls.length;
    act(() => window.dispatchEvent(new Event("blur")));
    expect(pause.mock.calls.length).toBe(pausesBeforeBlur);

    view.unmount();
  });

  it("pauses when the document becomes hidden", () => {
    const pause = vi.spyOn(SnowfallCanvas.prototype, "pause");
    const view = render(<Snowfall amount={100} pauseWhenUnfocused />);

    const pausesBeforeHide = pause.mock.calls.length;
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(pause.mock.calls.length).toBeGreaterThan(pausesBeforeHide);

    hidden.mockRestore();
    view.unmount();
  });
});
