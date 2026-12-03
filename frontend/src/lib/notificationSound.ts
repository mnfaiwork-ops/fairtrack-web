export type NotificationSoundKind = 'urgent' | 'reminder' | 'reward'

const STORAGE_KEY = 'ftweb_notif_sound_enabled'

export function isNotificationSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw === null ? true : raw === '1'
  } catch {
    return true
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0')
  } catch { /* ignore storage errors */ }
}

let sharedCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!sharedCtx) sharedCtx = new Ctor()
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {})
  }
  return sharedCtx
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  type: OscillatorType,
  peakGain: number,
) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  const now = ctx.currentTime + startOffset

  osc.type = type
  osc.frequency.setValueAtTime(freq, now)

  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)

  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + duration + 0.02)
}

/**
 * Memutar nada notifikasi sintetik ringan via Web Audio API (tanpa aset file audio).
 * - urgent: Double Alert Ping tegas (880Hz -> 1175Hz) untuk paket bermasalah / KPI turun.
 * - reminder: Soft Bell Chime lembut (523Hz -> 659Hz) untuk reminder CP jam 14.00 WIB.
 * - reward: Victory Sparkle naik (C5 -> E5 -> G5 -> C6) untuk achievement/target tercapai.
 */
export function playNotificationSound(kind: NotificationSoundKind, force = false): void {
  if (!force && !isNotificationSoundEnabled()) return
  const ctx = getAudioContext()
  if (!ctx) return

  try {
    if (kind === 'urgent') {
      scheduleTone(ctx, 880, 0, 0.14, 'triangle', 0.18)
      scheduleTone(ctx, 1174.66, 0.16, 0.22, 'triangle', 0.2)
    } else if (kind === 'reminder') {
      scheduleTone(ctx, 523.25, 0, 0.22, 'sine', 0.14)
      scheduleTone(ctx, 659.25, 0.18, 0.3, 'sine', 0.14)
    } else {
      scheduleTone(ctx, 523.25, 0, 0.12, 'sine', 0.14)
      scheduleTone(ctx, 659.25, 0.1, 0.12, 'sine', 0.14)
      scheduleTone(ctx, 783.99, 0.2, 0.14, 'sine', 0.16)
      scheduleTone(ctx, 1046.5, 0.3, 0.28, 'sine', 0.18)
    }
  } catch { /* ignore autoplay restriction */ }
}
