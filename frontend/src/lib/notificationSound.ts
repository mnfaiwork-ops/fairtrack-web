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
 * - reward: Melodi Victory Chime harmonis (~1,4 detik) untuk approval / reward notifikasi.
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
      // Reward chime: arpeggio naik hangat + chord penutup berkilau (~1.4s)
      scheduleTone(ctx, 523.25, 0.00, 0.22, 'triangle', 0.14) // C5
      scheduleTone(ctx, 659.25, 0.12, 0.22, 'triangle', 0.14) // E5
      scheduleTone(ctx, 783.99, 0.24, 0.26, 'triangle', 0.16) // G5
      scheduleTone(ctx, 1046.50, 0.38, 0.85, 'triangle', 0.18) // C6
      scheduleTone(ctx, 1318.51, 0.42, 0.85, 'sine', 0.11) // E6 harmony
      scheduleTone(ctx, 523.25, 0.38, 0.90, 'sine', 0.08) // C5 warm pad
      scheduleTone(ctx, 1567.98, 0.52, 0.75, 'sine', 0.07) // G6 sparkle
    }
  } catch { /* ignore autoplay restriction */ }
}

/**
 * Fanfare kemenangan panjang (~2,6 detik) khusus saat layar/kartu Awards (AchievementCelebration) terbuka.
 * Menggunakan melodi arpeggio + bridge naik + chord penutup megah dengan shimmer oktaf.
 */
export function playAwardFanfare(force = false): void {
  if (!force && !isNotificationSoundEnabled()) return
  const ctx = getAudioContext()
  if (!ctx) return

  try {
    // Frasa 1: fanfare pembuka C5 -> E5 -> G5 -> C6
    scheduleTone(ctx, 523.25, 0.00, 0.22, 'triangle', 0.16) // C5
    scheduleTone(ctx, 659.25, 0.14, 0.22, 'triangle', 0.16) // E5
    scheduleTone(ctx, 783.99, 0.28, 0.26, 'triangle', 0.17) // G5
    scheduleTone(ctx, 1046.50, 0.44, 0.36, 'triangle', 0.19) // C6
    scheduleTone(ctx, 523.25, 0.44, 0.36, 'sine', 0.09) // C5 pad

    // Frasa 2: bridge naik G5 -> A5 -> B5
    scheduleTone(ctx, 783.99, 0.78, 0.20, 'triangle', 0.15) // G5
    scheduleTone(ctx, 880.00, 0.94, 0.20, 'triangle', 0.16) // A5
    scheduleTone(ctx, 987.77, 1.10, 0.22, 'triangle', 0.17) // B5

    // Frasa 3: klimaks chord C Mayor megah + shimmer panjang (~1.35s sustain)
    scheduleTone(ctx, 261.63, 1.26, 1.30, 'sine', 0.10) // C4 bass warm
    scheduleTone(ctx, 523.25, 1.26, 1.30, 'sine', 0.11) // C5 root
    scheduleTone(ctx, 659.25, 1.28, 1.25, 'sine', 0.10) // E5 third
    scheduleTone(ctx, 783.99, 1.30, 1.25, 'sine', 0.10) // G5 fifth
    scheduleTone(ctx, 1046.50, 1.26, 1.30, 'triangle', 0.20) // C6 melody peak
    scheduleTone(ctx, 1318.51, 1.36, 1.15, 'sine', 0.11) // E6 upper harmony
    scheduleTone(ctx, 1567.98, 1.46, 1.05, 'sine', 0.08) // G6 sparkle
    scheduleTone(ctx, 2093.00, 1.56, 0.90, 'sine', 0.05) // C7 bell shimmer
  } catch { /* ignore autoplay restriction */ }
}
