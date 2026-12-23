import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AdvancedPanel from "../components/panels/advanced/AdvancedPanel";
import SimplePanel from "../components/panels/SimplePanel";
import {
  buildPresetSnapshot,
  createDefaultSettings,
  getPresetSummary,
  sanitizePresetSnapshot,
  sanitizeSettings,
  type Settings,
} from "../settingsSchema";

const defaults = createDefaultSettings("0.0.0");
const scrollSettings: Settings = { ...defaults, inputType: "scroll" };

describe("scroll mode settings", () => {
  it("survives a settings and preset round trip", () => {
    const saved = sanitizeSettings(
      { ...scrollSettings, scrollUpMax: 20, scrollMaxSpeed: 99999 },
      "0.0.0",
    );
    expect(saved.inputType).toBe("scroll");
    expect(saved.scrollUpMax).toBe(20);
    expect(saved.scrollMaxSpeed).toBe(1000);

    const preset = sanitizePresetSnapshot(
      buildPresetSnapshot(saved),
      buildPresetSnapshot(defaults),
    );
    expect(preset.inputType).toBe("scroll");
    expect(preset.scrollUpMax).toBe(20);
    expect(getPresetSummary(preset)).toContain("Scroll");
  });

  it("fills defaults for presets saved before scroll mode", () => {
    const preset = sanitizePresetSnapshot(
      { inputType: "mouse" },
      buildPresetSnapshot(defaults),
    );
    expect(preset).toMatchObject({
      scrollUpMin: 3,
      scrollUpMax: 8,
      scrollDownMin: 3,
      scrollDownMax: 8,
      scrollMaxSpeed: 50,
      scrollPauseMin: 200,
      scrollPauseMax: 800,
    });
  });
});

describe("scroll mode panels", () => {
  it("swaps Duty Cycle for the scroll controls in both panels", () => {
    const update = vi.fn();
    const advanced = render(
      <AdvancedPanel settings={scrollSettings} update={update} />,
    );
    expect(screen.queryByText("Duty Cycle")).toBeNull();
    fireEvent.change(screen.getByLabelText("Pause maximum"), {
      target: { value: "900" },
    });
    expect(update).toHaveBeenLastCalledWith({ scrollPauseMax: 900 });
    fireEvent.change(screen.getByLabelText("Down maximum"), {
      target: { value: "0" },
    });
    expect(update).toHaveBeenLastCalledWith({ scrollDownMax: 0 });
    advanced.unmount();

    render(<SimplePanel settings={scrollSettings} update={update} />);
    expect(screen.queryByText("Duty Cycle")).toBeNull();
    fireEvent.change(screen.getByLabelText("Max Speed"), {
      target: { value: "12.7" },
    });
    expect(update).toHaveBeenLastCalledWith({ scrollMaxSpeed: 12 });
  });

  it("does not offer Hold while scrolling", () => {
    const { rerender } = render(
      <SimplePanel settings={defaults} update={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Rate/ }));
    expect(screen.getAllByText("Hold").length).toBe(1);

    rerender(<SimplePanel settings={scrollSettings} update={vi.fn()} />);
    expect(screen.queryByText("Hold")).toBeNull();
  });

  it("restores the click speed when leaving Hold for scroll", () => {
    const update = vi.fn();
    render(
      <SimplePanel
        settings={{
          ...defaults,
          dutyCycleMode: "Hold",
          clickSpeed: 1,
          clickInterval: "d",
          savedClickSpeed: 12,
          savedClickInterval: "s",
        }}
        update={update}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Scroll" }));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        inputType: "scroll",
        dutyCycleMode: "Click",
        clickSpeed: 12,
        clickInterval: "s",
      }),
    );
  });
});
