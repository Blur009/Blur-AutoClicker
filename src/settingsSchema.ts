import { DEFAULT_ACCENT_HEX, sanitizeThemeProfiles } from "./themeModel";
import { sanitizeRecentSoundPaths } from "./soundRecents";
import { SOUND_TRIM_MAX_MS } from "./soundTrim";
import type { ThemeProfile } from "./themeModel";

export type ClickInterval = "s" | "m" | "h" | "d";
export type MouseButton = "Left" | "Middle" | "Right";
export type InputType = "mouse" | "keyboard" | "scroll";
export type KeyboardKeyCase = "lower" | "upper";
export type ClickMode = "Toggle" | "Hold";
export type DutyCycleMode = "Click" | "Hold";
export type TimeLimitUnit = "s" | "m" | "h";
export type SavedPanel = "simple" | "advanced" | "zones" | "click-points";
export type Theme = "dark" | "light" | "custom";
export type IconTheme = "auto" | "dark" | "light";
export type IconColor = "theme" | "default";
export type PresetId = string;
export type RateInputMode = "rate" | "duration";
export type ProcessListMode = "whitelist" | "blacklist";
export type IndicatorCorner =
  "top-right" | "top-left" | "bottom-right" | "bottom-left";
export type IndicatorColorMode = "theme" | "black" | "white" | "custom";
export type IndicatorCountdownMode = "plain" | "short" | "words";
export type IndicatorBackgroundMode = "off" | "card" | "shadow";

const INT32_MIN: number = -2147483648;
const INT32_MAX: number = 2147483647;
const STOP_ZONE_OFFSET_LIMIT = 99999;
const STOP_ZONE_SIZE_LIMIT = 99999;
export const STOP_ZONE_MAX_COUNT = 64;

export interface ProcessListEntry {
  name: string;
  enabled: boolean;
}

export interface ClickPoint {
  id: string;
  x: number;
  y: number;
  clicks: number;
  radius: number;
}

export interface StopZone {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  action: "stop" | "pause" | "start";
}

export const DEFAULT_ACCENT_COLOR = DEFAULT_ACCENT_HEX;
export const DEFAULT_FONT_FAMILY = "RobotoFlex";
export const DEFAULT_TITLE_FONT = "Pristina";
export const PRESET_NAME_MAX_LENGTH = 40;
export const DEFAULT_MAX_CLICK_SPEED = 500;
export const EXTENDED_MAX_CLICK_SPEED = 1000;
export const UI_SCALE_MIN = 25;
export const UI_SCALE_MAX = 300;
export const UI_SCALE_DEFAULT = 100;

export const CLICK_INTERVAL_OPTIONS = [
  { value: "s", label: "Second" },
  { value: "m", label: "Minute" },
  { value: "h", label: "Hour" },
  { value: "d", label: "Day" },
] as const satisfies ReadonlyArray<{ value: ClickInterval; label: string }>;

export const INPUT_TYPES = [
  "mouse",
  "keyboard",
  "scroll",
] as const satisfies ReadonlyArray<InputType>;
export const MODE_OPTIONS = [
  "Toggle",
  "Hold",
] as const satisfies ReadonlyArray<ClickMode>;
export const DUTY_CYCLE_MODE_OPTIONS = [
  "Click",
  "Hold",
] as const satisfies ReadonlyArray<DutyCycleMode>;
export const MOUSE_BUTTON_OPTIONS = [
  "Left",
  "Middle",
  "Right",
] as const satisfies ReadonlyArray<MouseButton>;
export const TIME_LIMIT_UNIT_OPTIONS = [
  "s",
  "m",
  "h",
] as const satisfies ReadonlyArray<TimeLimitUnit>;
export const THEME_OPTIONS = [
  "dark",
  "light",
  "custom",
] as const satisfies ReadonlyArray<Theme>;
export const INDICATOR_CORNER_OPTIONS = [
  "top-right",
  "top-left",
  "bottom-right",
  "bottom-left",
] as const satisfies ReadonlyArray<IndicatorCorner>;
export const INDICATOR_COLOR_MODE_OPTIONS = [
  "theme",
  "black",
  "white",
  "custom",
] as const satisfies ReadonlyArray<IndicatorColorMode>;
export const INDICATOR_COUNTDOWN_MODE_OPTIONS = [
  "plain",
  "short",
  "words",
] as const satisfies ReadonlyArray<IndicatorCountdownMode>;
export const INDICATOR_BACKGROUND_MODE_OPTIONS = [
  "off",
  "card",
  "shadow",
] as const satisfies ReadonlyArray<IndicatorBackgroundMode>;

type LimitDef = {
  min?: number;
  max?: number;
};

type UiControl =
  | "toggle"
  | "select"
  | "number"
  | "color"
  | "text"
  | "hotkey"
  | "key"
  | "custom";

type FieldDef<T> = {
  default: T;
  limit?: LimitDef;
  ui?: {
    section:
      | "core"
      | "limits"
      | "failsafe"
      | "behavior"
      | "startup"
      | "appearance"
      | "keybinds"
      | "presets"
      | "sounds";
    control: UiControl;
  };
};

function createClickPointId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `cp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
}

export function createStopZoneId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `sz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
}

//Houses all options that get saved when making presets in the settings pannel
const PRESET_FIELDS = {
  clickSpeed: {
    default: 25,
    limit: { min: 1, max: EXTENDED_MAX_CLICK_SPEED },
    ui: { section: "core", control: "number" },
  },
  clickInterval: {
    default: "s" as ClickInterval,
    ui: { section: "core", control: "select" },
  },
  inputType: {
    default: "mouse" as InputType,
    ui: { section: "core", control: "select" },
  },
  keyboardKey: {
    default: "",
    ui: { section: "core", control: "key" },
  },
  keyboardKeyCase: {
    default: "lower" as KeyboardKeyCase,
    ui: { section: "core", control: "toggle" },
  },
  mouseButton: {
    default: "Left" as MouseButton,
    ui: { section: "core", control: "select" },
  },
  mode: {
    default: "Toggle" as ClickMode,
    ui: { section: "core", control: "select" },
  },
  hotkey: {
    default: "ctrl+y",
    ui: { section: "core", control: "hotkey" },
  },
  dutyCycleMode: {
    default: "Click" as DutyCycleMode,
    ui: { section: "core", control: "select" },
  },
  dutyCycleEnabled: {
    default: true,
    ui: { section: "limits", control: "toggle" },
  },
  dutyCycle: {
    default: 45,
    limit: { min: 0, max: 100 },
    ui: { section: "limits", control: "number" },
  },
  speedRandomizationEnabled: {
    default: true,
    ui: { section: "limits", control: "toggle" },
  },
  speedRandomization: {
    default: 35,
    limit: { min: 0, max: 200 },
    ui: { section: "limits", control: "number" },
  },
  doubleClickEnabled: {
    default: false,
    ui: { section: "limits", control: "toggle" },
  },
  scrollUpMin: {
    default: 3,
    limit: { min: 0, max: 999 },
    ui: { section: "core", control: "number" },
  },
  scrollUpMax: {
    default: 8,
    limit: { min: 0, max: 999 },
    ui: { section: "core", control: "number" },
  },
  scrollDownMin: {
    default: 3,
    limit: { min: 0, max: 999 },
    ui: { section: "core", control: "number" },
  },
  scrollDownMax: {
    default: 8,
    limit: { min: 0, max: 999 },
    ui: { section: "core", control: "number" },
  },
  scrollMaxSpeed: {
    default: 50,
    limit: { min: 1, max: 1000 },
    ui: { section: "core", control: "number" },
  },
  scrollPauseMin: {
    default: 200,
    limit: { min: 0, max: 60000 },
    ui: { section: "core", control: "number" },
  },
  scrollPauseMax: {
    default: 800,
    limit: { min: 0, max: 60000 },
    ui: { section: "core", control: "number" },
  },
  clickLimitEnabled: {
    default: false,
    ui: { section: "limits", control: "toggle" },
  },
  clickLimit: {
    default: 1000,
    limit: { min: 1, max: 100_000_000 },
    ui: { section: "limits", control: "number" },
  },
  timeLimitEnabled: {
    default: false,
    ui: { section: "limits", control: "toggle" },
  },
  timeLimit: {
    default: 60,
    limit: { min: 1 },
    ui: { section: "limits", control: "number" },
  },
  timeLimitUnit: {
    default: "s" as TimeLimitUnit,
    ui: { section: "limits", control: "select" },
  },
  cornerStopEnabled: {
    default: true,
    ui: { section: "failsafe", control: "toggle" },
  },
  cornerStopTL: {
    default: 50,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  cornerStopTR: {
    default: 50,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  cornerStopBL: {
    default: 50,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  cornerStopBR: {
    default: 50,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  edgeStopEnabled: {
    default: true,
    ui: { section: "failsafe", control: "toggle" },
  },
  edgeStopTop: {
    default: 40,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  edgeStopBottom: {
    default: 40,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  edgeStopLeft: {
    default: 40,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  edgeStopRight: {
    default: 40,
    limit: { min: 0, max: 10000 },
    ui: { section: "failsafe", control: "number" },
  },
  clickPointsEnabled: {
    default: false,
    ui: { section: "core", control: "toggle" },
  },
  stopZonesEnabled: {
    default: false,
    ui: { section: "failsafe", control: "toggle" },
  },
  stopWhenComplete: {
    default: false,
    ui: { section: "core", control: "toggle" },
  },
  clickPoints: {
    default: [] as ClickPoint[],
    ui: { section: "core", control: "custom" },
  },
  processListEnabled: {
    default: false,
    ui: { section: "failsafe", control: "toggle" },
  },
  processListMode: {
    default: "whitelist" as ProcessListMode,
    ui: { section: "failsafe", control: "select" },
  },
  processListEntries: {
    default: [] as ProcessListEntry[],
    ui: { section: "failsafe", control: "custom" },
  },
} satisfies Record<string, FieldDef<unknown>>;

//All Other settings that do not need to be saved by presets go here.
const SETTINGS_ONLY_FIELDS = {
  elevationNoticeEnabled: {
    default: true,
    ui: { section: "behavior", control: "toggle" },
  },
  onboardingCompleted: {
    default: false,
    ui: { section: "behavior", control: "toggle" },
  },
  alwaysRunAsAdmin: {
    default: false,
    ui: { section: "startup", control: "toggle" },
  },
  clickSoundEnabled: {
    default: false,
    ui: { section: "sounds", control: "toggle" },
  },
  clickSoundPath: {
    default: "",
    ui: { section: "sounds", control: "custom" },
  },
  clickSoundVolume: {
    default: 50,
    limit: { min: 0, max: 100 },
    ui: { section: "sounds", control: "number" },
  },
  clickSoundAllowFastRate: {
    default: false,
    ui: { section: "sounds", control: "toggle" },
  },
  enableSoundTrimStart: {
    default: 0,
    limit: { min: 0, max: SOUND_TRIM_MAX_MS },
    ui: { section: "sounds", control: "custom" },
  },
  enableSoundTrimEnd: {
    default: 0,
    limit: { min: 0, max: SOUND_TRIM_MAX_MS },
    ui: { section: "sounds", control: "custom" },
  },
  disableSoundTrimStart: {
    default: 0,
    limit: { min: 0, max: SOUND_TRIM_MAX_MS },
    ui: { section: "sounds", control: "custom" },
  },
  disableSoundTrimEnd: {
    default: 0,
    limit: { min: 0, max: SOUND_TRIM_MAX_MS },
    ui: { section: "sounds", control: "custom" },
  },
  clickSoundTrimStart: {
    default: 0,
    limit: { min: 0, max: SOUND_TRIM_MAX_MS },
    ui: { section: "sounds", control: "custom" },
  },
  clickSoundTrimEnd: {
    default: 0,
    limit: { min: 0, max: SOUND_TRIM_MAX_MS },
    ui: { section: "sounds", control: "custom" },
  },
  recentSoundPaths: {
    default: [] as string[],
    ui: { section: "sounds", control: "custom" },
  },
  fancyTitle: {
    default: false,
    ui: { section: "appearance", control: "toggle" },
  },
  anodeSectionEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  titleFont: {
    default: DEFAULT_TITLE_FONT,
    ui: { section: "appearance", control: "select" },
  },
  fontFamily: {
    default: DEFAULT_FONT_FAMILY,
    ui: { section: "appearance", control: "select" },
  },
  rateInputMode: {
    default: "rate" as RateInputMode,
    ui: { section: "core", control: "select" },
  },
  durationHours: {
    default: 0,
    limit: { min: 0, max: 999 },
    ui: { section: "limits", control: "number" },
  },
  durationMinutes: {
    default: 0,
    limit: { min: 0, max: 59 },
    ui: { section: "limits", control: "number" },
  },
  durationSeconds: {
    default: 0,
    limit: { min: 0, max: 59 },
    ui: { section: "limits", control: "number" },
  },
  durationMilliseconds: {
    default: 40,
    limit: { min: 0, max: 999 },
    ui: { section: "limits", control: "number" },
  },
  savedClickSpeed: {
    default: 25,
    limit: { min: 1 },
    ui: { section: "limits", control: "number" },
  },
  savedClickInterval: {
    default: "s" as ClickInterval,
    ui: { section: "limits", control: "select" },
  },
  savedDutyCycle: {
    default: 45,
    limit: { min: 0, max: 100 },
    ui: { section: "limits", control: "number" },
  },
  savedDurationMs: {
    default: 40,
    limit: { min: 0 },
    ui: { section: "limits", control: "number" },
  },
  stopZones: {
    default: [] as StopZone[],
    ui: { section: "failsafe", control: "custom" },
  },
  disableScreenshots: {
    default: false,
    ui: { section: "behavior", control: "toggle" },
  },
  advancedSettingsEnabled: {
    default: true,
    ui: { section: "behavior", control: "toggle" },
  },
  lastPanel: {
    default: "simple" as SavedPanel,
    ui: { section: "behavior", control: "select" },
  },
  showStopReason: {
    default: true,
    ui: { section: "behavior", control: "toggle" },
  },
  showStopOverlay: {
    default: true,
    ui: { section: "behavior", control: "toggle" },
  },
  strictHotkeyModifiers: {
    default: false,
    ui: { section: "behavior", control: "toggle" },
  },
  taskSwitcherStopEnabled: {
    default: true,
    ui: { section: "behavior", control: "toggle" },
  },
  extendedClickSpeedLimit: {
    default: false,
    ui: { section: "behavior", control: "toggle" },
  },
  minimizeToTray: {
    default: false,
    ui: { section: "startup", control: "toggle" },
  },
  rememberWindowPosition: {
    default: true,
    ui: { section: "startup", control: "toggle" },
  },
  windowPosition: {
    default: { x: null, y: null } as { x: number | null; y: number | null },
  },
  theme: {
    default: "dark" as Theme,
    ui: { section: "appearance", control: "select" },
  },
  themeProfiles: {
    default: [] as ThemeProfile[],
    ui: { section: "appearance", control: "custom" },
  },
  activeThemeProfileId: {
    default: "",
    ui: { section: "appearance", control: "custom" },
  },
  snowEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  snowAmount: {
    default: 100,
    limit: { min: 1, max: 250 },
    ui: { section: "appearance", control: "number" },
  },
  snowPauseWhenUnfocused: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  alwaysOnTop: {
    default: false,
    ui: { section: "behavior", control: "toggle" },
  },
  newClickPointClicks: {
    default: 1,
    limit: { min: 1, max: 999999 },
    ui: { section: "behavior", control: "number" },
  },
  newClickPointRadius: {
    default: 0,
    limit: { min: 0, max: 9999 },
    ui: { section: "behavior", control: "number" },
  },
  accentColor: {
    default: DEFAULT_ACCENT_COLOR,
    ui: { section: "appearance", control: "color" },
  },
  indicatorEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  indicatorCorner: {
    default: "top-right" as IndicatorCorner,
    ui: { section: "appearance", control: "select" },
  },
  indicatorColorMode: {
    default: "theme" as IndicatorColorMode,
    ui: { section: "appearance", control: "select" },
  },
  indicatorCustomColor: {
    default: "#ffffff",
    ui: { section: "appearance", control: "color" },
  },
  indicatorSize: {
    default: 32,
    limit: { min: 16, max: 512 },
    ui: { section: "appearance", control: "number" },
  },
  indicatorOffsetX: {
    default: 24,
    limit: { min: 0, max: 4000 },
    ui: { section: "appearance", control: "number" },
  },
  indicatorOffsetY: {
    default: 24,
    limit: { min: 0, max: 4000 },
    ui: { section: "appearance", control: "number" },
  },
  indicatorFlashEnabled: {
    default: false,
    ui: { section: "appearance", control: "toggle" },
  },
  indicatorFlashDim: {
    default: 25,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  indicatorCountdownEnabled: {
    default: false,
    ui: { section: "appearance", control: "toggle" },
  },
  indicatorCountdownMode: {
    default: "words" as IndicatorCountdownMode,
    ui: { section: "appearance", control: "select" },
  },
  indicatorBackgroundMode: {
    default: "card" as IndicatorBackgroundMode,
    ui: { section: "appearance", control: "select" },
  },
  indicatorBackgroundStrength: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundImage: {
    default: "",
    ui: { section: "appearance", control: "custom" },
  },
  backgroundOpacity: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  windowOpacity: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelOpacity: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelBlur: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundBlur: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  presets: {
    default: [] as PresetDefinition[],
    ui: { section: "presets", control: "custom" },
  },
  activePresetId: {
    default: null as PresetId | null,
    ui: { section: "presets", control: "custom" },
  },
  keybindSimple: {
    default: "Digit1",
    ui: { section: "keybinds", control: "key" },
  },
  keybindAdvanced: {
    default: "Digit2",
    ui: { section: "keybinds", control: "key" },
  },
  keybindZones: {
    default: "Digit3",
    ui: { section: "keybinds", control: "key" },
  },
  keybindClickPoints: {
    default: "Digit4",
    ui: { section: "keybinds", control: "key" },
  },
  keybindSettings: {
    default: "Digit5",
    ui: { section: "keybinds", control: "key" },
  },
  keybindMode: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindInputType: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindDoubleClick: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindDutyCycleMode: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindSpeedRandomization: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindLimits: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindCornerStop: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindEdgeStop: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindStopZones: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindToggleClickPoints: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindStopWhenComplete: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  keybindMaster: {
    default: "",
    ui: { section: "keybinds", control: "key" },
  },
  masterKeybindMode: {
    default: "toggle" as "toggle" | "hold",
    ui: { section: "keybinds", control: "select" },
  },
  perPageAppearance: {
    default: false,
    ui: { section: "appearance", control: "toggle" },
  },
  backgroundImageSimple: {
    default: "",
    ui: { section: "appearance", control: "custom" },
  },
  backgroundOpacitySimple: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  windowOpacitySimple: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelOpacitySimple: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelBlurSimple: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundBlurSimple: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundImageAdvanced: {
    default: "",
    ui: { section: "appearance", control: "custom" },
  },
  backgroundOpacityAdvanced: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  windowOpacityAdvanced: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelOpacityAdvanced: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelBlurAdvanced: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundBlurAdvanced: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundImageZones: {
    default: "",
    ui: { section: "appearance", control: "custom" },
  },
  backgroundOpacityZones: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  windowOpacityZones: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelOpacityZones: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelBlurZones: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundBlurZones: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundImageClickPoints: {
    default: "",
    ui: { section: "appearance", control: "custom" },
  },
  backgroundOpacityClickPoints: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  windowOpacityClickPoints: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelOpacityClickPoints: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelBlurClickPoints: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundBlurClickPoints: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundImageSettings: {
    default: "",
    ui: { section: "appearance", control: "custom" },
  },
  backgroundOpacitySettings: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  windowOpacitySettings: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelOpacitySettings: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "appearance", control: "number" },
  },
  panelBlurSettings: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  backgroundBlurSettings: {
    default: 0,
    limit: { min: 0, max: 20 },
    ui: { section: "appearance", control: "number" },
  },
  taskbarIconEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  taskbarIconTheme: {
    default: "auto" as IconTheme,
    ui: { section: "appearance", control: "select" },
  },
  taskbarIconColor: {
    default: "theme" as IconColor,
    ui: { section: "appearance", control: "select" },
  },
  statusBarEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  statusBarPresetEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  statusBarSoundEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  statusBarScaleEnabled: {
    default: true,
    ui: { section: "appearance", control: "toggle" },
  },
  donationClicksMilestone: {
    default: 0,
    limit: { min: 0, max: 1_000_000_000 },
    ui: { section: "core", control: "number" },
  },
  donationTimeMilestone: {
    default: 0,
    limit: { min: 0, max: 10_000_000 },
    ui: { section: "core", control: "number" },
  },
  uiScale: {
    default: UI_SCALE_DEFAULT,
    limit: { min: UI_SCALE_MIN, max: UI_SCALE_MAX },
    ui: { section: "appearance", control: "number" },
  },
  enableSoundEnabled: {
    default: true,
    ui: { section: "sounds", control: "toggle" },
  },
  enableSoundPath: {
    default: "",
    ui: { section: "sounds", control: "custom" },
  },
  enableSoundVolume: {
    default: 50,
    limit: { min: 0, max: 100 },
    ui: { section: "sounds", control: "number" },
  },
  disableSoundEnabled: {
    default: true,
    ui: { section: "sounds", control: "toggle" },
  },
  disableSoundPath: {
    default: "",
    ui: { section: "sounds", control: "custom" },
  },
  disableSoundVolume: {
    default: 50,
    limit: { min: 0, max: 100 },
    ui: { section: "sounds", control: "number" },
  },
  soundVolume: {
    default: 100,
    limit: { min: 0, max: 100 },
    ui: { section: "sounds", control: "number" },
  },
  soundMuted: {
    default: false,
    ui: { section: "sounds", control: "toggle" },
  },
} satisfies Record<string, FieldDef<unknown>>;

type DefaultValues<F extends Record<string, FieldDef<unknown>>> = {
  [K in keyof F]: F[K]["default"];
};

function defaultsFromFields<F extends Record<string, FieldDef<unknown>>>(
  fields: F,
): DefaultValues<F> {
  const output: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(fields)) {
    output[key] = Array.isArray(def.default)
      ? def.default.slice()
      : def.default;
  }
  return output as DefaultValues<F>;
}

type LimitKeys<F extends Record<string, FieldDef<unknown>>> = {
  [K in keyof F]: Exclude<F[K]["limit"], undefined> extends never ? never : K;
}[keyof F];

function limitsFromFields<F extends Record<string, FieldDef<unknown>>>(
  fields: F,
): { [K in LimitKeys<F>]: LimitDef } {
  const output = {} as { [K in LimitKeys<F>]: LimitDef };

  for (const key of Object.keys(fields) as Array<keyof F>) {
    const limit = fields[key].limit;
    if (limit !== undefined) {
      (output as Record<string, LimitDef>)[key as string] = limit;
    }
  }

  return output;
}

type PresetFieldValues = DefaultValues<typeof PRESET_FIELDS>;
type SettingsOnlyFieldValues = DefaultValues<typeof SETTINGS_ONLY_FIELDS>;

export type PresetSnapshot = PresetFieldValues;

export interface PresetDefinition {
  id: PresetId;
  name: string;
  createdAt: string;
  updatedAt: string;
  settings: PresetSnapshot;
}

export type Settings = PresetFieldValues &
  SettingsOnlyFieldValues & {
    version: string;
  };

export const FACTORY_PRESETS: PresetDefinition[] = [
  {
    id: "factory-standard",
    name: "Standard Clicking",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
    settings: {
      clickSpeed: 25,
      clickInterval: "s",
      inputType: "mouse",
      keyboardKey: "",
      keyboardKeyCase: "lower",
      mouseButton: "Left",
      mode: "Toggle",
      hotkey: "ctrl+y",
      dutyCycleMode: "Click",
      dutyCycleEnabled: true,
      dutyCycle: 45,
      speedRandomizationEnabled: true,
      speedRandomization: 35,
      doubleClickEnabled: false,
      scrollUpMin: 3,
      scrollUpMax: 8,
      scrollDownMin: 3,
      scrollDownMax: 8,
      scrollMaxSpeed: 50,
      scrollPauseMin: 200,
      scrollPauseMax: 800,
      clickLimitEnabled: false,
      clickLimit: 1000,
      timeLimitEnabled: false,
      timeLimit: 60,
      timeLimitUnit: "s",
      cornerStopEnabled: true,
      cornerStopTL: 50,
      cornerStopTR: 50,
      cornerStopBL: 50,
      cornerStopBR: 50,
      edgeStopEnabled: true,
      edgeStopTop: 40,
      edgeStopBottom: 40,
      edgeStopLeft: 40,
      edgeStopRight: 40,
      clickPointsEnabled: false,
      stopZonesEnabled: false,
      stopWhenComplete: false,
      clickPoints: [],
      processListEnabled: false,
      processListMode: "whitelist",
      processListEntries: [],
    },
  },
  {
    id: "factory-rapid",
    name: "Rapid Fire",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
    settings: {
      clickSpeed: 100,
      clickInterval: "s",
      inputType: "mouse",
      keyboardKey: "",
      keyboardKeyCase: "lower",
      mouseButton: "Left",
      mode: "Toggle",
      hotkey: "ctrl+y",
      dutyCycleMode: "Click",
      dutyCycleEnabled: true,
      dutyCycle: 20,
      speedRandomizationEnabled: true,
      speedRandomization: 15,
      doubleClickEnabled: false,
      scrollUpMin: 3,
      scrollUpMax: 8,
      scrollDownMin: 3,
      scrollDownMax: 8,
      scrollMaxSpeed: 50,
      scrollPauseMin: 200,
      scrollPauseMax: 800,
      clickLimitEnabled: true,
      clickLimit: 5000,
      timeLimitEnabled: false,
      timeLimit: 60,
      timeLimitUnit: "s",
      cornerStopEnabled: true,
      cornerStopTL: 50,
      cornerStopTR: 50,
      cornerStopBL: 50,
      cornerStopBR: 50,
      edgeStopEnabled: true,
      edgeStopTop: 40,
      edgeStopBottom: 40,
      edgeStopLeft: 40,
      edgeStopRight: 40,
      clickPointsEnabled: false,
      stopZonesEnabled: false,
      stopWhenComplete: false,
      clickPoints: [],
      processListEnabled: false,
      processListMode: "whitelist",
      processListEntries: [],
    },
  },
  {
    id: "factory-precision",
    name: "Precision Mode",
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
    settings: {
      clickSpeed: 10,
      clickInterval: "s",
      inputType: "mouse",
      keyboardKey: "",
      keyboardKeyCase: "lower",
      mouseButton: "Left",
      mode: "Toggle",
      hotkey: "ctrl+y",
      dutyCycleMode: "Click",
      dutyCycleEnabled: true,
      dutyCycle: 60,
      speedRandomizationEnabled: true,
      speedRandomization: 10,
      doubleClickEnabled: false,
      scrollUpMin: 3,
      scrollUpMax: 8,
      scrollDownMin: 3,
      scrollDownMax: 8,
      scrollMaxSpeed: 50,
      scrollPauseMin: 200,
      scrollPauseMax: 800,
      clickLimitEnabled: false,
      clickLimit: 1000,
      timeLimitEnabled: false,
      timeLimit: 60,
      timeLimitUnit: "s",
      cornerStopEnabled: true,
      cornerStopTL: 50,
      cornerStopTR: 50,
      cornerStopBL: 50,
      cornerStopBR: 50,
      edgeStopEnabled: true,
      edgeStopTop: 40,
      edgeStopBottom: 40,
      edgeStopLeft: 40,
      edgeStopRight: 40,
      clickPointsEnabled: false,
      stopZonesEnabled: false,
      stopWhenComplete: false,
      clickPoints: [],
      processListEnabled: false,
      processListMode: "whitelist",
      processListEntries: [],
    },
  },
];

export const PRESET_SNAPSHOT_KEYS = Object.keys(PRESET_FIELDS) as ReadonlyArray<
  keyof PresetSnapshot
>;

const FIELD_LIMITS = {
  ...limitsFromFields(PRESET_FIELDS),
  ...limitsFromFields(SETTINGS_ONLY_FIELDS),
};

export const SETTINGS_LIMITS = {
  ...FIELD_LIMITS,
  stopBoundary: PRESET_FIELDS.cornerStopTL.limit,
  clickPointClicks: { min: 1, max: 999999 },
  clickPointRadius: { min: 0, max: 9999 },
};

export function clampNumber(
  value: unknown,
  fallback: number,
  min?: number,
  max?: number,
) {
  const parsed =
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const minClamped = min === undefined ? parsed : Math.max(min, parsed);
  return max === undefined ? minClamped : Math.min(max, minClamped);
}

export function getMaxClickSpeed(
  extendedClickSpeedLimit: boolean | null | undefined,
) {
  return extendedClickSpeedLimit
    ? EXTENDED_MAX_CLICK_SPEED
    : DEFAULT_MAX_CLICK_SPEED;
}

export function getMinIntervalMs(
  extendedClickSpeedLimit: boolean | null | undefined,
) {
  return Math.ceil(1000 / getMaxClickSpeed(extendedClickSpeedLimit));
}

export function sanitizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function sanitizeLegacyBoolean(value: unknown, fallback: boolean): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  return sanitizeBoolean(value, fallback);
}

export function sanitizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(normalized) ? normalized : fallback;
}

export function sanitizeFontFamily(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const cleaned = value
    .split("")
    .filter((char) => char.charCodeAt(0) > 31)
    .join("")
    .replace(/["`;\\]/g, "")
    .trim();
  return cleaned ? cleaned.slice(0, 128) : fallback;
}

export function sanitizePresetName(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().slice(0, PRESET_NAME_MAX_LENGTH);
}

function sanitizeEnum<T extends string>(
  value: unknown,
  fallback: T,
  valid: readonly T[],
): T {
  return typeof value === "string" && valid.includes(value as T)
    ? (value as T)
    : fallback;
}

function sanitizeFields<F extends Record<string, FieldDef<unknown>>>(
  fields: F,
  input: Record<string, unknown>,
): DefaultValues<F> {
  const result: Record<string, unknown> = {};

  for (const [key, def] of Object.entries(fields)) {
    const raw = input[key];
    const fallback = def.default;

    if (typeof fallback === "number") {
      result[key] = clampNumber(raw, fallback, def.limit?.min, def.limit?.max);
      continue;
    }

    if (typeof fallback === "boolean") {
      result[key] = sanitizeBoolean(raw, fallback);
      continue;
    }

    if (typeof fallback === "string") {
      result[key] = typeof raw === "string" ? raw : fallback;
      continue;
    }

    if (fallback === null) {
      result[key] = typeof raw === "string" ? raw : fallback;
      continue;
    }

    result[key] = fallback;
  }

  return result as DefaultValues<F>;
}

type SpeedRandomizationFields = {
  speedRandomization: number;
  speedRandomizationEnabled: boolean;
};

function migrateSpeedRandomization(
  target: SpeedRandomizationFields,
  saved: Record<string, unknown>,
  defaults: SpeedRandomizationFields,
): void {
  const legacyMax = clampNumber(
    saved.speedRandomizationMax,
    defaults.speedRandomization,
    SETTINGS_LIMITS.speedRandomization.min,
    SETTINGS_LIMITS.speedRandomization.max,
  );

  target.speedRandomization = clampNumber(
    saved.speedRandomization ?? saved.speedVariation,
    legacyMax,
    SETTINGS_LIMITS.speedRandomization.min,
    SETTINGS_LIMITS.speedRandomization.max,
  );

  if (saved.speedRandomizationEnabled === undefined) {
    target.speedRandomizationEnabled = sanitizeLegacyBoolean(
      saved.speedVariationEnabled,
      defaults.speedRandomizationEnabled,
    );
  }
}

function createFallbackPresetId(index: number) {
  return `preset-${index + 1}`;
}

function sanitizeRateInputMode(value: unknown, fallback: RateInputMode) {
  return sanitizeEnum(value, fallback, ["rate", "duration"]);
}

function sanitizeSavedPanel(value: unknown, fallback: SavedPanel) {
  if (value === "sequence") {
    return "click-points" as SavedPanel;
  }
  return sanitizeEnum(value, fallback, [
    "simple",
    "advanced",
    "zones",
    "click-points",
  ]);
}

function sanitizeTheme(value: unknown, fallback: Theme) {
  return sanitizeEnum(value, fallback, THEME_OPTIONS);
}

function sanitizeProcessListEntries(value: unknown): ProcessListEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item): ProcessListEntry | null => {
      if (typeof item === "string") {
        const name = item.trim().toLowerCase();
        if (!name) return null;
        return { name, enabled: true };
      }
      if (!item || typeof item !== "object") return null;
      const candidate = item as Partial<ProcessListEntry>;
      const name =
        typeof candidate.name === "string"
          ? candidate.name.trim().toLowerCase()
          : "";
      if (!name) return null;
      const enabled =
        typeof candidate.enabled === "boolean" ? candidate.enabled : true;
      return { name, enabled };
    })
    .filter((entry): entry is ProcessListEntry => entry !== null);
}

function sanitizeClickPoints(value: unknown): ClickPoint[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((point) => {
      if (!point || typeof point !== "object") return null;
      const candidate = point as Partial<ClickPoint>;
      const id =
        typeof candidate.id === "string" && candidate.id.trim()
          ? candidate.id.trim()
          : createClickPointId();
      const x =
        typeof candidate.x === "number" && Number.isFinite(candidate.x)
          ? clampNumber(Math.trunc(candidate.x), 0, INT32_MIN, INT32_MAX)
          : null;
      const y =
        typeof candidate.y === "number" && Number.isFinite(candidate.y)
          ? clampNumber(Math.trunc(candidate.y), 0, INT32_MIN, INT32_MAX)
          : null;
      const clicks =
        typeof candidate.clicks === "number" &&
        Number.isFinite(candidate.clicks)
          ? Math.trunc(candidate.clicks)
          : 1;
      const radius =
        typeof candidate.radius === "number" &&
        Number.isFinite(candidate.radius)
          ? Math.trunc(candidate.radius)
          : 0;

      if (x === null || y === null) return null;

      return {
        id,
        x,
        y,
        clicks: clampNumber(
          clicks,
          1,
          SETTINGS_LIMITS.clickPointClicks.min,
          SETTINGS_LIMITS.clickPointClicks.max,
        ),
        radius: clampNumber(
          radius,
          0,
          SETTINGS_LIMITS.clickPointRadius.min,
          SETTINGS_LIMITS.clickPointRadius.max,
        ),
      };
    })
    .filter((point): point is ClickPoint => point !== null);
}

function sanitizeStopZones(value: unknown): StopZone[] {
  if (!Array.isArray(value)) return [];

  return value
    .slice(0, STOP_ZONE_MAX_COUNT)
    .map((zone) => {
      if (!zone || typeof zone !== "object") return null;
      const candidate = zone as Partial<StopZone>;
      const id =
        typeof candidate.id === "string" && candidate.id.trim()
          ? candidate.id.trim()
          : createStopZoneId();
      const x =
        typeof candidate.x === "number" && Number.isFinite(candidate.x)
          ? clampNumber(
              Math.trunc(candidate.x),
              0,
              -STOP_ZONE_OFFSET_LIMIT,
              STOP_ZONE_OFFSET_LIMIT,
            )
          : 0;
      const y =
        typeof candidate.y === "number" && Number.isFinite(candidate.y)
          ? clampNumber(
              Math.trunc(candidate.y),
              0,
              -STOP_ZONE_OFFSET_LIMIT,
              STOP_ZONE_OFFSET_LIMIT,
            )
          : 0;
      const width =
        typeof candidate.width === "number" && Number.isFinite(candidate.width)
          ? clampNumber(
              Math.max(1, Math.trunc(candidate.width)),
              100,
              1,
              STOP_ZONE_SIZE_LIMIT,
            )
          : 100;
      const height =
        typeof candidate.height === "number" &&
        Number.isFinite(candidate.height)
          ? clampNumber(
              Math.max(1, Math.trunc(candidate.height)),
              100,
              1,
              STOP_ZONE_SIZE_LIMIT,
            )
          : 100;
      const action =
        candidate.action === "stop" ||
        candidate.action === "pause" ||
        candidate.action === "start"
          ? candidate.action
          : ("stop" as const);

      return { id, x, y, width, height, action };
    })
    .filter((zone): zone is StopZone => zone !== null);
}

export function createDefaultSettings(version: string): Settings {
  return {
    version,
    ...defaultsFromFields(PRESET_FIELDS),
    ...defaultsFromFields(SETTINGS_ONLY_FIELDS),
  };
}

export function withFactoryPresets(settings: Settings): Settings {
  return {
    ...settings,
    presets: FACTORY_PRESETS.map((preset) => ({
      ...preset,
      settings: { ...preset.settings },
    })),
    activePresetId: null,
  };
}

export function buildPresetSnapshot(settings: Settings): PresetSnapshot {
  const snapshot: Record<string, unknown> = {};

  for (const key of PRESET_SNAPSHOT_KEYS) {
    snapshot[key] = settings[key];
  }

  return snapshot as PresetSnapshot;
}

export function applyPresetSnapshot(
  base: Settings,
  snapshot: PresetSnapshot,
): Settings {
  return {
    ...base,
    ...snapshot,
  };
}

export function createPresetDefinition(
  name: string,
  settings: Settings,
): PresetDefinition {
  const now = new Date().toISOString();
  const id =
    globalThis.crypto?.randomUUID?.() ??
    `preset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    name: sanitizePresetName(name),
    createdAt: now,
    updatedAt: now,
    settings: buildPresetSnapshot(settings),
  };
}

export function getPresetSummary(snapshot: PresetSnapshot): string {
  const parts: string[] = [];

  const speedStr = `${snapshot.clickSpeed}/${snapshot.clickInterval}`;
  const inputStr =
    snapshot.inputType === "scroll"
      ? "Scroll"
      : snapshot.inputType === "keyboard" && snapshot.keyboardKey
        ? `${snapshot.keyboardKey}`
        : snapshot.mouseButton;
  parts.push(`${speedStr}  ${inputStr}`);

  if (snapshot.clickLimitEnabled)
    parts.push(`Limit:${snapshot.clickLimit.toLocaleString()}`);
  if (snapshot.timeLimitEnabled)
    parts.push(`Time:${snapshot.timeLimit}${snapshot.timeLimitUnit}`);
  if (snapshot.clickPoints.length > 0)
    parts.push(`${snapshot.clickPoints.length} pts`);

  return parts.join(" | ");
}

export function sanitizePresetSnapshot(
  input: unknown,
  defaults: PresetSnapshot,
): PresetSnapshot {
  const saved = (input ?? {}) as Record<string, unknown>;
  const snapshot = sanitizeFields(PRESET_FIELDS, saved);

  snapshot.clickInterval = sanitizeEnum(
    saved.clickInterval,
    defaults.clickInterval,
    CLICK_INTERVAL_OPTIONS.map((option) => option.value),
  );
  snapshot.inputType = sanitizeEnum(
    saved.inputType,
    defaults.inputType,
    INPUT_TYPES,
  );
  snapshot.keyboardKeyCase = sanitizeEnum(
    saved.keyboardKeyCase,
    defaults.keyboardKeyCase,
    ["lower", "upper"],
  );
  snapshot.mouseButton = sanitizeEnum(
    saved.mouseButton,
    defaults.mouseButton,
    MOUSE_BUTTON_OPTIONS,
  );
  snapshot.mode = sanitizeEnum(saved.mode, defaults.mode, MODE_OPTIONS);
  snapshot.dutyCycleMode = sanitizeEnum(
    saved.dutyCycleMode,
    defaults.dutyCycleMode,
    DUTY_CYCLE_MODE_OPTIONS,
  );
  snapshot.timeLimitUnit = sanitizeEnum(
    saved.timeLimitUnit,
    defaults.timeLimitUnit,
    TIME_LIMIT_UNIT_OPTIONS,
  );
  snapshot.processListMode = sanitizeEnum(
    saved.processListMode,
    defaults.processListMode,
    ["whitelist", "blacklist"],
  );
  snapshot.clickPoints = sanitizeClickPoints(
    saved.clickPoints ?? (saved.sequencePoints as ClickPoint[] | undefined),
  );
  if (saved.clickPointsEnabled === undefined) {
    snapshot.clickPointsEnabled = sanitizeLegacyBoolean(
      saved.sequenceEnabled,
      false,
    );
  }
  snapshot.processListEntries = sanitizeProcessListEntries(
    saved.processListEntries,
  );
  migrateSpeedRandomization(snapshot, saved, defaults);

  return snapshot;
}

function sanitizePresets(
  input: unknown,
  defaults: Settings,
): PresetDefinition[] {
  if (!Array.isArray(input)) {
    return FACTORY_PRESETS;
  }

  const defaultSnapshot = buildPresetSnapshot(defaults);

  return input
    .map((preset, index) => {
      if (!preset || typeof preset !== "object") {
        return null;
      }

      const saved = preset as Partial<PresetDefinition>;
      const name = sanitizePresetName(saved.name);
      if (!name) {
        return null;
      }

      const now = new Date().toISOString();

      return {
        id:
          typeof saved.id === "string" && saved.id.trim()
            ? saved.id.trim()
            : createFallbackPresetId(index),
        name,
        createdAt:
          typeof saved.createdAt === "string" && saved.createdAt
            ? saved.createdAt
            : now,
        updatedAt:
          typeof saved.updatedAt === "string" && saved.updatedAt
            ? saved.updatedAt
            : now,
        settings: sanitizePresetSnapshot(saved.settings, defaultSnapshot),
      } satisfies PresetDefinition;
    })
    .filter((preset): preset is PresetDefinition => preset !== null);
}

export function sanitizeSettings(
  input: Partial<Settings> | null | undefined,
  version: string,
): Settings {
  const defaults = createDefaultSettings(version);
  const saved = (input ?? {}) as Partial<Settings> & {
    speedRandomizationMax?: unknown;
    telemetryEnabled?: unknown;
  };
  const savedRecord = saved as Record<string, unknown>;

  const presetSettings = sanitizeFields(PRESET_FIELDS, savedRecord);
  const settingsOnly = sanitizeFields(SETTINGS_ONLY_FIELDS, savedRecord);

  presetSettings.clickInterval = sanitizeEnum(
    saved.clickInterval,
    defaults.clickInterval,
    CLICK_INTERVAL_OPTIONS.map((option) => option.value),
  );
  presetSettings.inputType = sanitizeEnum(
    saved.inputType,
    defaults.inputType,
    INPUT_TYPES,
  );
  presetSettings.keyboardKeyCase = sanitizeEnum(
    saved.keyboardKeyCase,
    defaults.keyboardKeyCase,
    ["lower", "upper"],
  );
  presetSettings.mouseButton = sanitizeEnum(
    saved.mouseButton,
    defaults.mouseButton,
    MOUSE_BUTTON_OPTIONS,
  );
  presetSettings.mode = sanitizeEnum(saved.mode, defaults.mode, MODE_OPTIONS);
  presetSettings.dutyCycleMode = sanitizeEnum(
    saved.dutyCycleMode ?? (saved as Record<string, unknown>).clickDurationMode,
    defaults.dutyCycleMode,
    DUTY_CYCLE_MODE_OPTIONS,
  );
  presetSettings.timeLimitUnit = sanitizeEnum(
    saved.timeLimitUnit,
    defaults.timeLimitUnit,
    TIME_LIMIT_UNIT_OPTIONS,
  );
  presetSettings.processListMode = sanitizeEnum(
    saved.processListMode,
    defaults.processListMode,
    ["whitelist", "blacklist"],
  );
  presetSettings.clickPoints = sanitizeClickPoints(
    saved.clickPoints ??
      (savedRecord.sequencePoints as ClickPoint[] | undefined),
  );
  if (savedRecord.clickPointsEnabled === undefined) {
    presetSettings.clickPointsEnabled = sanitizeLegacyBoolean(
      savedRecord.sequenceEnabled,
      false,
    );
  }
  presetSettings.processListEntries = sanitizeProcessListEntries(
    saved.processListEntries,
  );
  migrateSpeedRandomization(presetSettings, savedRecord, defaults);

  settingsOnly.rateInputMode = sanitizeRateInputMode(
    saved.rateInputMode,
    defaults.rateInputMode,
  );
  settingsOnly.lastPanel = sanitizeSavedPanel(
    saved.lastPanel,
    defaults.lastPanel,
  );
  settingsOnly.theme = sanitizeTheme(saved.theme, defaults.theme);
  const themeProfiles = sanitizeThemeProfiles(saved.themeProfiles);
  const savedActiveThemeProfileId =
    typeof saved.activeThemeProfileId === "string"
      ? saved.activeThemeProfileId
      : "";
  settingsOnly.themeProfiles = themeProfiles;
  settingsOnly.activeThemeProfileId = themeProfiles.some(
    (profile) => profile.id === savedActiveThemeProfileId,
  )
    ? savedActiveThemeProfileId
    : "";
  if (settingsOnly.theme === "custom" && !settingsOnly.activeThemeProfileId) {
    settingsOnly.theme = "dark";
  }
  settingsOnly.masterKeybindMode = sanitizeEnum(
    saved.masterKeybindMode,
    defaults.masterKeybindMode,
    ["toggle", "hold"],
  );
  settingsOnly.alwaysOnTop = sanitizeBoolean(
    saved.alwaysOnTop,
    defaults.alwaysOnTop,
  );
  settingsOnly.accentColor = sanitizeHexColor(
    saved.accentColor,
    defaults.accentColor,
  );
  settingsOnly.elevationNoticeEnabled = sanitizeBoolean(
    saved.elevationNoticeEnabled,
    defaults.elevationNoticeEnabled,
  );
  settingsOnly.alwaysRunAsAdmin = sanitizeBoolean(
    saved.alwaysRunAsAdmin,
    defaults.alwaysRunAsAdmin,
  );
  settingsOnly.clickSoundEnabled = sanitizeBoolean(
    saved.clickSoundEnabled,
    defaults.clickSoundEnabled,
  );
  settingsOnly.clickSoundPath =
    typeof saved.clickSoundPath === "string"
      ? saved.clickSoundPath
      : defaults.clickSoundPath;
  settingsOnly.clickSoundAllowFastRate = sanitizeBoolean(
    saved.clickSoundAllowFastRate,
    defaults.clickSoundAllowFastRate,
  );
  settingsOnly.clickSoundVolume = clampNumber(
    saved.clickSoundVolume,
    defaults.clickSoundVolume,
    0,
    100,
  );
  settingsOnly.recentSoundPaths = sanitizeRecentSoundPaths(
    saved.recentSoundPaths,
  );
  for (const key of [
    "enableSoundTrimStart",
    "enableSoundTrimEnd",
    "disableSoundTrimStart",
    "disableSoundTrimEnd",
    "clickSoundTrimStart",
    "clickSoundTrimEnd",
  ] as const) {
    settingsOnly[key] = Math.round(
      clampNumber(saved[key], defaults[key], 0, SOUND_TRIM_MAX_MS),
    );
  }
  settingsOnly.fancyTitle = sanitizeBoolean(
    saved.fancyTitle,
    defaults.fancyTitle,
  );
  settingsOnly.titleFont = sanitizeFontFamily(
    saved.titleFont,
    defaults.titleFont,
  );
  settingsOnly.fontFamily = sanitizeFontFamily(
    saved.fontFamily,
    defaults.fontFamily,
  );
  settingsOnly.indicatorCorner = sanitizeEnum(
    saved.indicatorCorner,
    defaults.indicatorCorner,
    INDICATOR_CORNER_OPTIONS,
  );
  settingsOnly.indicatorColorMode = sanitizeEnum(
    saved.indicatorColorMode,
    defaults.indicatorColorMode,
    INDICATOR_COLOR_MODE_OPTIONS,
  );
  settingsOnly.indicatorCustomColor = sanitizeHexColor(
    saved.indicatorCustomColor,
    defaults.indicatorCustomColor,
  );
  const rawCountdownMode = saved.indicatorCountdownMode as string | undefined;
  const savedCountdownMode =
    rawCountdownMode === "off"
      ? "plain"
      : typeof rawCountdownMode === "string"
        ? rawCountdownMode
        : saved.indicatorCountdownEnabled === true
          ? "words"
          : undefined;
  settingsOnly.indicatorCountdownMode = sanitizeEnum(
    savedCountdownMode,
    defaults.indicatorCountdownMode,
    INDICATOR_COUNTDOWN_MODE_OPTIONS,
  );
  settingsOnly.indicatorBackgroundMode = sanitizeEnum(
    saved.indicatorBackgroundMode,
    defaults.indicatorBackgroundMode,
    INDICATOR_BACKGROUND_MODE_OPTIONS,
  );
  settingsOnly.indicatorCountdownEnabled =
    typeof saved.indicatorCountdownEnabled === "boolean"
      ? saved.indicatorCountdownEnabled
      : savedCountdownMode !== undefined;

  // Sanitize stopZones from raw data (skip sanitizeFields default)
  const rawStopZones = savedRecord.stopZones;
  if (Array.isArray(rawStopZones)) {
    settingsOnly.stopZones = sanitizeStopZones(rawStopZones);
  }

  const rawWindowPos = savedRecord.windowPosition;
  if (
    rawWindowPos &&
    typeof rawWindowPos === "object" &&
    "x" in (rawWindowPos as Record<string, unknown>) &&
    "y" in (rawWindowPos as Record<string, unknown>)
  ) {
    const r = rawWindowPos as Record<string, unknown>;
    settingsOnly.windowPosition = {
      x: typeof r.x === "number" && Number.isFinite(r.x) ? r.x : null,
      y: typeof r.y === "number" && Number.isFinite(r.y) ? r.y : null,
    };
  }

  // Migration: old customStopZoneEnabled + coords → stopZones[0]
  if (settingsOnly.stopZones.length === 0) {
    const oldEnabled = savedRecord.customStopZoneEnabled as boolean | undefined;
    if (oldEnabled) {
      const migratedZones = sanitizeStopZones([
        {
          id: createStopZoneId(),
          x: savedRecord.customStopZoneX,
          y: savedRecord.customStopZoneY,
          width: savedRecord.customStopZoneWidth,
          height: savedRecord.customStopZoneHeight,
          action: "stop",
        },
      ]);
      settingsOnly.stopZones = migratedZones;
      if (migratedZones.length > 0) {
        presetSettings.stopZonesEnabled = true;
      }
    }
  }
  presetSettings.clickSpeed = clampNumber(
    saved.clickSpeed,
    presetSettings.clickSpeed,
    SETTINGS_LIMITS.clickSpeed.min,
    getMaxClickSpeed(settingsOnly.extendedClickSpeedLimit),
  );
  settingsOnly.disableScreenshots = false;
  settingsOnly.presets = sanitizePresets(saved.presets, defaults);
  settingsOnly.activePresetId =
    typeof saved.activePresetId === "string" &&
    settingsOnly.presets.some((preset) => preset.id === saved.activePresetId)
      ? saved.activePresetId
      : null;

  if (
    presetSettings.dutyCycleMode === "Hold" &&
    savedRecord.savedDurationMs === undefined
  ) {
    settingsOnly.savedDurationMs =
      settingsOnly.durationHours * 3_600_000 +
      settingsOnly.durationMinutes * 60_000 +
      settingsOnly.durationSeconds * 1_000 +
      settingsOnly.durationMilliseconds;
  }

  if (presetSettings.dutyCycleMode === "Hold") {
    presetSettings.clickSpeed = 1;
    presetSettings.clickInterval = "d";
    presetSettings.dutyCycle = 100;
    settingsOnly.durationHours = 24;
    settingsOnly.durationMinutes = 0;
    settingsOnly.durationSeconds = 0;
    settingsOnly.durationMilliseconds = 0;
  }

  return {
    version,
    ...presetSettings,
    ...settingsOnly,
  };
}
