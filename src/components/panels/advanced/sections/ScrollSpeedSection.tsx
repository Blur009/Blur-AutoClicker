import type { Settings } from "../../../../store";
import { SETTINGS_LIMITS } from "../../../../settingsSchema";
import { CardDivider, NumInput, RangeField } from "./shared";

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
}

export default function ScrollSpeedSection({ settings, update }: Props) {
  return (
    <div className="adv-sectioncontainer adv-basic-card">
      <div
        className="adv-card-header"
        style={{ minHeight: "var(--adv-control-height)" }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.5rem",
          }}
        >
          <span style={{ color: "var(--text-dim)" }}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4" />
            </svg>
          </span>
          <span className="adv-card-title">Scroll Timing</span>
        </div>
      </div>
      <CardDivider />
      <div className="adv-card-desc">
        Pauses randomly after each series. Max caps the randomized speed.
      </div>
      <div className="adv-row" style={{ gap: 8, justifyContent: "flex-end" }}>
        <RangeField
          label="Pause"
          low={settings.scrollPauseMin}
          high={settings.scrollPauseMax}
          limit={SETTINGS_LIMITS.scrollPauseMax}
          unit="ms"
          inputWidth="42px"
          onLowChange={(v) => update({ scrollPauseMin: v })}
          onHighChange={(v) => update({ scrollPauseMax: v })}
        />
        <span className="adv-label">Max</span>
        <div className="adv-numbox-sm">
          <NumInput
            value={settings.scrollMaxSpeed}
            onChange={(v) => update({ scrollMaxSpeed: v })}
            min={SETTINGS_LIMITS.scrollMaxSpeed.min}
            max={SETTINGS_LIMITS.scrollMaxSpeed.max}
            style={{ width: "34px" }}
            ariaLabel="Max scroll speed"
          />
          <span className="adv-unit">/s</span>
        </div>
      </div>
    </div>
  );
}
