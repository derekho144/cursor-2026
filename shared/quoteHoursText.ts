/** Shoot duration only: simultaneous services do not add elapsed hours. */
export function extractHoursFromText(text: string): number | null {
  if (!text?.trim()) return null;
  const segments = text.split(/\n|;|；|\+|(?<=小時|小时|hours|hour|hrs|hr)\s*[，,]/i);
  const days = new Map<string, number>();
  const durations: number[] = [];
  for (const segment of segments) {
    // Delivery SLAs / editing effort are not time on set.
    if (/交付|交相|交圖|交片|送相|交貨|後期|后期|剪輯|剪辑|修圖|修图|retouch|post[ -]?production|editing|delivery|deliver(?:ed)?\s+(?:in|within)|turnaround|first\s+cut|sla/i.test(segment)) continue;
    const values: number[] = [];
    const re = /(\d+(?:\.\d+)?)\s*(?:小時|小时|hrs?|hours?)(?![a-zA-Z])/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(segment)) !== null) {
      const after = segment.slice(m.index + m[0].length);
      if (/^\s*(?:內|内|within)/i.test(after)) continue;
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0 && n <= 72) values.push(n);
    }
    if (!values.length) {
      if (/半(?:天|日)|half\s*[- ]?day/i.test(segment)) values.push(4);
      else if (/全(?:天|日)|full\s*[- ]?day/i.test(segment)) values.push(8);
    }
    if (!values.length) continue;
    const duration = Math.max(...values);
    const day = segment.match(/(?:day\s*(\d+)|第\s*([一二三四五六七八九十\d]+)\s*(?:天|日)|(\d{4}-\d{2}-\d{2}))/i);
    if (day) {
      const key = day[1] ?? day[2] ?? day[3];
      days.set(key, Math.max(days.get(key) ?? 0, duration));
    } else durations.push(duration);
  }
  if (!durations.length && !days.size) return null;
  // Explicit distinct day labels establish sequential shoots. Unlabelled blocks
  // may restate the total, so never add them to the labelled days.
  const dayTotal = Array.from(days.values()).reduce((sum, n) => sum + n, 0);
  const hours = Math.max(dayTotal, ...durations, 0);
  return hours > 0 && hours <= 72 ? Math.round(hours * 10) / 10 : null;
}
