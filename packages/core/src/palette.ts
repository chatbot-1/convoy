/**
 * Rider colours, tuned to read as distinct trails on the dark map and to stay
 * clear of the interface's milestone yellow, which is reserved for the playhead.
 */
export const RIDER_COLORS = [
  { hex: '#FF6B4A', name: 'Tail-light' },
  { hex: '#3EC5FF', name: 'Glacier' },
  { hex: '#B6E35A', name: 'Lime' },
  { hex: '#FF5FA8', name: 'Bougainvillea' },
  { hex: '#A99BFF', name: 'Dusk' },
  { hex: '#2FE0B5', name: 'Mint' },
  { hex: '#FF9F2E', name: 'Marigold' },
  { hex: '#6F8BFF', name: 'Cobalt' },
  { hex: '#E8E1CF', name: 'Chalk' },
  { hex: '#D4A373', name: 'Khaki' },
] as const;

export function nextColor(used: string[]): string {
  const taken = new Set(used.map((c) => c.toUpperCase()));
  return (RIDER_COLORS.find((c) => !taken.has(c.hex)) ?? RIDER_COLORS[used.length % RIDER_COLORS.length]).hex;
}
