/** Times: how they are stored, how they read, and when a snooze ends. */

/** As the server writes them. @param {Date | number | string} date */
export const iso = (date) => new Date(date).toISOString().replace(/\.\d+Z$/, 'Z');

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** @param {string} at @param {number} [now] */
export function ago(at, now = Date.now()) {
  const passed = now - Date.parse(at);
  if (passed < MINUTE) return 'just now';
  if (passed < HOUR) return `${Math.floor(passed / MINUTE)} min ago`;
  if (passed < DAY) return `${Math.floor(passed / HOUR)} hr ago`;
  if (passed < 2 * DAY) return '1 day ago';
  if (passed < 6 * DAY) return `${Math.floor(passed / DAY)} days ago`;
  return new Date(at).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: passed > 300 * DAY ? 'numeric' : undefined,
  });
}

/** Day and time. @param {Date | string} at */
export const when = (at) =>
  new Date(at).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** @param {string} at */
export function day(at) {
  const date = new Date(at);
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

/**
 * Snooze presets: 8 in the morning, in the reader's own time zone.
 *
 * @param {Date} [now]
 * @returns {[label: string, until: Date][]}
 */
export function snoozeTimes(now = new Date()) {
  const [year, month, date] = [now.getFullYear(), now.getMonth(), now.getDate()];
  /** @param {number} days */
  const inDays = (days) => new Date(year, month, date + days, 8);
  const toMonday = (8 - now.getDay()) % 7 || 7;
  // the same date next month, or that month's last day when it is shorter
  const lastOfNextMonth = new Date(year, month + 2, 0).getDate();
  return [
    ['Tomorrow', inDays(1)],
    ['In three days', inDays(3)],
    ['In seven days', inDays(7)],
    ['Next week', inDays(toMonday)],
    ['In two weeks', inDays(14)],
    ['In one month', new Date(year, month + 1, Math.min(date, lastOfNextMonth), 8)],
  ];
}
