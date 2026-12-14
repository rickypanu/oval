/** Same username rules as the server: lowercase letters, numbers, "." and "_", 3 to 30 characters. */
export function usernameHint(u: string): string | null {
  if (!u) return null;
  if (u.length < 3) return 'At least 3 characters.';
  if (u.length > 30) return 'At most 30 characters.';
  if (!/^[a-z0-9._]+$/.test(u)) return 'Only letters, numbers, . and _';
  if (u.startsWith('.') || u.endsWith('.') || u.includes('..')) return 'No dot at the start, end, or twice in a row.';
  if (/^\d+$/.test(u)) return 'Add at least one letter.';
  return null;
}
