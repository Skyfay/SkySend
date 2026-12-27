import i18n from "@/i18n";

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** 1536 as "1.5 KB", with the decimal sign of the language. The units count in 1024. */
export function formatBytes(bytes: number, locale: string = i18n.language): string {
  if (bytes <= 0) return "0 B";
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** unit;
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toLocaleString(locale, { maximumFractionDigits: digits })} ${UNITS[unit]}`;
}

/** The largest unit that divides a span without a rest, or the largest one that fits. */
export function spanOf(seconds: number): {
  unit: "seconds" | "minutes" | "hours" | "days";
  count: number;
} {
  const units = [
    ["days", 86_400],
    ["hours", 3600],
    ["minutes", 60],
  ] as const;
  for (const [unit, size] of units) {
    if (seconds >= size && seconds % size === 0) return { unit, count: seconds / size };
  }
  for (const [unit, size] of units) {
    if (seconds >= size) return { unit, count: Math.floor(seconds / size) };
  }
  return { unit: "seconds", count: Math.max(0, Math.round(seconds)) };
}

/** A span on its own: "1 hour". */
export function formatSpan(seconds: number): string {
  const { unit, count } = spanOf(seconds);
  return i18n.t(`time.${unit}`, { count });
}

/** A span behind "in" or "after", where German has another form for days: "in 7 Tagen". */
export function formatSpanAfter(seconds: number): string {
  const { unit, count } = spanOf(seconds);
  return i18n.t(unit === "days" ? "time.daysAfter" : `time.${unit}`, { count });
}

/** What is left until a time, in its largest unit and for use behind "in". Null when it has passed. */
export function timeLeft(until: string | number, now = Date.now()): string | null {
  let seconds = Math.floor((new Date(until).getTime() - now) / 1000);
  if (!(seconds > 0)) return null;
  // Rounded one unit below, so a link of seven days does not say six a minute later.
  if (seconds >= 60) {
    const step = seconds >= 86_400 ? 3600 : 60;
    seconds = Math.round(seconds / step) * step;
  }
  const size = seconds >= 86_400 ? 86_400 : seconds >= 3600 ? 3600 : seconds >= 60 ? 60 : 1;
  return formatSpanAfter(Math.floor(seconds / size) * size);
}

/** The host of a server address, for showing it. */
export function hostOf(server: string): string {
  return server.replace(/^https?:\/\//, "");
}
