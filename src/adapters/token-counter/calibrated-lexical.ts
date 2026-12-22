import { canonicalJson } from '../../domain/prefix-stability.js';
import type { ModelProfile } from '../../domain/token-budget.js';
import type { TokenCounter } from '../../ports/token-counter.js';

export const ITEM_FRAMING_TOKENS = 4;

const TOKEN_SEGMENT_RE =
  /[A-Za-z_]+|[0-9]{1,3}|[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]|[^\sA-Za-z0-9_]+|\n+/g;

export function resolveFamilyMultiplier(modelId: string): number {
  const id = modelId.toLowerCase();
  if (id.includes('claude')) return 1.12;
  if (/(gpt-4o|gpt-4\.1|gpt-5|\bo1\b|\bo3\b|\bo4\b|o200k)/.test(id)) return 1.05;
  if (/(gpt-4|gpt-3\.5|cl100k)/.test(id)) return 1.08;
  if (id.includes('gemini')) return 1.1;
  return 1.15;
}

export class CalibratedLexicalTokenCounter implements TokenCounter {
  readonly strategyId = 'calibrated-lexical-v1';

  count(text: string, profile: ModelProfile): number {
    if (text.length === 0) return 0;

    let rawSegments = 0;
    const matches = text.match(TOKEN_SEGMENT_RE);
    if (matches) {
      for (const seg of matches) {
        if (/^[A-Za-z_]+$/.test(seg)) {
          rawSegments += seg.length <= 4 ? 1 : Math.ceil(seg.length / 4);
        } else if (/^[0-9]+$/.test(seg)) {
          rawSegments += 1;
        } else if (/^\n+$/.test(seg)) {
          rawSegments += Math.min(seg.length, 4);
        } else if (seg.length === 1 && seg.charCodeAt(0) > 0x7f) {
          rawSegments += 1;
        } else {
          rawSegments += Math.max(1, Math.ceil(seg.length / 2));
        }
      }
    }

    const multiplier = resolveFamilyMultiplier(profile.id);
    return Math.max(1, Math.ceil(rawSegments * multiplier));
  }

  countStructured(value: unknown, profile: ModelProfile): number {
    return ITEM_FRAMING_TOKENS + this.count(canonicalJson(value), profile);
  }
}
