const PALETTE = ['#E4572E', '#17BEBB', '#FFC914', '#76B041', '#7E5BEF', '#F25F9C', '#2E86DE', '#FF8C42'];

/** Stable colour per user id, so a runner looks the same on every phone. */
export function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
