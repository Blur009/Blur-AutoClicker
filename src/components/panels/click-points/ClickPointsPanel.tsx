import { openUrl } from "@tauri-apps/plugin-opener";
import "../advanced/sections/shared.css";
import "./ClickPointsPanel.css";
import type { Settings } from "../../../store";
import ClickPointsContent from "./ClickPointsContent";

// App-specific entry path: the Anode site redirects this to the homepage and
// can count the visits as Blur AutoClicker referrals.
const ANODE_URL = "https://anode.blur009.com/BlurAutoClicker";

interface Props {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  showInfo: boolean;
  running: boolean;
  activeClickPointIndex: number | null;
  activeClickPointTick: number;
}

function ClickPointsPanel({
  settings,
  update,
  showInfo,
  running,
  activeClickPointIndex,
  activeClickPointTick,
}: Props) {
  return (
    <div className="adv-panel adv-panel-text">
      <div className="adv-col">
        <ClickPointsContent
          settings={settings}
          update={update}
          showInfo={showInfo}
          running={running}
          activeClickPointIndex={activeClickPointIndex}
          activeClickPointTick={activeClickPointTick}
        />
        {settings.anodeSectionEnabled ? (
          <div className="adv-sectioncontainer adv-anode-card">
            <div className="adv-anode-bg" aria-hidden="true" />
            <div className="adv-anode-copy">
              <span className="adv-card-title">Need more macro features</span>
              <span className="adv-anode-sub">Macro app developed by me</span>
            </div>
            <button
              type="button"
              className="adv-secondary-btn adv-anode-btn"
              onClick={() => void openUrl(ANODE_URL)}
            >
              Download Anode
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default ClickPointsPanel;
