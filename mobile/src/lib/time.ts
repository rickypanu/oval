/** "just now", "5 min", "3 h", "2 d", or a date. */
export function fmtAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** "Tomorrow, 6:00 AM" style. */
export function fmtWhen(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const t0 = new Date(today); t0.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - t0.getTime()) / 86400000);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const label = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday'
    : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  return `${label}, ${time}`;
}
