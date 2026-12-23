import { canonicalJson } from '../../domain/prefix-stability.js';
import type { ModelProfile } from '../../domain/token-budget.js';
import type { TokenCounter } from '../../ports/token-counter.js';

export const ITEM_FRAMING_TOKENS = 4;

export function resolveFamilyMultiplier(modelId: string): number {
  const id = modelId.toLowerCase();
  if (id.includes('claude')) return 1.12;
  if (/(gpt-4o|gpt-4\.1|gpt-5|\bo1\b|\bo3\b|\bo4\b|o200k)/.test(id)) return 1.05;
  if (/(gpt-4|gpt-3\.5|cl100k)/.test(id)) return 1.08;
  if (id.includes('gemini')) return 1.1;
  return 1.15;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isInlineSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 13;
}

function isLatinExtended(code: number): boolean {
  return code >= 0xc0 && code <= 0x024f;
}

function isCjk(code: number): boolean {
  return (
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af)
  );
}

export class CalibratedLexicalTokenCounter implements TokenCounter {
  readonly strategyId = 'calibrated-lexical-v2';

  count(text: string, profile: ModelProfile): number {
    const len = text.length;
    if (len === 0) return 0;

    let rawSegments = 0;
    let i = 0;

    while (i < len) {
      const c = text.charCodeAt(i);

      if (c === 10) {
        let run = 0;
        while (i < len && text.charCodeAt(i) === 10) {
          run += 1;
          i += 1;
        }
        rawSegments += Math.min(2, run * 0.3);
        continue;
      }

      if (isInlineSpace(c)) {
        let run = 0;
        while (i < len && isInlineSpace(text.charCodeAt(i))) {
          run += 1;
          i += 1;
        }
        if (run >= 2) {
          rawSegments += run / 4;
        }
        continue;
      }

      if (isAsciiLetter(c) || isLatinExtended(c) || c === 95) {
        let wordLen = 0;
        let nonAsciiLatin = 0;
        let underscores = 0;
        let camelTransitions = 0;
        let prevUpper = c >= 65 && c <= 90;

        while (i < len) {
          const ch = text.charCodeAt(i);
          if (isAsciiLetter(ch)) {
            const isUpper = ch >= 65 && ch <= 90;
            if (isUpper && !prevUpper && wordLen > 0) {
              camelTransitions += 1;
            }
            prevUpper = isUpper;
            wordLen += 1;
            i += 1;
          } else if (isLatinExtended(ch)) {
            nonAsciiLatin += 1;
            wordLen += 1;
            i += 1;
            prevUpper = false;
          } else if (ch === 95) {
            underscores += 1;
            wordLen += 1;
            i += 1;
            prevUpper = false;
          } else {
            break;
          }
        }

        if (wordLen <= 7 && nonAsciiLatin === 0 && underscores === 0 && camelTransitions === 0) {
          rawSegments += 1;
        } else {
          rawSegments +=
            Math.max(1, wordLen / 5.5) +
            nonAsciiLatin * 0.25 +
            underscores * 0.35 +
            camelTransitions * 0.2;
        }
        continue;
      }

      if (isAsciiDigit(c)) {
        let digits = 0;
        while (i < len && isAsciiDigit(text.charCodeAt(i))) {
          digits += 1;
          i += 1;
        }
        rawSegments += Math.ceil(digits / 3) * 1.05;
        continue;
      }

      if (c >= 0xd800 && c <= 0xdbff && i + 1 < len) {
        const low = text.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          rawSegments += 2.75;
          i += 2;
          continue;
        }
      }

      if (isCjk(c)) {
        rawSegments += 1.05;
        i += 1;
        continue;
      }

      if (c > 0x7f) {
        rawSegments += 0.95;
        i += 1;
        continue;
      }

      let punctLen = 0;
      while (i < len) {
        const ch = text.charCodeAt(i);
        if (
          ch === 10 ||
          isInlineSpace(ch) ||
          isAsciiLetter(ch) ||
          isLatinExtended(ch) ||
          isAsciiDigit(ch) ||
          ch === 95 ||
          ch > 0x7f
        ) {
          break;
        }
        punctLen += 1;
        i += 1;
      }
      rawSegments += Math.max(0.85, punctLen * 0.55);
    }

    const multiplier = resolveFamilyMultiplier(profile.id);
    return Math.max(1, Math.ceil(rawSegments * multiplier));
  }

  countStructured(value: unknown, profile: ModelProfile): number {
    return ITEM_FRAMING_TOKENS + this.count(canonicalJson(value), profile);
  }
}
