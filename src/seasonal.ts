const SNOW_SEASON_START_MONTH = 11; // December
const SNOW_SEASON_END_MONTH = 0; // January

/** Snow runs from December 1 through January 31, local time. */
export function isSnowSeason(date: Date = new Date()): boolean {
  const month = date.getMonth();
  return month === SNOW_SEASON_START_MONTH || month === SNOW_SEASON_END_MONTH;
}

/**
 * Captured once when the UI loads. Restarting after the season re-evaluates it.
 */
export const SNOW_SEASON_ACTIVE_AT_LAUNCH = isSnowSeason();
