export function isMissingDateValue(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

export function validCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function excelSerialToUtcDate(serial, date1904 = false) {
  if (typeof serial !== 'number' || !Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  const date = date1904
    ? new Date(Date.UTC(1904, 0, 1) + (serial - 1) * 86400000)
    : serial === 60
      ? new Date(Date.UTC(1900, 1, 28))
      : new Date((serial - 25569) * 86400000);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function parseDateValue(value, options = {}) {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())) : null;
  }
  if (typeof value === 'number') {
    if (!options.allowSerial) return null;
    return excelSerialToUtcDate(value, options.date1904 === true);
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;

  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](.+))?$/.exec(text);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!validCalendarDate(year, month, day)) return null;
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    if (match[4]) {
      const time = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(match[4]);
      if (time) {
        const hour = Number(time[1]);
        const minute = Number(time[2]);
        const second = Number(time[3] || 0);
        if (hour > 23 || minute > 59 || second > 59) return null;
      } else if (!/^\d/.test(match[4])) {
        return null;
      }
    }
    return date;
  }

  match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(text);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!validCalendarDate(year, month, day)) return null;
    return new Date(Date.UTC(year, month - 1, day));
  }

  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);
    if (first > 12 && second <= 12) return validCalendarDate(year, second, first) ? new Date(Date.UTC(year, second - 1, first)) : null;
    if (second > 12 && first <= 12) return validCalendarDate(year, first, second) ? new Date(Date.UTC(year, first - 1, second)) : null;
    if (options.dayFirst === true) {
      return validCalendarDate(year, second, first) ? new Date(Date.UTC(year, second - 1, first)) : null;
    }
    return null;
  }

  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  match = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (match) {
    const monthName = match[1].toLowerCase();
    const month = months.findIndex((name) => name === monthName || name.startsWith(monthName)) + 1;
    const day = Number(match[2]);
    const year = Number(match[3]);
    if (month && validCalendarDate(year, month, day)) return new Date(Date.UTC(year, month - 1, day));
  }

  match = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/.exec(text);
  if (match) {
    const monthName = match[2].toLowerCase();
    const month = months.findIndex((name) => name === monthName || name.startsWith(monthName)) + 1;
    const day = Number(match[1]);
    const year = Number(match[3]);
    if (month && validCalendarDate(year, month, day)) return new Date(Date.UTC(year, month - 1, day));
  }
  return null;
}

export function formatDateDdMmYyyy(value) {
  const date = parseDateValue(value);
  if (!date) return null;
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${date.getUTCFullYear()}`;
}
