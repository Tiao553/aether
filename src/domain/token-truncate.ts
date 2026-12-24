export interface TokenTruncation {
  readonly content: string;
  /** Whole lines kept; 1 when a single oversized line was cut. */
  readonly lineCount: number;
  readonly tokens: number;
}

/**
 * Keeps the longest prefix of whole lines within maxTokens. When the first line alone
 * exceeds it, cuts that line by code points (binary search), keeping at least one.
 * Callers handle content that already fits.
 */
export function truncateToTokenBound(
  content: string,
  maxTokens: number,
  countTokens: (text: string) => number,
): TokenTruncation {
  const kept: string[] = [];
  for (const line of content.split('\n')) {
    const candidate = kept.length === 0 ? line : `${kept.join('\n')}\n${line}`;
    if (countTokens(candidate) > maxTokens) break;
    kept.push(line);
  }

  if (kept.length > 0) {
    const truncated = kept.join('\n');
    return { content: truncated, lineCount: kept.length, tokens: countTokens(truncated) };
  }

  const chars = Array.from(content);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (countTokens(chars.slice(0, mid).join('')) <= maxTokens) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const truncated = chars.slice(0, Math.max(1, lo)).join('');
  return { content: truncated, lineCount: 1, tokens: countTokens(truncated) };
}
