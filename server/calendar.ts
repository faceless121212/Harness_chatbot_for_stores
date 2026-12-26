// Prague calendar: dates, Czech public holidays and business days (D2, D21).
// Calendar dates are plain 'YYYY-MM-DD' strings in Prague time. Pure functions, no store state.

const TZ = 'Europe/Prague';
const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function pragueParts(d: Date) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Calendar date in Prague for an instant. */
export function pragueDate(d: Date): string {
  const p = pragueParts(d);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** The instant for a Prague wall-clock time. */
export function pragueTime(dateStr: string, h = 0, mi = 0, s = 0, ms = 0): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi, s, ms);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const p = pragueParts(new Date(guess));
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s, ms);
    guess += wall - shown;
  }
  return new Date(guess);
}

export const startOfDay = (dateStr: string) => pragueTime(dateStr, 0, 0, 0, 0);
/** Last moment of a Prague calendar day (deadlines include their last day until 23:59, D21). */
export const endOfDay = (dateStr: string) => pragueTime(dateStr, 23, 59, 59, 999);

export function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

function easterSunday(year: number): string {
  // Anonymous Gregorian algorithm.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const FIXED_HOLIDAYS = ['01-01', '05-01', '05-08', '07-05', '07-06', '09-28', '10-28', '11-17', '12-24', '12-25', '12-26'];

/** Czech public holidays: fixed dates plus Good Friday and Easter Monday. */
export function isCzechHoliday(dateStr: string): boolean {
  if (FIXED_HOLIDAYS.includes(dateStr.slice(5))) return true;
  const easter = easterSunday(Number(dateStr.slice(0, 4)));
  return dateStr === addDays(easter, -2) || dateStr === addDays(easter, 1);
}

export function isBusinessDay(dateStr: string): boolean {
  const dow = new Date(`${dateStr}T12:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !isCzechHoliday(dateStr);
}

/** The Nth business day after a date (the count starts the day after, D21). */
export function addBusinessDays(dateStr: string, n: number): string {
  let d = dateStr;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (isBusinessDay(d)) left--;
  }
  return d;
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 'Thu 31 Dec 2026' */
export function formatDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
  return `${DOW[dow]} ${d} ${MON[m - 1]} ${y}`;
}

/** '31 Dec 2026' — used in customer-facing rule messages (SPEC §5 wording). */
export function formatDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${d} ${MON[m - 1]} ${y}`;
}
