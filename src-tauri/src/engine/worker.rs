use std::f64::consts::PI;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager};

use crate::engine::start_clicker as engine_start;
use crate::engine::stats::{print_run_stats, record_run};
use crate::error::poisoned_inner;
use crate::error::AppError;
use crate::error::AppResult;
use crate::ClickerSettings;
use crate::ClickerState;
use crate::ClickerStatusPayload;
use crate::STATUS_EVENT;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SystemParametersInfoW, SPI_GETKEYBOARDDELAY, SPI_GETKEYBOARDSPEED,
};

use super::cycle::ClickCyclePlan;
use super::failsafe::detect_stop_zones;
use super::failsafe::reset_cursor_unreadable_grace;
use super::failsafe::should_stop_for_failsafe;
use super::keyboard::{
    after_release, is_alphabetic_vk, send_key_down, send_key_presses, send_key_up, KeyDown,
};
use super::mouse::{
    current_cursor_position, get_button_flags, get_cursor_pos, move_mouse, send_clicks,
    send_scroll, smooth_move, VirtualScreenRect,
};
use super::process;
use super::rng::SmallRng;
use super::ClickPointTarget;
use super::ClickerConfig;
use super::NtSetTimerResolution;
use super::RunOutcome;
use super::SendResult;
use super::CLICK_COUNT;

const INJECTION_REJECTED_REASON: &str =
    "Windows accepted only part of the simulated input (secure desktop, elevated target, or session isolation)";

// -- CPU measurement --
// changed from normal cpu measurement because it was not accurately
// showing cpu usage for short clicker run times.

windows_targets::link!(
    "kernel32.dll" "system" fn QueryThreadCycleTime(thread: *mut core::ffi::c_void, cycles: *mut u64) -> i32
);
windows_targets::link!(
    "kernel32.dll" "system" fn GetCurrentThread() -> *mut core::ffi::c_void
);

#[inline]
fn thread_cycles() -> u64 {
    let mut cycles: u64 = 0;
    unsafe {
        QueryThreadCycleTime(GetCurrentThread(), &mut cycles);
    }
    cycles
}

impl ClickerConfig {
    pub fn use_click_points(&self) -> bool {
        self.click_points_enabled && !self.click_points.is_empty()
    }
}

fn measure_cycle_freq() -> f64 {
    let start_cycles = thread_cycles();
    let start = Instant::now();

    while start.elapsed().as_millis() < 5 {
        std::hint::spin_loop();
    }

    let cycle_delta = thread_cycles().saturating_sub(start_cycles);
    let wall_secs = start.elapsed().as_secs_f64();

    if wall_secs > 0.0 && cycle_delta > 0 {
        let freq = cycle_delta as f64 / wall_secs;
        log::info!("CPU: calibrated at {:.0} MHz", freq / 1_000_000.0);
        freq
    } else {
        3_000_000_000.0 // fallback 3 GHz
    }
}

struct TimerResolutionGuard;

impl TimerResolutionGuard {
    fn new() -> Self {
        let mut current = 0u32;
        let status = unsafe { NtSetTimerResolution(10000, 1, &mut current) };
        if status != 0 {
            log::warn!(
                "[Timer] {} (NTSTATUS: {:#X})",
                AppError::TimerPrecision,
                status
            );
        }
        Self
    }
}

impl Drop for TimerResolutionGuard {
    fn drop(&mut self) {
        let mut current = 0u32;
        unsafe { NtSetTimerResolution(10000, 0, &mut current) };
    }
}

#[derive(Clone)]
pub struct RunControl {
    app: AppHandle,
    expected_generation: u64,
}

impl RunControl {
    pub fn new(app: AppHandle, expected_generation: u64) -> Self {
        Self {
            app,
            expected_generation,
        }
    }

    pub fn is_current_generation(&self) -> bool {
        self.app
            .state::<ClickerState>()
            .run_generation
            .load(Ordering::SeqCst)
            == self.expected_generation
    }

    pub fn is_active(&self) -> bool {
        let state = self.app.state::<ClickerState>();
        state.running.load(Ordering::SeqCst)
            && state.run_generation.load(Ordering::SeqCst) == self.expected_generation
    }
}

/// Clears the "a run is active" state when the clicker thread leaves, unwinding
/// included. A panic in the click loop used to skip that teardown and leave the
/// UI reporting a run that was already dead.
struct RunFlagsGuard {
    app: AppHandle,
    generation: u64,
    armed: bool,
}

impl RunFlagsGuard {
    fn new(app: AppHandle, generation: u64) -> Self {
        Self {
            app,
            generation,
            armed: true,
        }
    }

    /// Idempotent, so the normal path can clear early and `Drop` becomes a no-op.
    fn clear(&mut self) {
        if !self.armed {
            return;
        }
        self.armed = false;

        let state = self.app.state::<ClickerState>();
        // A newer run owns these flags once the generation moves on.
        if run_flags_superseded(
            self.generation,
            state.run_generation.load(Ordering::SeqCst),
            state.running.load(Ordering::SeqCst),
        ) {
            return;
        }
        state.engine_busy.store(false, Ordering::SeqCst);
        state.running.store(false, Ordering::SeqCst);
        release_zone_claim(&state, self.generation);
        state.paused_by_zone.store(false, Ordering::SeqCst);
        state.active_click_point_index.store(-1, Ordering::SeqCst);
        state.active_click_point_tick.store(0, Ordering::SeqCst);
        crate::icon::set_app_icons(&self.app);
        emit_status(&self.app);
    }
}

fn run_flags_superseded(generation: u64, live_generation: u64, running: bool) -> bool {
    live_generation != generation && running
}

impl Drop for RunFlagsGuard {
    fn drop(&mut self) {
        self.clear();
    }
}

pub(crate) fn zone_claim_matches(claim: u64, generation: u64) -> bool {
    claim != 0 && claim == generation
}

fn zone_claim_after_release(claim: u64, generation: u64) -> u64 {
    if zone_claim_matches(claim, generation) {
        0
    } else {
        claim
    }
}

fn release_zone_claim(state: &ClickerState, generation: u64) {
    let claim = state.zone_started_generation.load(Ordering::SeqCst);
    let next = zone_claim_after_release(claim, generation);
    if next != claim {
        let _ = state.zone_started_generation.compare_exchange(
            claim,
            next,
            Ordering::SeqCst,
            Ordering::SeqCst,
        );
    }
}

static RUN_TRANSITION: Mutex<()> = Mutex::new(());

fn begin_run(
    running: &AtomicBool,
    run_generation: &AtomicU64,
    zone_started_generation: &AtomicU64,
    started_by_start_zone: bool,
) -> Option<u64> {
    let _transition = RUN_TRANSITION.lock().unwrap_or_else(poisoned_inner);
    if running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return None;
    }
    let generation = run_generation.fetch_add(1, Ordering::SeqCst) + 1;
    let claim = if started_by_start_zone { generation } else { 0 };
    zone_started_generation.store(claim, Ordering::SeqCst);
    Some(generation)
}

fn end_run(
    running: &AtomicBool,
    run_generation: &AtomicU64,
    zone_started_generation: &AtomicU64,
) -> bool {
    let _transition = RUN_TRANSITION.lock().unwrap_or_else(poisoned_inner);
    let was_running = running.swap(false, Ordering::SeqCst);
    zone_started_generation.store(0, Ordering::SeqCst);
    if was_running {
        run_generation.fetch_add(1, Ordering::SeqCst);
    }
    was_running
}

pub fn start_clicker_inner(app: &AppHandle) -> AppResult<ClickerStatusPayload> {
    start_clicker_run(app, false)
}

pub fn start_clicker_from_start_zone(app: &AppHandle) -> AppResult<ClickerStatusPayload> {
    start_clicker_run(app, true)
}

fn start_clicker_run(
    app: &AppHandle,
    started_by_start_zone: bool,
) -> AppResult<ClickerStatusPayload> {
    let state = app.state::<ClickerState>();
    if state.running.load(Ordering::SeqCst) {
        return Err(AppError::AlreadyRunning);
    }

    let settings = state.settings.lock().unwrap_or_else(poisoned_inner).clone();
    let config = build_config(&settings)?;

    // Prevent feedback loop: keyboard key must not match a modifier-free hotkey
    if config.input_type == crate::engine::InputType::Keyboard && config.key_code > 0 {
        let hotkey_binding = state
            .registered_hotkey
            .lock()
            .unwrap_or_else(poisoned_inner)
            .clone();
        if let Some(binding) = hotkey_binding {
            if binding.main_vks.len() == 1 && binding.main_vks.contains(&(config.key_code as i32)) {
                let has_any_ctrl = binding.ctrl || binding.left_ctrl || binding.right_ctrl;
                let has_any_alt = binding.alt || binding.left_alt || binding.right_alt;
                let has_any_shift = binding.shift || binding.left_shift || binding.right_shift;
                let has_any_super = binding.super_key || binding.left_super || binding.right_super;
                let conflicts_with_plain_key =
                    !has_any_ctrl && !has_any_alt && !has_any_shift && !has_any_super;
                let conflicts_with_uppercase_key = config.keyboard_uppercase
                    && has_any_shift
                    && !has_any_ctrl
                    && !has_any_alt
                    && !has_any_super;

                if conflicts_with_plain_key || conflicts_with_uppercase_key {
                    return Err(AppError::HotkeyConflict(String::from(
                        "The auto-press key conflicts with your hotkey. Use a modifier on the hotkey (e.g. Ctrl+key) or pick a different key.",
                    )));
                }
            }
        }
    }
    let expected_generation = match begin_run(
        &state.running,
        &state.run_generation,
        &state.zone_started_generation,
        started_by_start_zone,
    ) {
        Some(generation) => generation,
        None => return Err(AppError::AlreadyRunning),
    };
    state.engine_busy.store(true, Ordering::SeqCst);
    {
        *state.last_error.lock().unwrap_or_else(poisoned_inner) = None;
        *state.stop_reason.lock().unwrap_or_else(poisoned_inner) = None;
    }

    if config.process_list_enabled
        && config.process_list_mode == crate::engine::ProcessListMode::Whitelist
        && config.process_list_entries.is_empty()
    {
        *state.warning.lock().unwrap_or_else(poisoned_inner) =
            Some(String::from("Whitelist mode has no entries selected"));
    } else {
        *state.warning.lock().unwrap_or_else(poisoned_inner) = None;
    }

    if config.use_click_points() {
        state.active_click_point_index.store(0, Ordering::SeqCst);
        state.active_click_point_tick.store(0, Ordering::SeqCst);
    }
    state.paused_by_zone.store(false, Ordering::SeqCst);
    let control = RunControl::new(app.clone(), expected_generation);
    let app_handle = app.clone();

    let payload = current_status(app);
    crate::icon::set_app_icons(app);
    emit_status(app);

    std::thread::spawn(move || {
        let mut run = RunFlagsGuard::new(app_handle.clone(), expected_generation);
        let outcome = engine_start(config, control.clone());

        if outcome.click_count > 0 {
            print_run_stats(outcome.click_count, outcome.elapsed_secs, outcome.avg_cpu);
            record_run(outcome.click_count, outcome.elapsed_secs, outcome.avg_cpu);
            match crate::engine::stats::get_stats() {
                Ok(stats) => {
                    if let Err(e) = app_handle.emit("stats-updated", stats) {
                        log::warn!("[stats] Failed to emit stats-updated: {e}");
                    }
                }
                Err(e) => log::warn!("[stats] Failed to re-read stats for emit: {e:?}"),
            }
        }

        if !control.is_current_generation() {
            return;
        }

        let state = app_handle.state::<ClickerState>();
        *state.stop_reason.lock().unwrap_or_else(poisoned_inner) =
            Some(outcome.stop_reason.clone());
        *state.last_error.lock().unwrap_or_else(poisoned_inner) = None;
        run.clear();
    });

    Ok(payload)
}
pub fn stop_clicker_inner(
    app: &AppHandle,
    stop_reason: Option<String>,
) -> AppResult<ClickerStatusPayload> {
    let state = app.state::<ClickerState>();
    let was_running = end_run(
        &state.running,
        &state.run_generation,
        &state.zone_started_generation,
    );
    state.active_click_point_index.store(-1, Ordering::SeqCst);
    state.active_click_point_tick.store(0, Ordering::SeqCst);
    state.paused_by_zone.store(false, Ordering::SeqCst);
    if let Some(reason) = stop_reason {
        if was_running {
            *state.stop_reason.lock().unwrap_or_else(poisoned_inner) = Some(reason);
        }
    }
    *state.warning.lock().unwrap_or_else(poisoned_inner) = None;
    let payload = current_status(app);
    if was_running {
        crate::icon::set_app_icons(app);
    }
    emit_status(app);
    Ok(payload)
}

fn duration_interval_secs(settings: &ClickerSettings) -> f64 {
    let total_millis = u64::from(settings.duration_hours) * 3_600_000
        + u64::from(settings.duration_minutes) * 60_000
        + u64::from(settings.duration_seconds) * 1_000
        + u64::from(settings.duration_milliseconds);
    (total_millis.max(1) as f64) / 1000.0
}

fn interval_secs_from_settings(settings: &ClickerSettings) -> AppResult<f64> {
    if settings.rate_input_mode == "duration" {
        return Ok(duration_interval_secs(settings));
    }

    if settings.click_speed <= 0.0 {
        return Err(AppError::ZeroCps);
    }

    Ok(match settings.click_interval.as_str() {
        "m" => 60.0 / settings.click_speed,
        "h" => 3600.0 / settings.click_speed,
        "d" => 86400.0 / settings.click_speed,
        _ => 1.0 / settings.click_speed,
    })
}

fn max_double_click_gap_ms() -> u32 {
    let system_timeout_ms = unsafe { GetDoubleClickTime() };
    ((system_timeout_ms as f64) * 0.9).floor() as u32
}

fn current_cycle_target(config: &ClickerConfig, click_point_index: usize) -> ClickPointTarget {
    if config.use_click_points() {
        let safe_index = click_point_index % config.click_points.len();
        config.click_points[safe_index]
    } else {
        let (x, y) = get_cursor_pos();
        ClickPointTarget {
            x,
            y,
            clicks: 1,
            radius: 0,
        }
    }
}

fn ordered(a: u32, b: u32) -> (u32, u32) {
    (a.min(b), a.max(b))
}

pub fn build_config(settings: &ClickerSettings) -> AppResult<ClickerConfig> {
    let base_interval_secs = interval_secs_from_settings(settings)?;

    let button = match settings.mouse_button.as_str() {
        "Right" => 2,
        "Middle" => 3,
        _ => 1,
    };

    let is_keyboard = settings.input_type == "keyboard";
    let key_code = if is_keyboard && !settings.keyboard_key.is_empty() {
        match crate::hotkeys::parse_hotkey_main_key(&settings.keyboard_key, &settings.keyboard_key)
        {
            Ok((vk, _)) => vk as u16,
            Err(_) => return Err(AppError::UnknownKey(settings.keyboard_key.clone())),
        }
    } else {
        0u16
    };

    if is_keyboard && key_code == 0 {
        return Err(AppError::NoKeySelected);
    }

    let is_scroll = settings.input_type == "scroll";
    let scroll_up = ordered(settings.scroll_up_min, settings.scroll_up_max);
    let scroll_down = ordered(settings.scroll_down_min, settings.scroll_down_max);
    if is_scroll && scroll_up.1 == 0 && scroll_down.1 == 0 {
        return Err(AppError::NoScrollAmount);
    }

    let keyboard_uppercase =
        is_keyboard && settings.keyboard_key_case == "upper" && is_alphabetic_vk(key_code);

    let time_limit_secs = if settings.time_limit_enabled {
        Some(match settings.time_limit_unit.as_str() {
            "m" => settings.time_limit * 60.0,
            "h" => settings.time_limit * 3600.0,
            _ => settings.time_limit,
        })
    } else {
        None
    };

    Ok(ClickerConfig {
        interval_secs: base_interval_secs,
        variation: if settings.speed_randomization_enabled {
            settings.speed_randomization
        } else {
            0.0
        },
        limit: if settings.click_limit_enabled {
            settings.click_limit
        } else {
            0
        },
        duty: if is_scroll {
            0.0
        } else if settings.duty_cycle_enabled {
            settings.duty_cycle
        } else {
            0.01
        },
        time_limit: time_limit_secs.unwrap_or(0.0),
        button,
        double_click_enabled: settings.double_click_enabled && !is_scroll,
        double_click_gap_ms: max_double_click_gap_ms(),
        click_points_enabled: settings.click_points_enabled,
        stop_zones_enabled: settings.stop_zones_enabled,
        stop_when_complete: settings.stop_when_complete,
        click_points: settings
            .click_points
            .iter()
            .map(|point| ClickPointTarget {
                x: point.x,
                y: point.y,
                clicks: point.clicks.clamp(1, 999999) as usize,
                radius: point.radius,
            })
            .collect(),
        cursor_nudge_px: 2.0,
        cursor_nudge_chance_pct: 21.6,
        smoothing: 1,
        stop_zones: settings
            .stop_zones
            .iter()
            .map(|zone| {
                let action = match zone.action.as_str() {
                    "pause" => crate::engine::ZoneAction::Pause,
                    "start" => crate::engine::ZoneAction::Start,
                    _ => crate::engine::ZoneAction::Stop,
                };
                crate::engine::StopZoneConfig {
                    rect: VirtualScreenRect::new(
                        zone.x,
                        zone.y,
                        zone.width.max(1),
                        zone.height.max(1),
                    ),
                    action,
                }
            })
            .collect(),
        corner_stop_enabled: settings.corner_stop_enabled,
        corner_stop_tl: settings.corner_stop_tl,
        corner_stop_tr: settings.corner_stop_tr,
        corner_stop_bl: settings.corner_stop_bl,
        corner_stop_br: settings.corner_stop_br,
        edge_stop_enabled: settings.edge_stop_enabled,
        edge_stop_top: settings.edge_stop_top,
        edge_stop_right: settings.edge_stop_right,
        edge_stop_bottom: settings.edge_stop_bottom,
        edge_stop_left: settings.edge_stop_left,
        input_type: if is_keyboard {
            crate::engine::InputType::Keyboard
        } else if is_scroll {
            crate::engine::InputType::Scroll
        } else {
            crate::engine::InputType::Mouse
        },
        key_code,
        scroll_up,
        scroll_down,
        scroll_max_speed: f64::from(settings.scroll_max_speed.max(1)),
        scroll_pause_ms: ordered(settings.scroll_pause_min, settings.scroll_pause_max),
        keyboard_uppercase,
        process_list_enabled: settings.process_list_enabled,
        process_list_mode: match settings.process_list_mode.as_str() {
            "blacklist" => crate::engine::ProcessListMode::Blacklist,
            _ => crate::engine::ProcessListMode::Whitelist,
        },
        process_list_entries: settings
            .process_list_entries
            .clone()
            .into_iter()
            .map(|mut entry| {
                entry.name = crate::engine::process::normalize_process_name(&entry.name);
                entry
            })
            .collect(),
        task_switcher_stop_enabled: settings.task_switcher_stop_enabled,
    })
}

pub fn current_status(app: &AppHandle) -> ClickerStatusPayload {
    let state = app.state::<ClickerState>();
    let last_error = state
        .last_error
        .lock()
        .unwrap_or_else(poisoned_inner)
        .clone();
    let stop_reason = state
        .stop_reason
        .lock()
        .unwrap_or_else(poisoned_inner)
        .clone();
    let warning = crate::app_state::status_warning(
        state.warning.lock().unwrap_or_else(poisoned_inner).clone(),
    );
    let active_click_point_index = state.active_click_point_index.load(Ordering::SeqCst);
    let active_click_point_tick = state.active_click_point_tick.load(Ordering::SeqCst);
    let blocked_window = state
        .elevation_blocked_window
        .lock()
        .unwrap_or_else(poisoned_inner)
        .clone();

    ClickerStatusPayload {
        running: state.running.load(Ordering::SeqCst),
        paused: state.paused.load(Ordering::SeqCst) || state.paused_by_zone.load(Ordering::SeqCst),
        click_count: get_click_count(),
        last_error,
        stop_reason,
        warning,
        active_click_point_index: if active_click_point_index >= 0 {
            Some(active_click_point_index as usize)
        } else {
            None
        },
        active_click_point_tick,
        master_allowed: state.master_allowed.load(Ordering::SeqCst),
        elevation_blocked: blocked_window.is_some(),
        elevation_blocked_window: blocked_window,
    }
}

// Marshaled to the main thread: `emit` is safe from any thread, but routing
// through the main thread keeps all status/icon updates on one thread and
// avoids any cross-thread window API surprises (issue https://github.com/Blur009/Blur-AutoClicker/issues/273).
pub fn emit_status(app: &AppHandle) {
    let app = app.clone();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = handle.emit(STATUS_EVENT, current_status(&handle));
    });
}

pub fn toggle_clicker_inner(app: &AppHandle) -> AppResult<ClickerStatusPayload> {
    let state = app.state::<ClickerState>();
    if state.running.load(Ordering::SeqCst) {
        stop_clicker_inner(app, Some(String::from("Stopped from hotkey")))
    } else {
        start_clicker_inner(app)
    }
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CycleBatchPlan {
    cycles: usize,
    double_cycles: usize,
    single_cycles: usize,
    physical_clicks: usize,
}

fn plan_cycle_batch(
    requested_cycles: usize,
    remaining_clicks: usize,
    double_click_enabled: bool,
) -> CycleBatchPlan {
    if !double_click_enabled {
        let cycles = requested_cycles.min(remaining_clicks);
        return CycleBatchPlan {
            cycles,
            double_cycles: 0,
            single_cycles: cycles,
            physical_clicks: cycles,
        };
    }

    let max_cycles_for_remaining = remaining_clicks / 2 + (remaining_clicks % 2);
    let cycles = requested_cycles.min(max_cycles_for_remaining);
    let double_cycles = cycles.min(remaining_clicks / 2);
    let single_cycles = cycles.saturating_sub(double_cycles);

    CycleBatchPlan {
        cycles,
        double_cycles,
        single_cycles,
        physical_clicks: double_cycles.saturating_mul(2) + single_cycles,
    }
}

// -- Engine loop --

struct ClickerContext {
    is_keyboard: bool,
    is_scroll: bool,
    keyboard_hold_mode: bool,
    key_code: u16,
    keyboard_uppercase: bool,
    keyboard_repeat_delay_ms: u32,
    keyboard_repeat_interval_ms: u32,
    down_flag: u32,
    up_flag: u32,
    batch_size: usize,
    has_position: bool,
    use_smoothing: bool,
    duty: f64,
    double_click_gap_ms: u32,
}

fn get_keyboard_repeat_settings() -> (u32, u32) {
    // SPI_GETKEYBOARDDELAY: 0=250ms, 1=500ms, 2=750ms, 3=1000ms
    let mut delay_setting: u32 = 0;
    unsafe {
        SystemParametersInfoW(
            SPI_GETKEYBOARDDELAY,
            0,
            &mut delay_setting as *mut _ as *mut _,
            0,
        );
    }
    let repeat_delay_ms = match delay_setting {
        0 => 250,
        1 => 500,
        2 => 750,
        3 => 1000,
        _ => 250,
    };

    // SPI_GETKEYBOARDSPEED: 0=2.5 reps/sec (400ms), 31=30 reps/sec (~33ms)
    // Formula: repeat_interval_ms = 1000 / (2.5 + speed * (30-2.5)/31)
    let mut speed_setting: u32 = 0;
    unsafe {
        SystemParametersInfoW(
            SPI_GETKEYBOARDSPEED,
            0,
            &mut speed_setting as *mut _ as *mut _,
            0,
        );
    }
    let repeat_interval_ms = if speed_setting >= 31 {
        33
    } else {
        let reps_per_sec = 2.5 + (speed_setting as f64) * (27.5 / 31.0);
        (1000.0 / reps_per_sec).round() as u32
    };

    (repeat_delay_ms, repeat_interval_ms)
}

impl ClickerContext {
    fn new(config: &ClickerConfig) -> Self {
        let is_keyboard = config.input_type.is_keyboard() && config.key_code > 0;
        let (down_flag, up_flag) = if is_keyboard {
            (0, 0)
        } else {
            get_button_flags(config.button)
        };
        let cps = if config.interval_secs > 0.0 {
            1.0 / config.interval_secs
        } else {
            0.0
        };
        let is_scroll = config.input_type == crate::engine::InputType::Scroll;
        let batch_size = if is_scroll {
            1
        } else if !config.double_click_enabled && cps > 500.0 {
            3
        } else if !config.double_click_enabled && cps >= 50.0 {
            2
        } else {
            1
        };
        let duty = if cps > 500.0 {
            config.duty.min(1.0)
        } else if cps >= 200.0 {
            config.duty.min(30.0)
        } else if cps >= 100.0 {
            config.duty.min(70.0)
        } else if cps >= 50.0 {
            config.duty.min(98.0)
        } else {
            config.duty
        };
        // Keyboard hold mode: 100% duty cycle = emulate Windows auto-repeat
        let keyboard_hold_mode = is_keyboard && config.duty >= 100.0;
        let (keyboard_repeat_delay_ms, keyboard_repeat_interval_ms) = if keyboard_hold_mode {
            get_keyboard_repeat_settings()
        } else {
            (0, 0)
        };

        Self {
            is_keyboard,
            is_scroll,
            keyboard_hold_mode,
            key_code: config.key_code,
            keyboard_uppercase: config.keyboard_uppercase,
            keyboard_repeat_delay_ms,
            keyboard_repeat_interval_ms,
            down_flag,
            up_flag,
            batch_size,
            has_position: config.use_click_points(),
            use_smoothing: config.smoothing == 1 && cps < 50.0,
            duty,
            double_click_gap_ms: config.double_click_gap_ms,
        }
    }
}

pub fn plans_for_cycle(
    cycle_secs: f64,
    duty: f64,
    max_gap_ms: u32,
) -> (ClickCyclePlan, ClickCyclePlan) {
    let duty = duty.max(0.0);
    let cycle_ms = (cycle_secs * 1000.0).max(1.0) as u32;
    let hold_ms = ((cycle_secs * duty / 100.0 * 1000.0) as u32).min(cycle_ms);
    let press_ms = (cycle_ms as f64 * duty / 200.0) as u32;
    (
        ClickCyclePlan::single(hold_ms),
        ClickCyclePlan::double(press_ms, cycle_ms, max_gap_ms),
    )
}

fn random_in(rng: &mut SmallRng, (min, max): (u32, u32)) -> u32 {
    min + (rng.next_u64() % (u64::from(max - min) + 1)) as u32
}

struct ScrollState {
    up: bool,
    remaining: u32,
}

impl ScrollState {
    fn new() -> Self {
        Self {
            up: false,
            remaining: 0,
        }
    }

    fn next(&mut self, config: &ClickerConfig, rng: &mut SmallRng) -> bool {
        if self.remaining == 0 {
            let flipped = !self.up;
            let range_for = |up: bool| {
                if up {
                    config.scroll_up
                } else {
                    config.scroll_down
                }
            };
            self.up = if range_for(flipped).1 > 0 {
                flipped
            } else {
                self.up
            };
            self.remaining = random_in(rng, range_for(self.up)).max(1);
        }
        self.remaining -= 1;
        self.up
    }

    fn pause_after_notch(&self, config: &ClickerConfig, rng: &mut SmallRng) -> Duration {
        if self.remaining > 0 {
            return Duration::ZERO;
        }
        Duration::from_millis(u64::from(random_in(rng, config.scroll_pause_ms)))
    }
}

fn next_cycle_secs(config: &ClickerConfig, rng: &mut SmallRng) -> f64 {
    let cycle_secs = if config.variation > 0.0 {
        rng.next_gaussian(
            config.interval_secs,
            config.interval_secs * config.variation / 100.0,
        )
    } else {
        config.interval_secs
    };
    // `sanitize` bounds `click_speed` and `speed_randomization`, so a batch can no
    // longer overflow a `Duration`. Staying fallible here keeps a panic out of the
    // click loop whatever the config happens to hold.
    let min_secs = if config.input_type == crate::engine::InputType::Scroll {
        1.0 / config.scroll_max_speed
    } else {
        0.0
    };
    cycle_secs.max(min_secs).max(0.001)
}

struct LoopState {
    click_count: i64,
    stop_reason: String,
    stop_reason_finalized: bool,
    click_point_index: usize,
    click_point_clicks_remaining: usize,
    target_x: i32,
    target_y: i32,
    next_batch_time: Instant,
    scroll: ScrollState,
    moved_click_point_index: Option<usize>,
    last_progress_emit: Instant,
}

impl LoopState {
    fn new(config: &ClickerConfig) -> Self {
        let target = current_cycle_target(config, 0);
        let (target_x, target_y) = if config.use_click_points() {
            (target.x, target.y)
        } else {
            get_cursor_pos()
        };
        Self {
            click_count: 0,
            stop_reason: String::from("Stopped"),
            stop_reason_finalized: false,
            click_point_index: 0,
            click_point_clicks_remaining: target.clicks.max(1),
            target_x,
            target_y,
            next_batch_time: Instant::now(),
            scroll: ScrollState::new(),
            moved_click_point_index: None,
            last_progress_emit: Instant::now(),
        }
    }
}

fn check_abort(config: &ClickerConfig, start_time: Instant) -> Option<String> {
    if let Some(reason) = should_stop_for_failsafe(config) {
        return Some(reason);
    }
    if config.task_switcher_stop_enabled && process::is_task_switcher_active() {
        return Some(String::from("Blocked by Alt+Tab"));
    }
    if let Some(reason) = process::check_process_list(config) {
        return Some(reason);
    }
    if config.time_limit > 0.0 && start_time.elapsed().as_secs_f64() >= config.time_limit {
        return Some(format!("Time limit reached ({:.1}s)", config.time_limit));
    }
    None
}

/// Whether the cursor is in a pause zone right now. The click loop only checks
/// zones between cycles, so this is what lets a press that is still being held
/// (a long duty cycle, or Hold mode) let go as soon as the cursor enters one.
fn cursor_in_pause_zone(config: &ClickerConfig) -> bool {
    config.stop_zones_enabled
        && matches!(
            current_cursor_position().and_then(|cursor| detect_stop_zones(cursor, config)),
            Some((crate::engine::ZoneAction::Pause, _))
        )
}

fn update_target(
    config: &ClickerConfig,
    ctx: &ClickerContext,
    rng: &mut SmallRng,
    st: &mut LoopState,
) {
    if !ctx.has_position {
        return;
    }
    let target = current_cycle_target(config, st.click_point_index);
    let mut jitter_x = 0.0f64;
    let mut jitter_y = 0.0f64;
    if config.use_click_points() && target.radius > 0 {
        let angle = rng.next_f64() * 2.0 * PI;
        let r = rng.next_f64().sqrt() * target.radius as f64;
        jitter_x += r * angle.cos();
        jitter_y += r * angle.sin();
    }
    if config.cursor_nudge_chance_pct > 0.0
        && rng.next_f64() * 100.0 <= config.cursor_nudge_chance_pct
    {
        let angle = rng.next_f64() * 2.0 * PI;
        let nudge_radius = rng.next_f64().sqrt() * config.cursor_nudge_px;
        jitter_x += nudge_radius * angle.cos();
        jitter_y += nudge_radius * angle.sin();
    }
    st.target_x = (target.x as f64 + jitter_x) as i32;
    st.target_y = (target.y as f64 + jitter_y) as i32;
    let should_move =
        st.moved_click_point_index != Some(st.click_point_index) || config.cursor_nudge_px > 0.0;
    if !should_move {
        return;
    }
    if ctx.use_smoothing {
        let (cur_x, cur_y) = get_cursor_pos();
        if cur_x != st.target_x || cur_y != st.target_y {
            let smooth_dur =
                ((config.interval_secs * (0.2 + rng.next_f64() * 0.4)) * 1000.0) as u64;
            smooth_move(
                cur_x,
                cur_y,
                st.target_x,
                st.target_y,
                smooth_dur.clamp(1, 200),
                rng,
            );
        }
    } else {
        move_mouse(st.target_x, st.target_y);
    }
    st.moved_click_point_index = Some(st.click_point_index);
}

const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(250);

fn should_emit_progress(last: Instant, now: Instant) -> bool {
    now.saturating_duration_since(last) >= PROGRESS_EMIT_INTERVAL
}

fn emit_progress(app: &AppHandle, st: &mut LoopState) {
    let now = Instant::now();
    if !should_emit_progress(st.last_progress_emit, now) {
        return;
    }
    st.last_progress_emit = now;
    emit_status(app);
}

fn run_batch(
    config: &ClickerConfig,
    ctx: &ClickerContext,
    rng: &mut SmallRng,
    st: &mut LoopState,
    control: &RunControl,
    should_abort: &dyn Fn() -> bool,
) -> bool {
    let requested = if config.use_click_points() {
        st.click_point_clicks_remaining.min(ctx.batch_size)
    } else {
        ctx.batch_size
    };
    let limit_remaining = if config.limit > 0 {
        (config.limit as i64 - st.click_count).max(0) as usize
    } else {
        usize::MAX
    };
    let remaining = if config.use_click_points() {
        limit_remaining.min(st.click_point_clicks_remaining)
    } else {
        limit_remaining
    };
    let cycle_secs = next_cycle_secs(config, rng);
    let (single_plan, double_plan) = plans_for_cycle(cycle_secs, ctx.duty, ctx.double_click_gap_ms);
    let batch = plan_cycle_batch(requested, remaining, config.double_click_enabled);
    if batch.cycles == 0 {
        return false;
    }

    let batch_dur = cycle_secs * batch.cycles as f64;
    let batch_duration = Duration::try_from_secs_f64(batch_dur).unwrap_or_else(|_| {
        log::error!("[engine] batch duration {batch_dur} does not fit a Duration, using 1s");
        Duration::from_secs(1)
    });
    st.next_batch_time += batch_duration;
    if Instant::now().saturating_duration_since(st.next_batch_time) > batch_duration {
        st.next_batch_time = Instant::now();
    }
    let mut scroll_up = false;
    if ctx.is_scroll {
        // Catching up after a late wake-up must not beat the speed cap.
        let earliest = Instant::now() + Duration::from_secs_f64(1.0 / config.scroll_max_speed);
        st.next_batch_time = st.next_batch_time.max(earliest);
        scroll_up = st.scroll.next(config, rng);
        if limit_remaining > 1 {
            st.next_batch_time += st.scroll.pause_after_notch(config, rng);
        }
    }

    if control.is_active() {
        let hold_ms = single_plan.first_hold_ms.max(double_plan.second_hold_ms);
        let (pulse_x, pulse_y) = if ctx.has_position {
            (st.target_x, st.target_y)
        } else {
            get_cursor_pos()
        };
        crate::indicator::pulse(hold_ms, pulse_x, pulse_y);
        let cycle_start_ms = now_epoch_ms();
        let to_next = st
            .next_batch_time
            .saturating_duration_since(Instant::now())
            .as_millis() as u64;
        crate::indicator::schedule(
            cycle_start_ms,
            hold_ms as u64,
            to_next.saturating_sub(hold_ms as u64),
        );
    }

    let mut send_result = SendResult::Sent;

    if ctx.is_scroll {
        if should_abort() {
            return true;
        }
        send_result = send_scroll(scroll_up);
    } else if ctx.is_keyboard {
        if batch.double_cycles > 0 {
            send_result = send_key_presses(
                config.key_code,
                batch.double_cycles,
                config.keyboard_uppercase,
                double_plan,
                control,
                should_abort,
            );
        }
        if send_result == SendResult::Sent && batch.single_cycles > 0 {
            send_result = send_key_presses(
                config.key_code,
                batch.single_cycles,
                config.keyboard_uppercase,
                single_plan,
                control,
                should_abort,
            );
        }
    } else {
        if batch.double_cycles > 0 {
            send_result = send_clicks(
                ctx.down_flag,
                ctx.up_flag,
                batch.double_cycles,
                double_plan,
                control,
                should_abort,
            );
        }
        if send_result == SendResult::Sent && batch.single_cycles > 0 {
            send_result = send_clicks(
                ctx.down_flag,
                ctx.up_flag,
                batch.single_cycles,
                single_plan,
                control,
                should_abort,
            );
        }
    }

    if send_result.is_blocked() {
        st.stop_reason = String::from(INJECTION_REJECTED_REASON);
        st.stop_reason_finalized = true;
        return false;
    }

    if !control.is_active() {
        return false;
    }

    st.click_count += batch.physical_clicks as i64;
    CLICK_COUNT.store(st.click_count, Ordering::Relaxed);
    emit_progress(&control.app, st);

    let sleep_dur = st.next_batch_time.saturating_duration_since(Instant::now());
    if sleep_dur > Duration::ZERO {
        sleep_interruptible(sleep_dur, control, should_abort);
    }

    if config.use_click_points() {
        st.click_point_clicks_remaining = st
            .click_point_clicks_remaining
            .saturating_sub(batch.physical_clicks);
        if st.click_point_clicks_remaining == 0 {
            let next_index = (st.click_point_index + 1) % config.click_points.len();
            if config.stop_when_complete && next_index == 0 {
                st.stop_reason = String::from("All click points completed");
                st.stop_reason_finalized = true;
                let state = control.app.state::<ClickerState>();
                state
                    .active_click_point_index
                    .store(st.click_point_index as i64, Ordering::SeqCst);
                state.active_click_point_tick.fetch_add(1, Ordering::SeqCst);
                emit_status(&control.app);
                return false;
            }
            st.click_point_index = next_index;
            st.click_point_clicks_remaining =
                config.click_points[st.click_point_index].clicks.max(1);
            let state = control.app.state::<ClickerState>();
            state
                .active_click_point_index
                .store(st.click_point_index as i64, Ordering::SeqCst);
            state.active_click_point_tick.fetch_add(1, Ordering::SeqCst);
            emit_status(&control.app);
        }
    }

    true
}

fn cpu_usage(start_cycles: u64, cycle_freq: f64, elapsed_secs: f64) -> f64 {
    if elapsed_secs < 0.001 {
        return -1.0;
    }
    let end = thread_cycles();
    let delta = end.saturating_sub(start_cycles);
    let cpu_secs = delta as f64 / cycle_freq;
    let pct = (cpu_secs / elapsed_secs) * 100.0;
    if pct < 0.001 {
        -1.0
    } else {
        pct
    }
}

struct HeldKey {
    vk: u16,
    uppercase: bool,
    down: KeyDown,
}

impl HeldKey {
    fn new(vk: u16, uppercase: bool) -> Self {
        Self {
            vk,
            uppercase,
            down: KeyDown::default(),
        }
    }

    fn press(&mut self) -> bool {
        let press = send_key_down(self.vk, self.uppercase);
        self.down.latch(press);
        press.accepted()
    }

    fn release(&mut self) {
        if !self.down.held() {
            return;
        }
        let released = send_key_up(self.vk, self.down);
        self.down = after_release(self.down, released);
    }
}

impl Drop for HeldKey {
    fn drop(&mut self) {
        self.release();
    }
}

pub fn start_clicker(config: ClickerConfig, control: RunControl) -> RunOutcome {
    CLICK_COUNT.store(0, Ordering::SeqCst);
    process::reset_foreground_unknown_grace();
    reset_cursor_unreadable_grace();
    let _timer = TimerResolutionGuard::new();

    let cycle_freq = measure_cycle_freq();
    let cpu_start = thread_cycles();
    let start_time = Instant::now();
    let mut rng = SmallRng::new();
    let ctx = ClickerContext::new(&config);
    let mut st = LoopState::new(&config);

    if ctx.has_position {
        move_mouse(st.target_x, st.target_y);
        st.moved_click_point_index = Some(0);
    }
    if config.use_click_points() {
        let state = control.app.state::<ClickerState>();
        state.active_click_point_index.store(0, Ordering::SeqCst);
        state.active_click_point_tick.fetch_add(1, Ordering::SeqCst);
        emit_status(&control.app);
    }

    let should_abort = || check_abort(&config, start_time).is_some();
    let clicker_state = control.app.state::<ClickerState>();

    // Keyboard hold mode: emulate Windows auto-repeat
    if ctx.keyboard_hold_mode {
        let mut held = HeldKey::new(ctx.key_code, ctx.keyboard_uppercase);
        // Send initial key down
        if !held.press() {
            st.stop_reason = String::from(INJECTION_REJECTED_REASON);
            st.stop_reason_finalized = true;
            let elapsed = start_time.elapsed().as_secs_f64();
            let avg_cpu = cpu_usage(cpu_start, cycle_freq, elapsed);
            return RunOutcome {
                stop_reason: st.stop_reason,
                click_count: st.click_count,
                elapsed_secs: elapsed,
                avg_cpu,
            };
        }
        st.click_count += 1;
        CLICK_COUNT.store(st.click_count, Ordering::Relaxed);

        // Wait for initial repeat delay
        let delay_dur = Duration::from_millis(ctx.keyboard_repeat_delay_ms as u64);
        sleep_interruptible(delay_dur, &control, &should_abort);
        if !control.is_active() || should_abort() {
            let elapsed = start_time.elapsed().as_secs_f64();
            let avg_cpu = cpu_usage(cpu_start, cycle_freq, elapsed);
            return RunOutcome {
                stop_reason: st.stop_reason,
                click_count: st.click_count,
                elapsed_secs: elapsed,
                avg_cpu,
            };
        }

        // Auto-repeat loop: send repeated KEYDOWN at repeat interval
        let mut last_repeat = Instant::now();
        while control.is_active() {
            if config.limit > 0 && st.click_count >= config.limit as i64 {
                st.stop_reason = format!("Click limit reached ({})", config.limit);
                break;
            }

            let zone_hit = if config.stop_zones_enabled && !config.stop_zones.is_empty() {
                current_cursor_position().and_then(|cursor| detect_stop_zones(cursor, &config))
            } else {
                None
            };

            if let Some((crate::engine::ZoneAction::Stop, _)) = zone_hit {
                st.stop_reason = String::from("Custom stop zone failsafe");
                break;
            }

            if let Some(reason) = should_stop_for_failsafe(&config) {
                st.stop_reason = reason;
                break;
            }
            if config.task_switcher_stop_enabled && process::is_task_switcher_active() {
                st.stop_reason = String::from("Blocked by Alt+Tab");
                break;
            }
            if let Some(reason) = process::check_process_list(&config) {
                st.stop_reason = reason;
                break;
            }
            if config.time_limit > 0.0 && start_time.elapsed().as_secs_f64() >= config.time_limit {
                st.stop_reason = format!("Time limit reached ({:.1}s)", config.time_limit);
                break;
            }

            let zone_paused = matches!(zone_hit, Some((crate::engine::ZoneAction::Pause, _)));
            if control.is_current_generation()
                && clicker_state
                    .paused_by_zone
                    .swap(zone_paused, Ordering::SeqCst)
                    != zone_paused
            {
                emit_status(&control.app);
            }

            if clicker_state.paused.load(Ordering::SeqCst) || zone_paused {
                held.release();
                std::thread::sleep(std::time::Duration::from_millis(10));
                continue;
            }

            // Send repeated key down (auto-repeat)
            let repeat_interval =
                Duration::from_millis(ctx.keyboard_repeat_interval_ms.max(1) as u64);
            if last_repeat.elapsed() >= repeat_interval {
                let (pulse_x, pulse_y) = get_cursor_pos();
                crate::indicator::pulse(ctx.keyboard_repeat_interval_ms.max(1), pulse_x, pulse_y);
                if !held.press() {
                    st.stop_reason = String::from(INJECTION_REJECTED_REASON);
                    st.stop_reason_finalized = true;
                    break;
                }
                st.click_count += 1;
                CLICK_COUNT.store(st.click_count, Ordering::Relaxed);
                emit_progress(&control.app, &mut st);
                last_repeat = Instant::now();
            }

            let until_next = (last_repeat + repeat_interval)
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(10));
            if !until_next.is_zero() {
                std::thread::sleep(until_next);
            }
        }

        // Release key on exit
        let elapsed = start_time.elapsed().as_secs_f64();
        let avg_cpu = cpu_usage(cpu_start, cycle_freq, elapsed);
        return RunOutcome {
            stop_reason: st.stop_reason,
            click_count: st.click_count,
            elapsed_secs: elapsed,
            avg_cpu,
        };
    }

    // Normal mode (mouse or keyboard with <100% duty)
    // Entering a pause zone also cuts the current cycle short (releasing any held press).
    let should_cut_cycle = || should_abort() || cursor_in_pause_zone(&config);
    while control.is_active() {
        if config.limit > 0 && st.click_count >= config.limit as i64 {
            st.stop_reason = format!("Click limit reached ({})", config.limit);
            break;
        }

        let zone_hit = if config.stop_zones_enabled && !config.stop_zones.is_empty() {
            current_cursor_position().and_then(|cursor| detect_stop_zones(cursor, &config))
        } else {
            None
        };

        if let Some((crate::engine::ZoneAction::Stop, _)) = zone_hit {
            st.stop_reason = String::from("Custom stop zone failsafe");
            break;
        }

        if let Some(reason) = should_stop_for_failsafe(&config) {
            st.stop_reason = reason;
            break;
        }
        if config.task_switcher_stop_enabled && process::is_task_switcher_active() {
            st.stop_reason = String::from("Blocked by Alt+Tab");
            break;
        }
        if let Some(reason) = process::check_process_list(&config) {
            st.stop_reason = reason;
            break;
        }
        if config.time_limit > 0.0 && start_time.elapsed().as_secs_f64() >= config.time_limit {
            st.stop_reason = format!("Time limit reached ({:.1}s)", config.time_limit);
            break;
        }

        let zone_paused = matches!(zone_hit, Some((crate::engine::ZoneAction::Pause, _)));
        if control.is_current_generation()
            && clicker_state
                .paused_by_zone
                .swap(zone_paused, Ordering::SeqCst)
                != zone_paused
        {
            emit_status(&control.app);
        }

        if clicker_state.paused.load(Ordering::SeqCst) || zone_paused {
            // Resume on a fresh cycle once the pause ends, instead of waiting
            // out whatever was left of the cycle the pause cut short.
            st.next_batch_time = Instant::now();
            std::thread::sleep(std::time::Duration::from_millis(10));
            continue;
        }

        update_target(&config, &ctx, &mut rng, &mut st);

        if !run_batch(
            &config,
            &ctx,
            &mut rng,
            &mut st,
            &control,
            &should_cut_cycle,
        ) {
            if control.is_active() && !st.stop_reason_finalized {
                st.stop_reason = format!("Click limit reached ({})", config.limit);
            }
            break;
        }
    }

    let elapsed = start_time.elapsed().as_secs_f64();
    let avg_cpu = cpu_usage(cpu_start, cycle_freq, elapsed);

    RunOutcome {
        stop_reason: st.stop_reason,
        click_count: st.click_count,
        elapsed_secs: elapsed,
        avg_cpu,
    }
}

pub fn get_click_count() -> i64 {
    CLICK_COUNT.load(Ordering::Relaxed)
}

pub fn sleep_interruptible(
    remaining: Duration,
    control: &RunControl,
    should_abort: &dyn Fn() -> bool,
) {
    let tick = Duration::from_millis(10);
    let start = Instant::now();
    let mut elapsed = start.elapsed();
    while control.is_active() && elapsed < remaining {
        if should_abort() {
            return;
        }
        let left = remaining.saturating_sub(elapsed);
        std::thread::sleep(left.min(tick));
        elapsed = start.elapsed();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::engine::cycle::ClickCycleKind;

    fn sample_settings() -> ClickerSettings {
        ClickerSettings::default()
    }

    fn sample_config() -> ClickerConfig {
        ClickerConfig {
            interval_secs: 0.04,
            variation: 0.0,
            limit: 0,
            duty: 45.0,
            time_limit: 0.0,
            button: 1,
            double_click_enabled: false,
            double_click_gap_ms: 450,
            click_points_enabled: false,
            stop_zones_enabled: false,
            stop_when_complete: false,
            click_points: Vec::new(),
            cursor_nudge_px: 0.0,
            cursor_nudge_chance_pct: 0.0,
            smoothing: 0,
            stop_zones: Vec::new(),
            corner_stop_enabled: true,
            corner_stop_tl: 50,
            corner_stop_tr: 50,
            corner_stop_bl: 50,
            corner_stop_br: 50,
            edge_stop_enabled: true,
            edge_stop_top: 40,
            edge_stop_right: 40,
            edge_stop_bottom: 40,
            edge_stop_left: 40,
            input_type: crate::engine::InputType::Mouse,
            key_code: 0,
            scroll_up: (3, 8),
            scroll_down: (3, 8),
            scroll_max_speed: 50.0,
            scroll_pause_ms: (0, 0),
            keyboard_uppercase: false,
            process_list_enabled: false,
            process_list_mode: crate::engine::ProcessListMode::Whitelist,

            process_list_entries: Vec::new(),
            task_switcher_stop_enabled: false,
        }
    }

    #[test]
    fn cursor_nudge_stays_enabled_so_games_resample_cursor_position() {
        let config = build_config(&sample_settings()).expect("default settings should build");

        assert!(
            config.cursor_nudge_px > 0.0,
            "a zero-pixel nudge is filtered out, so games never resample the cursor position"
        );
        assert!(
            config.cursor_nudge_chance_pct > 0.0 && config.cursor_nudge_chance_pct <= 100.0,
            "the nudge needs a chance above zero and at most 100 percent to fire"
        );
    }

    fn scroll_config() -> ClickerConfig {
        ClickerConfig {
            input_type: crate::engine::InputType::Scroll,
            ..sample_config()
        }
    }

    fn scroll_series(config: &ClickerConfig, notches: usize) -> Vec<(bool, u32)> {
        let mut rng = SmallRng::new();
        let mut state = ScrollState::new();
        let mut series = Vec::new();
        let mut length = 0;
        for _ in 0..notches {
            let up = state.next(config, &mut rng);
            length += 1;
            if state.remaining == 0 {
                series.push((up, length));
                length = 0;
            }
        }
        series
    }

    #[test]
    fn scroll_alternates_series_inside_their_ranges() {
        let mut config = scroll_config();
        config.scroll_up = (3, 8);
        config.scroll_down = (1, 2);
        let series = scroll_series(&config, 2_000);
        assert!(series.len() > 100);
        for (index, (up, length)) in series.iter().enumerate() {
            assert_eq!(*up, index % 2 == 0);
            let (min, max) = if *up { (3, 8) } else { (1, 2) };
            assert!((min..=max).contains(length), "up={up} length={length}");
        }
        for expected in 3..=8 {
            assert!(series.contains(&(true, expected)));
        }
    }

    #[test]
    fn scroll_skips_a_direction_with_a_zero_maximum() {
        let mut config = scroll_config();
        config.scroll_down = (0, 0);
        assert!(scroll_series(&config, 200).iter().all(|(up, _)| *up));

        config.scroll_down = (0, 2);
        config.scroll_up = (0, 0);
        assert!(scroll_series(&config, 200).iter().all(|(up, _)| !up));
    }

    #[test]
    fn scroll_pauses_only_after_a_series() {
        let mut config = scroll_config();
        config.scroll_pause_ms = (200, 800);
        let mut rng = SmallRng::new();
        let mut state = ScrollState::new();
        for _ in 0..500 {
            state.next(&config, &mut rng);
            let pause = state.pause_after_notch(&config, &mut rng).as_millis();
            if state.remaining == 0 {
                assert!((200..=800).contains(&pause));
            } else {
                assert_eq!(pause, 0);
            }
        }

        config.scroll_pause_ms = (0, 0);
        state.remaining = 0;
        assert!(state.pause_after_notch(&config, &mut rng).is_zero());
    }

    #[test]
    fn scroll_interval_never_beats_the_speed_cap() {
        let mut config = scroll_config();
        config.interval_secs = 0.01;
        config.scroll_max_speed = 10.0;
        let mut rng = SmallRng::new();
        for variation in [0.0, 200.0] {
            config.variation = variation;
            for _ in 0..1_000 {
                assert!(next_cycle_secs(&config, &mut rng) >= 0.1);
            }
        }
    }

    #[test]
    fn scroll_config_orders_ranges_and_ignores_click_only_options() {
        let mut settings = sample_settings();
        settings.input_type = "scroll".to_string();
        settings.scroll_up_min = 9;
        settings.scroll_up_max = 2;
        settings.scroll_pause_min = 500;
        settings.scroll_pause_max = 100;
        settings.double_click_enabled = true;
        let config = build_config(&settings).expect("scroll settings should build");
        assert_eq!(config.input_type, crate::engine::InputType::Scroll);
        assert_eq!(config.scroll_up, (2, 9));
        assert_eq!(config.scroll_pause_ms, (100, 500));
        assert!(!config.double_click_enabled);
        assert_eq!(config.duty, 0.0);
    }

    #[test]
    fn scroll_config_rejects_both_directions_off() {
        let mut settings = sample_settings();
        settings.input_type = "scroll".to_string();
        settings.scroll_up_min = 0;
        settings.scroll_up_max = 0;
        settings.scroll_down_min = 0;
        settings.scroll_down_max = 0;
        assert!(matches!(
            build_config(&settings),
            Err(AppError::NoScrollAmount)
        ));
        settings.input_type = "mouse".to_string();
        assert!(build_config(&settings).is_ok());
    }

    #[test]
    fn double_click_batch_uses_single_cycle_when_only_one_click_remains() {
        assert_eq!(
            plan_cycle_batch(1, 1, true),
            CycleBatchPlan {
                cycles: 1,
                double_cycles: 0,
                single_cycles: 1,
                physical_clicks: 1,
            }
        );
    }

    #[test]
    fn double_click_batch_prefers_full_double_cycles_when_possible() {
        assert_eq!(
            plan_cycle_batch(2, 3, true),
            CycleBatchPlan {
                cycles: 2,
                double_cycles: 1,
                single_cycles: 1,
                physical_clicks: 3,
            }
        );
    }

    #[test]
    fn single_click_batch_is_clamped_to_remaining_clicks() {
        let remaining_clicks = 3;
        let plan = plan_cycle_batch(10, remaining_clicks, false);

        assert_eq!(plan.cycles, remaining_clicks);
        assert_eq!(plan.single_cycles, remaining_clicks);
        assert_eq!(plan.double_cycles, 0);
        assert_eq!(plan.physical_clicks, remaining_clicks);
    }

    #[test]
    fn progress_emits_are_throttled() {
        let start = Instant::now();
        assert!(!should_emit_progress(start, start));
        assert!(!should_emit_progress(
            start,
            start + Duration::from_millis(249)
        ));
        assert!(should_emit_progress(
            start,
            start + Duration::from_millis(250)
        ));
    }

    #[test]
    fn duration_mode_interval_uses_the_duration_fields() {
        let mut settings = sample_settings();
        settings.rate_input_mode = String::from("duration");
        settings.duration_hours = 24;
        settings.duration_minutes = 0;
        settings.duration_seconds = 0;
        settings.duration_milliseconds = 0;

        let interval = interval_secs_from_settings(&settings).expect("a day should work");
        assert!((interval - 86_400.0).abs() < f64::EPSILON);

        settings.rate_input_mode = String::from("rate");
        settings.click_speed = 1.0;
        settings.click_interval = String::from("d");
        let interval = interval_secs_from_settings(&settings).expect("a day should work");
        assert!((interval - 86_400.0).abs() < f64::EPSILON);
    }

    #[test]
    fn rate_mode_interval_calculation_scales_each_unit_from_click_speed() {
        let mut settings = sample_settings();
        settings.click_speed = 25.0;

        settings.click_interval = "s".to_string();
        let interval = interval_secs_from_settings(&settings).expect("seconds should work");
        assert!((interval - 1.0 / 25.0).abs() < f64::EPSILON);

        settings.click_interval = "m".to_string();
        let interval = interval_secs_from_settings(&settings).expect("minutes should work");
        assert!((interval - 60.0 / 25.0).abs() < f64::EPSILON);

        settings.click_interval = "h".to_string();
        let interval = interval_secs_from_settings(&settings).expect("hours should work");
        assert!((interval - 3600.0 / 25.0).abs() < f64::EPSILON);

        settings.click_interval = "d".to_string();
        let interval = interval_secs_from_settings(&settings).expect("days should work");
        assert!((interval - 86400.0 / 25.0).abs() < f64::EPSILON);
    }

    #[test]
    fn duration_mode_interval_calculation_uses_one_millisecond_minimum() {
        let mut settings = sample_settings();
        settings.rate_input_mode = "duration".to_string();
        settings.duration_hours = 0;

        let interval = interval_secs_from_settings(&settings).expect("duration should work");
        assert!((interval - 0.040).abs() < f64::EPSILON);

        settings.duration_milliseconds = 0;
        let minimum_interval =
            interval_secs_from_settings(&settings).expect("duration should work");
        assert!((minimum_interval - 0.001).abs() < f64::EPSILON);
    }

    #[test]
    fn duration_mode_interval_calculation_handles_multi_part_duration() {
        let mut settings = sample_settings();
        settings.rate_input_mode = "duration".to_string();
        settings.duration_hours = 0;
        settings.duration_minutes = 1;
        settings.duration_seconds = 35;
        settings.duration_milliseconds = 250;

        let interval = interval_secs_from_settings(&settings).expect("duration should work");
        assert!((interval - 95.25).abs() < f64::EPSILON);
    }

    #[test]
    fn click_point_rotation_is_round_robin() {
        let mut config = sample_config();
        config.click_points_enabled = true;
        config.click_points = vec![
            ClickPointTarget {
                x: 10,
                y: 10,
                clicks: 1,
                radius: 0,
            },
            ClickPointTarget {
                x: 20,
                y: 20,
                clicks: 1,
                radius: 0,
            },
        ];

        assert_eq!(
            current_cycle_target(&config, 0),
            ClickPointTarget {
                x: 10,
                y: 10,
                clicks: 1,
                radius: 0
            }
        );
        assert_eq!(
            current_cycle_target(&config, 1),
            ClickPointTarget {
                x: 20,
                y: 20,
                clicks: 1,
                radius: 0
            }
        );
        assert_eq!(
            current_cycle_target(&config, 2),
            ClickPointTarget {
                x: 10,
                y: 10,
                clicks: 1,
                radius: 0
            }
        );
    }

    #[test]
    fn plans_scale_the_hold_with_the_actual_cycle() {
        let (single, double) = plans_for_cycle(5.0, 50.0, 40);
        assert_eq!(single.first_hold_ms, 2_500);
        assert_eq!(double.first_hold_ms, 40);
        assert_eq!(double.inter_click_gap_ms, 0);
        assert_eq!(double.second_hold_ms, 40);

        let (single, _) = plans_for_cycle(2.0, 50.0, 40);
        assert_eq!(single.first_hold_ms, 1_000);

        let (single, _) = plans_for_cycle(1.0, 100.0, 40);
        assert_eq!(single.first_hold_ms, 1_000);

        let (single, _) = plans_for_cycle(0.01, 50.0, 40);
        assert_eq!(single.first_hold_ms, 5);

        let (single, double) = plans_for_cycle(0.2, 45.0, 450);
        assert_eq!(single.first_hold_ms, 90);
        assert_eq!(double.first_hold_ms, 45);
        assert_eq!(double.inter_click_gap_ms, 110);
        assert_eq!(double.second_hold_ms, 45);
        assert!(double.first_hold_ms + double.inter_click_gap_ms <= 450);
    }

    #[test]
    fn duty_cycle_means_the_same_share_in_double_and_single_mode() {
        for duty in [10u32, 45, 50, 90, 100] {
            let (single, double) = plans_for_cycle(0.2, duty as f64, 450);
            let double_down_ms = double.first_hold_ms + double.second_hold_ms;

            assert_eq!(single.first_hold_ms, 200 * duty / 100, "duty={duty}");
            assert_eq!(double_down_ms, single.first_hold_ms, "duty={duty}");
            assert_eq!(double_down_ms * 100, 200 * duty, "duty={duty}");
        }

        for duty in [10u32, 45, 50, 90] {
            let (single, double) = plans_for_cycle(1.0, duty as f64, 450);
            let double_down_ms = double.first_hold_ms + double.second_hold_ms;

            assert_eq!(double_down_ms, single.first_hold_ms, "duty={duty}");
            assert_eq!(double_down_ms * 100, 1_000 * duty, "duty={duty}");
        }
    }

    #[test]
    fn double_click_at_five_cps_splits_the_duty_across_the_pair() {
        let (single, double) = plans_for_cycle(0.2, 45.0, 450);
        assert_eq!(single.first_hold_ms, 90);
        assert_eq!(double.first_hold_ms, 45);
        assert_eq!(double.second_hold_ms, 45);
        assert_eq!(double.inter_click_gap_ms, 110);
        assert_eq!(double.first_hold_ms + double.inter_click_gap_ms, 155);
        assert_eq!(double.first_hold_ms + double.second_hold_ms, 90);

        let (_, double) = plans_for_cycle(0.2, 90.0, 450);
        assert_eq!(double.first_hold_ms, 90);
        assert_eq!(double.second_hold_ms, 90);
        assert_eq!(double.inter_click_gap_ms, 20);
        assert_eq!(double.first_hold_ms + double.second_hold_ms, 180);

        let (_, double) = plans_for_cycle(0.2, 100.0, 450);
        assert_eq!(double.first_hold_ms, 100);
        assert_eq!(double.second_hold_ms, 100);
        assert_eq!(double.inter_click_gap_ms, 0);
        assert_eq!(double.first_hold_ms + double.second_hold_ms, 200);
    }

    #[test]
    fn double_click_at_one_cps_above_ninety_percent_hits_the_double_click_window() {
        let (single, double) = plans_for_cycle(1.0, 100.0, 450);

        assert_eq!(single.first_hold_ms, 1_000);
        assert_eq!(double.first_hold_ms, 450);
        assert_eq!(double.second_hold_ms, 450);
        assert_eq!(double.inter_click_gap_ms, 0);
        assert_eq!(double.first_hold_ms + double.second_hold_ms, 900);
        assert!(double.first_hold_ms + double.inter_click_gap_ms <= 450);
    }

    #[test]
    fn plans_for_cycle_at_one_hundred_cps_keeps_both_holds_inside_the_cycle() {
        let (single, double) = plans_for_cycle(0.01, 45.0, 450);

        assert_eq!(single.first_hold_ms, 4);
        assert_eq!(double.first_hold_ms, 2);
        assert_eq!(double.inter_click_gap_ms, 6);
        assert_eq!(double.second_hold_ms, 2);
    }

    #[test]
    fn plans_for_cycle_at_one_cps_keeps_the_press_pair_inside_the_double_click_window() {
        let (single, double) = plans_for_cycle(1.0, 45.0, 450);

        assert_eq!(single.first_hold_ms, 450);
        assert_eq!(double.first_hold_ms, 225);
        assert_eq!(double.inter_click_gap_ms, 225);
        assert_eq!(double.second_hold_ms, 225);
        assert_eq!(double.first_hold_ms + double.inter_click_gap_ms, 450);
        assert!(double.first_hold_ms + double.inter_click_gap_ms <= 450);
    }

    #[test]
    fn double_click_with_the_duty_cycle_disabled_sends_two_presses_at_five_cps() {
        let mut settings = sample_settings();
        settings.click_speed = 5.0;
        settings.click_interval = String::from("s");
        settings.duty_cycle_enabled = false;
        settings.double_click_enabled = true;

        let config = build_config(&settings).expect("five CPS with double click should build");
        let ctx = ClickerContext::new(&config);
        let (_, double_plan) =
            plans_for_cycle(config.interval_secs, ctx.duty, config.double_click_gap_ms);
        let cycle_ms = 200;

        assert_eq!(ctx.duty, 0.01);
        assert_eq!(double_plan.kind, ClickCycleKind::Double);
        assert_eq!(double_plan.first_hold_ms, 0);
        assert_eq!(double_plan.second_hold_ms, 0);
        assert_eq!(
            double_plan.inter_click_gap_ms,
            cycle_ms.min(config.double_click_gap_ms)
        );

        let batch = plan_cycle_batch(1, usize::MAX, config.double_click_enabled);
        assert_eq!(batch.double_cycles, 1);
        assert_eq!(batch.single_cycles, 0);
        assert_eq!(batch.physical_clicks, 2);
    }

    #[test]
    fn double_click_at_one_thousand_cps_keeps_both_presses() {
        let mut settings = sample_settings();
        settings.click_speed = 1_000.0;
        settings.click_interval = String::from("s");
        settings.double_click_enabled = true;

        let config = build_config(&settings).expect("one thousand CPS with double click builds");
        let ctx = ClickerContext::new(&config);
        let (_, double_plan) =
            plans_for_cycle(config.interval_secs, ctx.duty, config.double_click_gap_ms);

        assert_eq!(ctx.duty, 1.0);
        assert_eq!(double_plan.kind, ClickCycleKind::Double);
        assert_eq!(double_plan.first_hold_ms, 0);
        assert_eq!(double_plan.inter_click_gap_ms, 1);
        assert_eq!(double_plan.second_hold_ms, 0);
        assert!(
            double_plan.first_hold_ms + double_plan.inter_click_gap_ms
                <= config.double_click_gap_ms
        );

        let batch = plan_cycle_batch(1, usize::MAX, config.double_click_enabled);
        assert_eq!(batch.double_cycles, 1);
        assert_eq!(batch.single_cycles, 0);
        assert_eq!(batch.physical_clicks, 2);
    }

    fn zone(x: i32, action: crate::engine::ZoneAction) -> crate::engine::StopZoneConfig {
        crate::engine::StopZoneConfig {
            rect: VirtualScreenRect::new(x, 0, 100, 100),
            action,
        }
    }

    #[test]
    fn a_held_press_is_cut_only_inside_a_pause_zone() {
        use crate::engine::ZoneAction;

        let mut config = sample_config();
        config.stop_zones_enabled = true;
        config.stop_zones = vec![
            zone(0, ZoneAction::Pause),
            zone(50, ZoneAction::Start),
            zone(400, ZoneAction::Stop),
        ];

        // Plain pause zone.
        assert!(matches!(
            detect_stop_zones((10, 10), &config),
            Some((ZoneAction::Pause, _))
        ));
        // A start zone on top of it wins, same as at the top of the click loop.
        assert!(!matches!(
            detect_stop_zones((60, 10), &config),
            Some((ZoneAction::Pause, _))
        ));
        // Stop zones are already handled by the failsafe check.
        assert!(!matches!(
            detect_stop_zones((450, 10), &config),
            Some((ZoneAction::Pause, _))
        ));
        // Outside every zone.
        assert!(!matches!(
            detect_stop_zones((300, 300), &config),
            Some((ZoneAction::Pause, _))
        ));
    }

    #[test]
    fn start_zone_cannot_stop_a_replacement_run() {
        let zone_run_generation = 5;
        let manual_run_generation = 7;

        let claim_after_teardown =
            zone_claim_after_release(zone_run_generation, zone_run_generation);
        assert_eq!(claim_after_teardown, 0);
        assert!(!zone_claim_matches(
            claim_after_teardown,
            manual_run_generation
        ));

        let claim_of_another_generation =
            zone_claim_after_release(zone_run_generation, manual_run_generation);
        assert_eq!(claim_of_another_generation, zone_run_generation);
    }

    #[test]
    fn a_finished_run_never_leaves_a_zone_claim_behind() {
        let running = AtomicBool::new(false);
        let generation = AtomicU64::new(0);
        let claim = AtomicU64::new(0);

        let zone_generation =
            begin_run(&running, &generation, &claim, true).expect("the zone starts a run");
        assert_eq!(claim.load(Ordering::SeqCst), zone_generation);

        assert!(end_run(&running, &generation, &claim));
        assert_eq!(claim.load(Ordering::SeqCst), 0);
        assert!(!zone_claim_matches(
            claim.load(Ordering::SeqCst),
            generation.load(Ordering::SeqCst)
        ));

        let manual_generation =
            begin_run(&running, &generation, &claim, false).expect("manual run starts");
        assert_ne!(manual_generation, zone_generation);
        assert_eq!(claim.load(Ordering::SeqCst), 0);
        end_run(&running, &generation, &claim);
    }

    #[test]
    fn a_stop_cannot_land_between_the_run_publication_and_its_zone_claim() {
        let running = std::sync::Arc::new(AtomicBool::new(false));
        let generation = std::sync::Arc::new(AtomicU64::new(0));
        let claim = std::sync::Arc::new(AtomicU64::new(0));

        let transition = RUN_TRANSITION.lock().unwrap_or_else(poisoned_inner);
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let started = {
            let running = std::sync::Arc::clone(&running);
            let generation = std::sync::Arc::clone(&generation);
            let claim = std::sync::Arc::clone(&claim);
            std::thread::spawn(move || {
                let outcome = begin_run(&running, &generation, &claim, true);
                let _ = started_tx.send(outcome);
            })
        };

        assert!(
            started_rx.recv_timeout(Duration::from_millis(50)).is_err(),
            "the start must stay inside the transition until its claim is published"
        );
        drop(transition);

        let zone_generation = started_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("the start publishes after the transition is released")
            .expect("no other run holds the flags");
        started.join().expect("start thread joins");

        assert_eq!(claim.load(Ordering::SeqCst), zone_generation);
        assert!(end_run(&running, &generation, &claim));
        assert_eq!(claim.load(Ordering::SeqCst), 0);
        assert!(!running.load(Ordering::SeqCst));
    }

    #[test]
    fn run_flags_are_released_after_a_manual_stop() {
        assert!(!run_flags_superseded(3, 4, false));
    }

    #[test]
    fn run_flags_are_released_when_the_generation_is_unchanged() {
        assert!(!run_flags_superseded(3, 3, true));
    }

    #[test]
    fn run_flags_stay_with_a_live_newer_run() {
        assert!(run_flags_superseded(3, 4, true));
    }

    #[test]
    fn keyboard_uppercase_is_enabled_only_for_letter_keys() {
        let mut settings = sample_settings();
        settings.input_type = "keyboard".to_string();
        settings.keyboard_key = "a".to_string();
        settings.keyboard_key_case = "upper".to_string();

        let config = build_config(&settings).expect("letter key should parse");
        assert_eq!(config.key_code, b'A' as u16);
        assert!(config.keyboard_uppercase);

        settings.keyboard_key = "1".to_string();
        let config = build_config(&settings).expect("digit key should parse");
        assert_eq!(config.key_code, b'1' as u16);
        assert!(!config.keyboard_uppercase);
    }

    #[test]
    fn keyboard_hold_mode_detected_at_100_percent_duty_at_600_cps() {
        let mut config = sample_config();
        config.input_type = crate::engine::InputType::Keyboard;
        config.key_code = b'A' as u16;
        config.duty = 100.0;
        config.interval_secs = 1.0 / 600.0;

        let ctx = ClickerContext::new(&config);
        assert!(ctx.keyboard_hold_mode);
        assert_eq!(ctx.duty, 1.0);
    }

    #[test]
    fn keyboard_hold_mode_detected_at_100_percent_duty() {
        let mut config = sample_config();
        config.input_type = crate::engine::InputType::Keyboard;
        config.key_code = b'A' as u16;
        config.duty = 100.0;
        config.interval_secs = 0.1; // 10 CPS

        let ctx = ClickerContext::new(&config);
        assert!(ctx.keyboard_hold_mode);
        assert!(ctx.keyboard_repeat_delay_ms > 0);
        assert!(ctx.keyboard_repeat_interval_ms > 0);
    }

    #[test]
    fn keyboard_hold_mode_not_activated_below_100_percent() {
        let mut config = sample_config();
        config.input_type = crate::engine::InputType::Keyboard;
        config.key_code = b'A' as u16;
        config.duty = 99.9;
        config.interval_secs = 0.1;

        let ctx = ClickerContext::new(&config);
        assert!(!ctx.keyboard_hold_mode);
    }

    #[test]
    fn mouse_mode_never_uses_hold_mode() {
        let mut config = sample_config();
        config.input_type = crate::engine::InputType::Mouse;
        config.duty = 100.0;
        config.interval_secs = 0.1;

        let ctx = ClickerContext::new(&config);
        assert!(!ctx.keyboard_hold_mode);
    }

    #[test]
    fn keyboard_no_key_code_no_hold_mode() {
        let mut config = sample_config();
        config.input_type = crate::engine::InputType::Keyboard;
        config.key_code = 0;
        config.duty = 100.0;

        let ctx = ClickerContext::new(&config);
        assert!(!ctx.keyboard_hold_mode);
    }
}
