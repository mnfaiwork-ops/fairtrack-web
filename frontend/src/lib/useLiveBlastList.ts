import { useEffect, useRef, useState } from 'react'
import { buildBlastList, type BlastListHit, type BlastSort } from './blastListEngine'
import type { SegmentCondition } from './segmentEngine'

const DEBOUNCE_MS = 400

/**
 * Re-runs the Blast List query 400 ms after the form stops changing. `seq` drops any result that
 * lands after a newer request started, so a slow early query can never overwrite a later one.
 * `rows` keeps the previous result while a new one loads, so the panel dims instead of blanking.
 * Measured on a copy of the live DB (2026-10-06, 173k Amura customers): no filter 645 ms, a
 * three-condition filter about 500 ms.
 */
export function useLiveBlastList(conditions: SegmentCondition[], brand: 'amura' | 'reglow' | null, sortBy: BlastSort) {
  const [rows, setRows] = useState<BlastListHit[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const seq = useRef(0)
  const key = JSON.stringify(conditions)

  useEffect(() => {
    if (!brand) { setRows(null); setLoading(false); return }
    const id = ++seq.current
    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        const next = await buildBlastList(conditions, brand, sortBy)
        if (id === seq.current) { setRows(next); setError(null) }
      } catch (e) {
        if (id === seq.current) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (id === seq.current) setLoading(false)
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
    // `key` stands in for `conditions`, whose identity changes every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, brand, sortBy, attempt])

  return { rows, loading, error, retry: () => setAttempt(n => n + 1) }
}
