import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Settings, TimeLimitUnit } from "../../../../store";

import {
  SETTINGS_LIMITS,
  TIME_LIMIT_UNIT_OPTIONS,
} from "../../../../settingsSchema";
import { CardDivider, Disableable, NumInput, ToggleBtn } from "./shared";

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  flash?: boolean;
}

export default function LimitsSection({
  settings,
  update,
  flash = false,
}: Props) {
  const [mode, setMode] = useState<"clicks" | "time">("clicks");
  const effectiveMode: "clicks" | "time" =
    settings.timeLimitEnabled !== settings.clickLimitEnabled
      ? settings.timeLimitEnabled
        ? "time"
        : "clicks"
      : mode;

  const updateRef = useRef(update);
  const isClicksModeRef = useRef(effectiveMode === "clicks");

  useLayoutEffect(() => {
    updateRef.current = update;
    isClicksModeRef.current = effectiveMode === "clicks";
  });

  useEffect(() => {
    if (settings.clickLimitEnabled && settings.timeLimitEnabled) {
      if (effectiveMode === "clicks") {
        updateRef.current({ timeLimitEnabled: false });
      } else {
        updateRef.current({ clickLimitEnabled: false });
      }
    }
  }, [settings.clickLimitEnabled, settings.timeLimitEnabled, effectiveMode]);

  const isClicksMode = effectiveMode === "clicks";
  const activeEnabled = isClicksMode
    ? settings.clickLimitEnabled
    : settings.timeLimitEnabled;
  const activeUnavailableReason = isClicksMode
    ? "Enable Limits to stop after this many clicks."
    : "Enable Limits to stop after this much time.";

  const handleModeChange = (nextMode: "clicks" | "time") => {
    const wasEnabled = activeEnabled;
    setMode(nextMode);
    if (nextMode === "clicks") {
      update({
        clickLimitEnabled: wasEnabled,
        timeLimitEnabled: false,
      });
    } else {
      update({
        timeLimitEnabled: wasEnabled,
        clickLimitEnabled: false,
      });
    }
  };

  const handleToggleChange = (nextValue: boolean) => {
    if (isClicksModeRef.current) {
      update({
        clickLimitEnabled: nextValue,
        timeLimitEnabled: false,
      });
    } else {
      update({
        timeLimitEnabled: nextValue,
        clickLimitEnabled: false,
      });
    }
  };

  return (
    <div
      className={`adv-sectioncontainer adv-basic-card${flash ? " adv-card--limits-flash" : ""}`}
    >
      <div className="adv-card-header">
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.5rem",
          }}
        >
          <span style={{ color: "var(--text-dim)" }}>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
            </svg>
          </span>
          <span className="adv-card-title">Limits</span>
        </div>
        <ToggleBtn value={activeEnabled} onChange={handleToggleChange} />
      </div>
      <CardDivider />
      <Disableable
        enabled={activeEnabled}
        disabledReason={activeUnavailableReason}
      >
        <div className="adv-card-desc">
          Stops the clicker after a set number of clicks or a set time.
        </div>
        <div
          className="adv-row"
          style={{
            gap: 6,
            marginTop: 6,
            width: "100%",
            justifyContent: "flex-end",
          }}
        >
          <div className="adv-row" style={{ gap: 6, marginLeft: "auto" }}>
            {isClicksMode ? (
              <div className="adv-numbox-sm">
                <NumInput
                  value={settings.clickLimit}
                  onChange={(v) => update({ clickLimit: v })}
                  min={SETTINGS_LIMITS.clickLimit.min}
                  style={{ width: "89px", textAlign: "right" }}
                />
                <span className="adv-unit">clicks</span>
              </div>
            ) : (
              <>
                <div className="adv-numbox-sm">
                  <NumInput
                    value={settings.timeLimit}
                    onChange={(v) => update({ timeLimit: v })}
                    min={SETTINGS_LIMITS.timeLimit.min}
                    style={{ width: "38px", textAlign: "right" }}
                    allowDecimal
                  />
                </div>
                <div className="adv-seg-group">
                  {TIME_LIMIT_UNIT_OPTIONS.map(
                    (timeLimitUnitOption: string) => (
                      <button
                        key={timeLimitUnitOption}
                        className={`adv-seg-btn-dynamic ${settings.timeLimitUnit === timeLimitUnitOption ? "active" : ""}`}
                        onClick={() =>
                          update({
                            timeLimitUnit: timeLimitUnitOption as TimeLimitUnit,
                          })
                        }
                      >
                        {timeLimitUnitOption}
                      </button>
                    ),
                  )}
                </div>
              </>
            )}
            <div className="adv-seg-group">
              <button
                type="button"
                className={`adv-seg-btn ${isClicksMode ? "active" : ""}`}
                onClick={() => handleModeChange("clicks")}
              >
                Click
              </button>
              <button
                type="button"
                className={`adv-seg-btn ${!isClicksMode ? "active" : ""}`}
                onClick={() => handleModeChange("time")}
              >
                Time
              </button>
            </div>
          </div>
        </div>
      </Disableable>
    </div>
  );
}
