export function normalizeSlug(raw) {
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function calculateTotal(values) {
  let sum = 0;
  for (const v of values) {
    sum += Number(v) || 0;
  }
  return sum;
}

export class Formatter {
  constructor(prefix) {
    this.prefix = prefix;
  }

  format(label, amount) {
    return `${this.prefix}:${normalizeSlug(label)}=${amount}`;
  }
}
