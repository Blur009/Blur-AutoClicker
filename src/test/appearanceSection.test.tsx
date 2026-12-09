import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AppearanceSection from "../components/panels/settings/sections/AppearanceSection";
import { createDefaultSettings } from "../settingsSchema";
import type { Settings } from "../settingsSchema";
import type * as SeasonalModule from "../seasonal";
import { installBrowserGlobals, tauri } from "./tauriHarness";

vi.mock(
  "@tauri-apps/api/core",
  async () => (await import("./tauriHarness")).coreModule,
);

vi.mock(
  "@tauri-apps/plugin-dialog",
  async () => (await import("./tauriHarness")).dialogModule,
);

vi.mock("../seasonal", async (importOriginal) => ({
  ...(await importOriginal<typeof SeasonalModule>()),
  SNOW_SEASON_ACTIVE_AT_LAUNCH: true,
}));

beforeEach(() => {
  tauri.reset();
  installBrowserGlobals();
});

function setup(overrides: Partial<Settings> = {}) {
  const settings = { ...createDefaultSettings("0.0.0"), ...overrides };
  const update = vi.fn();
  const view = render(
    <AppearanceSection
      settings={settings}
      update={update}
      onOpenCustomizer={() => {}}
    />,
  );
  return { settings, update, ...view };
}

describe("snow amount", () => {
  it("hides the slider while snow is off", () => {
    setup({ snowEnabled: false });

    expect(screen.queryByLabelText("Snow amount")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Pause snow when unfocused"),
    ).not.toBeInTheDocument();
  });

  it("shows the slider under the toggle while snow is on", () => {
    setup({ snowEnabled: true, snowAmount: 137 });

    const slider = screen.getByLabelText("Snow amount");
    expect(slider).toHaveValue("137");
    expect(slider).toHaveAttribute("min", "1");
    expect(slider).toHaveAttribute("max", "250");
  });

  it("writes the selected amount", () => {
    const { update } = setup({ snowEnabled: true });

    fireEvent.change(screen.getByLabelText("Snow amount"), {
      target: { value: "175" },
    });

    expect(update).toHaveBeenCalledWith({ snowAmount: 175 });
  });

  it("writes the freeze toggle, which starts on", () => {
    const { update } = setup({ snowEnabled: true });

    fireEvent.click(screen.getByLabelText("Pause snow when unfocused"));

    expect(update).toHaveBeenCalledWith({ snowPauseWhenUnfocused: false });
  });
});
