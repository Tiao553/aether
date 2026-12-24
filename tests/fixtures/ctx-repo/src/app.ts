// Fixture TypeScript determinística (120+ linhas) para AT-301, AT-303, AT-304, AT-307.

export interface OrderConfig {
  readonly currency: string;
  readonly taxRate: number;
  readonly maxItems: number;
}

export type OrderId = string;

export enum OrderStatus {
  Pending = 'PENDING',
  Confirmed = 'CONFIRMED',
  Cancelled = 'CANCELLED',
}

export interface OrderLineItem {
  readonly sku: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

export function compute(value: number, factor: number = 2): number {
  const normalized = Number.isFinite(value) ? value : 0;
  const clampedFactor = Math.max(1, factor);
  return Math.round(normalized * clampedFactor * 100) / 100;
}

export function calculateTotal(items: readonly OrderLineItem[], taxRate: number): number {
  let subtotal = 0;
  for (const item of items) {
    if (item.quantity <= 0 || item.unitPrice < 0) {
      continue;
    }
    subtotal += item.unitPrice * item.quantity;
  }
  const tax = subtotal * Math.max(0, taxRate);
  return Math.round((subtotal + tax) * 100) / 100;
}

export function targetFn(seed: number, iterations: number): readonly number[] {
  const results: number[] = [];
  let acc = seed;
  for (let i = 0; i < iterations; i += 1) {
    acc = compute(acc + i, 1.5);
    results.push(acc);
  }
  return results;
}

export const formatSummary = (orderId: OrderId, total: number, currency: string): string => {
  return `${orderId}: ${total.toFixed(2)} ${currency}`;
};

export class OrderService {
  private readonly config: OrderConfig;
  private readonly history: Map<OrderId, OrderStatus>;

  constructor(config: OrderConfig) {
    this.config = config;
    this.history = new Map<OrderId, OrderStatus>();
  }

  process(orderId: OrderId, items: readonly OrderLineItem[]): string {
    if (items.length > this.config.maxItems) {
      this.history.set(orderId, OrderStatus.Cancelled);
      return formatSummary(orderId, 0, this.config.currency);
    }
    const total = calculateTotal(items, this.config.taxRate);
    this.history.set(orderId, OrderStatus.Confirmed);
    return formatSummary(orderId, total, this.config.currency);
  }

  getStatus(orderId: OrderId): OrderStatus {
    return this.history.get(orderId) ?? OrderStatus.Pending;
  }

  listConfirmed(): readonly OrderId[] {
    const out: OrderId[] = [];
    for (const [id, status] of this.history.entries()) {
      if (status === OrderStatus.Confirmed) {
        out.push(id);
      }
    }
    return out;
  }
}

export function buildDefaultCatalog(): readonly OrderLineItem[] {
  return [
    { sku: 'AETHER-001', unitPrice: 12.5, quantity: 2 },
    { sku: 'AETHER-002', unitPrice: 25.0, quantity: 1 },
    { sku: 'AETHER-003', unitPrice: 8.75, quantity: 4 },
    { sku: 'AETHER-004', unitPrice: 40.0, quantity: 1 },
    { sku: 'AETHER-005', unitPrice: 15.25, quantity: 3 },
  ];
}

export function summarizeCatalog(config: OrderConfig): string {
  const service = new OrderService(config);
  const catalog = buildDefaultCatalog();
  const header = service.process('ORD-0001', catalog);
  const status = service.getStatus('ORD-0001');
  const confirmed = service.listConfirmed();
  const trajectory = targetFn(10, 4);
  return [
    `header=${header}`,
    `status=${status}`,
    `confirmed=${confirmed.length}`,
    `trajectory=${trajectory.join(',')}`,
  ].join('\n');
}

export function auditOrderLines(items: readonly OrderLineItem[]): {
  readonly count: number;
  readonly totalQuantity: number;
  readonly maxUnitPrice: number;
} {
  let totalQuantity = 0;
  let maxUnitPrice = 0;
  for (const item of items) {
    totalQuantity += item.quantity;
    if (item.unitPrice > maxUnitPrice) {
      maxUnitPrice = item.unitPrice;
    }
  }
  return {
    count: items.length,
    totalQuantity,
    maxUnitPrice,
  };
}
