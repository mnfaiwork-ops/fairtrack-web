// Contact checkpoints CP1–CP6 (Fai, 2026-10-07). CP1–CP5 are schedule stages: CP1 Day 0, CP2
// Day 15, CP3 Day 30 (broadcast), CP4 and CP5 5 and 9 days after the CP3 broadcast (Fai, 2026-11-02,
// see broadcastCheckpoints.ts). CP6 is Winback. Pure module: the SQL tests import it directly.

/**
 * CP3 (Day 30) is sent by EverPro broadcasts and Kirimdev, never by the CS (Fai, 2026-10-31). Its
 * rows are still made and shown in their own tab so the CS knows who just got it, but nothing can
 * be done to them, and a waiting one is nobody's task: it stays out of "Semua", the Dashboard,
 * the sidebar badge and Laporan.
 */
export const READONLY_STAGE = 30

export function isReadOnlyStage(stage: number): boolean {
  return stage === READONLY_STAGE
}

export const STAGE_CP: Record<number, { cp: string, day: string }> = {
  0: { cp: 'CP1', day: 'Day 0' },
  15: { cp: 'CP2', day: 'Day 15' },
  30: { cp: 'CP3', day: 'Day 30' },
  35: { cp: 'CP4', day: 'H+5 broadcast' },
  39: { cp: 'CP5', day: 'H+9 broadcast' },
}

export function stageLabel(stage: number): string {
  const s = STAGE_CP[stage]
  return s ? `${s.cp} · ${s.day}` : String(stage)
}

/** A customer whose latest valid order is this many days old or older is due for winback. */
export const WINBACK_DAYS = 90
