import { bundle } from '@cc/content';

/** A line from one of content's live pools (live.json), with its blanks filled. */
export function liveLine(pool: string, vars: Record<string, string | number> = {}, at = Math.random()): string {
  const list = bundle.live[pool] ?? [];
  const line = list[Math.min(list.length - 1, Math.floor(at * list.length))] ?? '';
  return line.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
