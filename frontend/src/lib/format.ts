/** Humanize a byte count, e.g. 1536 -> "1.5 KB". */
export function humanizeBytes(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes)) return "—";
  if (bytes < 1) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exp = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / Math.pow(1024, exp);
  const decimals = exp === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[exp]}`;
}

/** Format a duration in seconds, e.g. 3725 -> "1h 2m 5s". */
export function formatDuration(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const total = Math.round(Math.max(0, seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(" ");
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

const TIME_UNITS: [number, number, Intl.RelativeTimeFormatUnit][] = [
  [60, 1, "second"],
  [60 * 60, 60, "minute"],
  [60 * 60 * 24, 60 * 60, "hour"],
  [60 * 60 * 24 * 7, 60 * 60 * 24, "day"],
  [60 * 60 * 24 * 30, 60 * 60 * 24 * 7, "week"],
  [60 * 60 * 24 * 365, 60 * 60 * 24 * 30, "month"],
  [Infinity, 60 * 60 * 24 * 365, "year"],
];

/** Relative time from an ISO timestamp, e.g. "5 minutes ago". */
export function relativeTime(iso?: string | null, now = Date.now()): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const sec = Math.trunc((now - then) / 1000);
  const absSec = Math.abs(sec);

  for (const [limit, divisor, unit] of TIME_UNITS) {
    if (absSec < limit) {
      return rtf.format(-Math.trunc(sec / divisor), unit);
    }
  }
  return rtf.format(0, "second");
}

/** Player-style timestamp, e.g. 83.4 -> "1:23", 3725 -> "1:02:05". */
export function formatTimestamp(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
