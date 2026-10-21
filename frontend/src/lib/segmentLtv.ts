// Value per RFM segment: how many customers sit in each segment, how often they buy, what they
// spend per order, and what one customer is worth (LTV). No DB access here, so the SQL and the
// math run under node:sqlite in segmentLtv.test.mjs.

// The orders RFM counts (rfm.ts). The LTV table uses the same set, so a segment's order count and
// the F score that put customers in it always agree. customers.total_orders/total_spend do not do
// this: they include cancelled and returned orders. Orders without a date are left out because
// RFM skips them too.
export const RFM_VALID_ORDER_SQL = `customer_id IS NOT NULL
       AND order_at IS NOT NULL
       AND status_order NOT IN ('cancelled','returned')
       AND status_fulfillment NOT IN ('cancelled','request_cancel','request_return')`

// One row per segment. `extraWhere` is the brand and dead-customer filter on `c`, the same one
// getSegmentCounts uses, so the customer counts here match the segment cards above the table.
export function segmentLtvSql(extraWhere: string): string {
  return `WITH v AS (
      SELECT customer_id, COUNT(*) AS n, COALESCE(SUM(total), 0) AS spend,
        julianday(MAX(order_at)) - julianday(MIN(order_at)) AS span_days
      FROM orders WHERE ${RFM_VALID_ORDER_SQL}
      GROUP BY customer_id
    )
    SELECT COALESCE(c.rfm_segment, 'unsegmented') AS segment,
      COUNT(*) AS customers,
      COALESCE(SUM(v.n), 0) AS orders,
      COALESCE(SUM(v.spend), 0) AS revenue,
      COALESCE(SUM(CASE WHEN v.n >= 2 THEN v.span_days END), 0) AS repeat_span_days,
      COALESCE(SUM(CASE WHEN v.n >= 2 THEN v.n - 1 END), 0) AS repeat_gaps,
      SUM(CASE WHEN COALESCE(v.n, 0) = 0 THEN 1 ELSE 0 END) AS f0,
      SUM(CASE WHEN v.n = 1 THEN 1 ELSE 0 END) AS f1,
      SUM(CASE WHEN v.n = 2 THEN 1 ELSE 0 END) AS f2,
      SUM(CASE WHEN v.n = 3 THEN 1 ELSE 0 END) AS f3,
      SUM(CASE WHEN v.n BETWEEN 4 AND 5 THEN 1 ELSE 0 END) AS f4_5,
      SUM(CASE WHEN v.n >= 6 THEN 1 ELSE 0 END) AS f6_plus
    FROM customers c LEFT JOIN v ON v.customer_id = c.id
    ${extraWhere ? `WHERE ${extraWhere}` : ''}
    GROUP BY COALESCE(c.rfm_segment, 'unsegmented')`
}

export interface SegmentLtvRaw {
  segment: string
  customers: number
  orders: number
  revenue: number
  repeat_span_days: number  // summed days from first to last order, customers with 2+ orders only
  repeat_gaps: number       // summed (orders - 1) over the same customers: the gaps between orders
  f0: number
  f1: number
  f2: number
  f3: number
  f4_5: number
  f6_plus: number
}

export interface SegmentLtvRow extends SegmentLtvRaw {
  customerShare: number   // 0..1 of all customers in the table
  revenueShare: number    // 0..1 of all revenue in the table
  frequency: number       // orders per customer
  aov: number             // revenue per order
  ltv: number             // revenue per customer = aov × frequency
  repeatRate: number      // 0..1 of customers with 2+ orders
  lifespanDays: number | null  // average days from first to last order, customers with 2+ orders
  gapDays: number | null       // average days between two orders, same customers
}

// LTV = AOV × frequency, which is revenue ÷ customers. Lifespan (first to last order) is shown next to
// it for repeat customers only: a one-time buyer has no span, and counting them as 0 days would
// mostly measure how many one-time buyers a segment holds, which the 1x column already shows.
// Ratios are taken from the summed totals, never averaged across segments, so the Total row is
// the true figure for the whole brand.
function derive(r: SegmentLtvRaw, allCustomers: number, allRevenue: number): SegmentLtvRow {
  const repeaters = r.f2 + r.f3 + r.f4_5 + r.f6_plus
  return {
    ...r,
    customerShare: allCustomers > 0 ? r.customers / allCustomers : 0,
    revenueShare: allRevenue > 0 ? r.revenue / allRevenue : 0,
    frequency: r.customers > 0 ? r.orders / r.customers : 0,
    aov: r.orders > 0 ? r.revenue / r.orders : 0,
    ltv: r.customers > 0 ? r.revenue / r.customers : 0,
    repeatRate: r.customers > 0 ? repeaters / r.customers : 0,
    lifespanDays: repeaters > 0 ? r.repeat_span_days / repeaters : null,
    gapDays: r.repeat_gaps > 0 ? r.repeat_span_days / r.repeat_gaps : null,
  }
}

export function summarizeSegmentLtv(raw: SegmentLtvRaw[], order: string[]): { rows: SegmentLtvRow[], total: SegmentLtvRow } {
  const sum = raw.reduce<SegmentLtvRaw>((t, r) => ({
    segment: 'total',
    customers: t.customers + r.customers,
    orders: t.orders + r.orders,
    revenue: t.revenue + r.revenue,
    repeat_span_days: t.repeat_span_days + r.repeat_span_days,
    repeat_gaps: t.repeat_gaps + r.repeat_gaps,
    f0: t.f0 + r.f0, f1: t.f1 + r.f1, f2: t.f2 + r.f2, f3: t.f3 + r.f3,
    f4_5: t.f4_5 + r.f4_5, f6_plus: t.f6_plus + r.f6_plus,
  }), { segment: 'total', customers: 0, orders: 0, revenue: 0, repeat_span_days: 0, repeat_gaps: 0, f0: 0, f1: 0, f2: 0, f3: 0, f4_5: 0, f6_plus: 0 })
  const rank = (s: string) => { const i = order.indexOf(s); return i < 0 ? order.length : i }
  const rows = [...raw]
    .sort((a, b) => rank(a.segment) - rank(b.segment))
    .map(r => derive(r, sum.customers, sum.revenue))
  return { rows, total: derive(sum, sum.customers, sum.revenue) }
}
