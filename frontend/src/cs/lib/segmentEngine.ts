import { READONLY_STAGE } from './checkpoints'

export type FieldType =
  | 'brand_bought' | 'brand_not_bought' | 'product_bought' | 'product_bought_period'
  | 'sku_bought' | 'sku_not_bought'
  | 'period_last_order' | 'min_orders' | 'min_spend'
  | 'rfm_segment' | 'rfm_r' | 'rfm_f' | 'rfm_m'
  | 'kota' | 'provinsi'
  | 'has_onboarding' | 'has_return_alert' | 'blasted_everpro'
  | 'last_followup_days' | 'last_closing_days'
  | 'blasted_not_closing' | 'contacted_not_closing' | 'blasted_no_order_window'
  | 'closing_status'

export const ALL_FIELD_TYPES: FieldType[] = [
  'brand_bought', 'brand_not_bought', 'product_bought', 'product_bought_period',
  'sku_bought', 'sku_not_bought',
  'period_last_order', 'min_orders', 'min_spend',
  'rfm_segment', 'rfm_r', 'rfm_f', 'rfm_m',
  'kota', 'provinsi',
  'has_onboarding', 'has_return_alert', 'blasted_everpro',
  'last_followup_days', 'last_closing_days',
  'blasted_not_closing', 'contacted_not_closing', 'blasted_no_order_window',
  'closing_status',
]

export type OperatorType =
  | 'dalam_x_hari' | 'lebih_dari_x_hari' | 'antara'
  | 'gte' | 'lte' | 'between' | 'in' | 'eq'
  | 'lebih_dari' | 'kurang_dari' | 'belum_pernah'
  | 'contains' | 'starts_with'

export interface SegmentCondition {
  id: string
  field: FieldType
  operator: OperatorType
  value: any
}

interface CompiledFragment {
  sql: string
  params: unknown[]
}

const DAYS_AGO = (placeholder: string) => `date('now', '-' || ${placeholder} || ' days')`

// Only used by blasted_no_order_window below. blasted_not_closing/contacted_not_closing
// deliberately keep comparing created_at_wib as a raw string — pre-existing behavior,
// out of scope for this change (see plan's Global Constraints).
const WIB_NORM = `datetime(substr(created_at_wib,7,4)||'-'||substr(created_at_wib,4,2)||'-'||substr(created_at_wib,1,2)||' '||substr(created_at_wib,12))`

// A product row holds one product or, from FairTrack Lead 1.7.22 on, a list; the customer needs
// to have bought any one of them. An empty row matches any completed order.
export function productList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value]
  return list.map(v => String(v ?? '').trim()).filter(Boolean)
}

function productMatch(value: unknown): CompiledFragment {
  const list = productList(value)
  if (list.length === 0) return { sql: '1=1', params: [] }
  return { sql: `(${list.map(() => 'product_summary LIKE ?').join(' OR ')})`, params: list.map(p => `%${p}%`) }
}

// The date columns hold 'YYYY-MM-DD HH:MM:SS', so `BETWEEN from AND to` dropped every order on the
// last day. An empty bound is left out instead of comparing against ''.
function periodBounds(col: string, from: string | null | undefined, to: string | null | undefined): CompiledFragment {
  const parts: string[] = []
  const params: unknown[] = []
  if (from) { parts.push(`${col} >= ?`); params.push(from) }
  if (to) { parts.push(`${col} < date(?, '+1 day')`); params.push(to) }
  return { sql: parts.length > 0 ? parts.join(' AND ') : '1=1', params }
}

function compileOne(cond: SegmentCondition): CompiledFragment {
  const { field, operator, value } = cond

  switch (field) {
    case 'brand_bought':
      return { sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND brand=? AND status_fulfillment='complete')`, params: [value] }
    case 'brand_not_bought':
      return { sql: `NOT EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND brand=? AND status_fulfillment='complete')`, params: [value] }
    case 'product_bought':
    case 'sku_bought': {
      const p = productMatch(value)
      return { sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete' AND ${p.sql})`, params: p.params }
    }
    case 'product_bought_period': {
      const p = productMatch(value?.product)
      const win = periodBounds('complete_date', value?.from, value?.to)
      return {
        sql: `EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete' AND ${p.sql} AND ${win.sql})`,
        params: [...p.params, ...win.params],
      }
    }
    case 'sku_not_bought': {
      const p = productMatch(value)
      return { sql: `NOT EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete' AND ${p.sql})`, params: p.params }
    }

    case 'period_last_order': {
      if (operator === 'dalam_x_hari') return { sql: `c.last_order_at >= ${DAYS_AGO('?')}`, params: [value.days] }
      if (operator === 'lebih_dari_x_hari') return { sql: `c.last_order_at < ${DAYS_AGO('?')}`, params: [value.days] }
      return periodBounds('c.last_order_at', value?.from, value?.to)
    }

    case 'min_orders':
      return { sql: `c.total_orders >= ?`, params: [value] }
    case 'min_spend':
      return { sql: `c.total_spend >= ?`, params: [value] }

    case 'rfm_segment': {
      const segments: string[] = Array.isArray(value) ? value : [value]
      return { sql: `c.rfm_segment IN (${segments.map(() => '?').join(',')})`, params: segments }
    }
    case 'rfm_r': case 'rfm_f': case 'rfm_m': {
      const col = field === 'rfm_r' ? 'c.rfm_r' : field === 'rfm_f' ? 'c.rfm_f' : 'c.rfm_m'
      if (operator === 'gte') return { sql: `${col} >= ?`, params: [value] }
      if (operator === 'lte') return { sql: `${col} <= ?`, params: [value] }
      return { sql: `${col} BETWEEN ? AND ?`, params: [value.from, value.to] }
    }

    case 'kota':
      return { sql: `c.customer_district LIKE ?`, params: [`%${value}%`] }
    case 'provinsi':
      return { sql: `c.customer_district LIKE ?`, params: [`${value}%`] }

    case 'has_onboarding':
      return { sql: `EXISTS (SELECT 1 FROM onboarding WHERE customer_id=c.id AND status='belum' AND stage != ${READONLY_STAGE})`, params: [] }
    case 'has_return_alert':
      return { sql: `EXISTS (SELECT 1 FROM return_alerts WHERE customer_id=c.id AND is_handled=0)`, params: [] }
    case 'blasted_everpro':
      return { sql: `EXISTS (SELECT 1 FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read'))`, params: [] }

    case 'last_followup_days': {
      if (operator === 'belum_pernah') return { sql: `c.last_followup_at IS NULL`, params: [] }
      if (operator === 'kurang_dari') return { sql: `c.last_followup_at >= ${DAYS_AGO('?')}`, params: [value] }
      return { sql: `(c.last_followup_at IS NULL OR c.last_followup_at < ${DAYS_AGO('?')})`, params: [value] }
    }
    case 'last_closing_days': {
      if (operator === 'belum_pernah') return { sql: `c.last_closing_at IS NULL`, params: [] }
      if (operator === 'kurang_dari') return { sql: `c.last_closing_at >= ${DAYS_AGO('?')}`, params: [value] }
      return { sql: `(c.last_closing_at IS NULL OR c.last_closing_at < ${DAYS_AGO('?')})`, params: [value] }
    }

    case 'blasted_not_closing':
      return {
        sql: `(
          EXISTS (SELECT 1 FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read') AND created_at_wib >= ${DAYS_AGO('?')})
          AND (c.last_closing_at IS NULL OR c.last_closing_at < (
            SELECT MAX(created_at_wib) FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read')
          ))
        )`,
        params: [value],
      }
    case 'contacted_not_closing':
      return {
        sql: `(
          EXISTS (
            SELECT 1 FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read') AND created_at_wib >= ${DAYS_AGO('?')}
            UNION
            SELECT 1 FROM onboarding WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa' AND completed_at >= ${DAYS_AGO('?')}
            UNION
            SELECT 1 FROM follow_ups WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa' AND completed_at >= ${DAYS_AGO('?')}
          )
          AND (c.last_closing_at IS NULL OR c.last_closing_at < (
            SELECT MAX(d) FROM (
              SELECT MAX(created_at_wib) as d FROM everpro_blasts WHERE customer_id=c.id AND blast_status IN ('success','delivered','read')
              UNION ALL SELECT MAX(completed_at) FROM onboarding WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa'
              UNION ALL SELECT MAX(completed_at) FROM follow_ups WHERE customer_id=c.id AND status='sudah' AND channel='organic_wa'
            )
          ))
        )`,
        params: [value, value, value],
      }

    case 'blasted_no_order_window': {
      const { days, window_days } = value
      const blastDate = `(
        SELECT MAX(${WIB_NORM}) FROM everpro_blasts
        WHERE customer_id=c.id AND blast_status IN ('success','delivered','read') AND ${WIB_NORM} <= ${DAYS_AGO('?')}
      )`
      return {
        sql: `(
          ${blastDate} IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM orders o
            WHERE o.customer_id=c.id AND o.status_fulfillment='complete'
            AND o.order_at BETWEEN ${blastDate} AND date(${blastDate}, '+' || ? || ' days')
          )
        )`,
        params: [days, days, days, window_days],
      }
    }

    case 'closing_status': {
      const lastFollowupTs = `(
        SELECT MAX(d) FROM (
          SELECT completed_at as d FROM onboarding WHERE customer_id=c.id AND status='sudah'
          UNION ALL SELECT completed_at FROM follow_ups WHERE customer_id=c.id AND status='sudah'
          UNION ALL SELECT created_at FROM daily_tracker WHERE customer_id=c.id
        )
      )`
      const sudahClosing = `EXISTS (
        SELECT 1 FROM orders WHERE customer_id=c.id AND status_fulfillment='complete'
        AND complete_date > ${lastFollowupTs}
      )`
      return { sql: value === 'sudah' ? sudahClosing : `NOT ${sudahClosing}`, params: [] }
    }

    default:
      return { sql: '1=1', params: [] }
  }
}

export function compileConditionsToSQL(conditions: SegmentCondition[], logic: 'AND' | 'OR'): { whereClause: string, params: unknown[] } {
  if (conditions.length === 0) return { whereClause: '1=1', params: [] }

  const fragments = conditions.map(compileOne)
  const joiner = logic === 'AND' ? ' AND ' : ' OR '
  const combinedSqlWithPlaceholders = fragments.map(f => `(${f.sql})`).join(joiner)
  const allParams = fragments.flatMap(f => f.params)

  let i = 0
  const whereClause = combinedSqlWithPlaceholders.replace(/\?/g, () => `$${++i}`)

  return { whereClause, params: allParams }
}
