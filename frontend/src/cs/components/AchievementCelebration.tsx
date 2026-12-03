import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import AchievementMedal from './AchievementMedal'
import { checkAchievements, dismissCelebration, getAchievementState, subscribeAchievements } from '../lib/achievements'
import type { BadgeMeta } from '../lib/achievementMessages'
import { playAwardFanfare } from '../../lib/notificationSound'

const POLL_MS = 4000
const CONFETTI_MS = 7000

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

// Canvas confetti, written here rather than pulled from npm because the app installs offline.
// Several waves over ~6 seconds: corner cannons, a centre explosion behind the card, a rain from the
// top and a final double salvo. Bigger badges fire more: about 1,700 pieces for the smallest up to 3,500 for Legenda, against 180 in
// the first version (Fai: "super heboh").
type Shape = 'rect' | 'circle' | 'streamer' | 'star'
interface Piece {
  x: number, y: number, vx: number, vy: number, size: number, rot: number, vr: number,
  wobble: number, ws: number, color: string, shape: Shape, born: number, life: number, drag: number, gravity: number
}

function drawStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45
    const a = (i * Math.PI) / 5 - Math.PI / 2
    ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad)
  }
  ctx.closePath()
  ctx.fill()
}

function runConfetti(canvas: HTMLCanvasElement, meta: BadgeMeta): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = w * dpr; canvas.height = h * dpr
  ctx.scale(dpr, dpr)
  const power = meta.power
  const colors = [meta.fill, meta.ring, meta.ring, '#4F46E5', '#10B981', '#F59E0B', '#EC4899', '#06B6D4', '#EF4444', '#FACC15', '#A855F7']
  const shapes: Shape[] = ['rect', 'rect', 'circle', 'streamer', 'star']
  const pieces: Piece[] = []
  const rand = (a: number, b: number) => a + Math.random() * (b - a)
  const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)]

  function spawn(n: number, at: number, make: () => Pick<Piece, 'x' | 'y' | 'vx' | 'vy'>) {
    for (let i = 0; i < Math.round(n * power); i++) {
      const shape = pick(shapes)
      pieces.push({
        ...make(),
        size: shape === 'streamer' ? rand(10, 18) : rand(5, 12),
        rot: rand(0, Math.PI * 2), vr: rand(-0.35, 0.35),
        wobble: rand(0, Math.PI * 2), ws: rand(0.05, 0.15),
        color: pick(colors), shape, born: at + rand(0, 180), life: rand(3800, 5600),
        drag: rand(0.985, 0.995), gravity: rand(0.18, 0.32),
      })
    }
  }
  const cannon = (fromLeft: boolean, n: number, at: number, spread = 0.9, speedMax = 26) =>
    spawn(n, at, () => {
      const angle = (fromLeft ? -62 : -118) * Math.PI / 180 + rand(-spread, spread) / 2
      const speed = rand(12, speedMax)
      return { x: fromLeft ? rand(-10, 30) : w - rand(-10, 30), y: h + 10, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed }
    })
  const burst = (cx: number, cy: number, n: number, at: number) =>
    spawn(n, at, () => {
      const angle = rand(0, Math.PI * 2), speed = rand(6, 22)
      return { x: cx, y: cy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 4 }
    })
  const rain = (n: number, at: number, over: number) => {
    for (let k = 0; k < 6; k++) {
      spawn(n / 6, at + (over / 6) * k, () => ({ x: rand(0, w), y: rand(-60, -10), vx: rand(-2, 2), vy: rand(1, 5) }))
    }
  }

  // The show.
  cannon(true, 220, 0); cannon(false, 220, 0)
  burst(w / 2, h / 2, 260, 150)
  cannon(true, 160, 600, 1.2); cannon(false, 160, 600, 1.2)
  rain(320, 900, 2400)
  burst(w * 0.25, h * 0.35, 120, 1300); burst(w * 0.75, h * 0.35, 120, 1500)
  cannon(true, 200, 2600, 1, 30); cannon(false, 200, 2600, 1, 30)
  burst(w / 2, h * 0.3, 200, 3000)

  const start = performance.now()
  let frame = 0
  const tick = (now: number) => {
    const t = now - start
    ctx.clearRect(0, 0, w, h)
    let alive = 0
    for (const p of pieces) {
      const age = t - p.born
      if (age < 0) { alive++; continue }
      if (age > p.life || p.y > h + 40) continue
      alive++
      p.vy += p.gravity; p.vx *= p.drag; p.vy *= p.drag
      p.wobble += p.ws
      p.x += p.vx + Math.sin(p.wobble) * 0.8; p.y += p.vy; p.rot += p.vr
      ctx.globalAlpha = age > p.life - 700 ? Math.max(0, (p.life - age) / 700) : 1
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot)
      ctx.fillStyle = p.color
      const flip = Math.abs(Math.cos(p.wobble))
      if (p.shape === 'rect') ctx.fillRect(-p.size / 2, (-p.size / 4) * flip, p.size, (p.size / 2) * flip + 1)
      else if (p.shape === 'circle') { ctx.beginPath(); ctx.arc(0, 0, p.size / 3, 0, Math.PI * 2); ctx.fill() }
      else if (p.shape === 'streamer') ctx.fillRect(-1.5, -p.size, 3, p.size * 2 * flip + 2)
      else drawStar(ctx, p.size / 2)
      ctx.restore()
    }
    ctx.globalAlpha = 1
    if (t < CONFETTI_MS && alive > 0) frame = requestAnimationFrame(tick)
    else ctx.clearRect(0, 0, w, h)
  }
  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}

function medalText(c: { meta: BadgeMeta, title: string }): string {
  if (c.meta.group === 'tuntas') return '✓'
  if (c.meta.group === 'secret') return '★'
  if (c.meta.group === 'week') return 'M'
  return c.title.split(' ')[0].replace(/\./g, '')
}

/** Mounted once in AppShell: keeps the count fresh and shows the badge card with confetti. */
export default function AchievementCelebration() {
  const { queue } = useSyncExternalStore(subscribeAchievements, getAchievementState)
  const celebration = queue[0] ?? null
  const location = useLocation()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void checkAchievements()
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void checkAchievements()
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => { void checkAchievements() }, [location.pathname])

  useEffect(() => {
    if (!celebration) return
    buttonRef.current?.focus()
    playAwardFanfare()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismissCelebration() }
    window.addEventListener('keydown', onKey)
    const stop = canvasRef.current && !prefersReducedMotion() ? runConfetti(canvasRef.current, celebration.meta) : () => {}
    return () => { window.removeEventListener('keydown', onKey); stop() }
  }, [celebration])

  if (!celebration) return null
  const { meta, title, message, next } = celebration

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="achievement-title" style={{
      position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(15, 23, 42, 0.45)', padding: 16,
    }} onClick={dismissCelebration}>
      <style>{`
        @keyframes achievement-pop { 0% { transform: scale(.4) rotate(-6deg); opacity: 0 } 60% { transform: scale(1.08) rotate(2deg); opacity: 1 } 100% { transform: scale(1) rotate(0) } }
        @keyframes achievement-medal { 0%, 100% { transform: translateY(0) rotate(0) } 25% { transform: translateY(-6px) rotate(-8deg) } 75% { transform: translateY(-6px) rotate(8deg) } }
      `}</style>
      <canvas ref={canvasRef} aria-hidden="true" style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 2 }} />
      <div onClick={e => e.stopPropagation()} style={{
        position: 'relative', zIndex: 1, width: 'min(380px, 100%)', background: 'var(--color-surface)', borderRadius: 16,
        boxShadow: `0 0 0 6px ${meta.fill}, 0 24px 60px rgba(15, 23, 42, 0.35)`, padding: '28px 24px 22px', textAlign: 'center',
        border: `2px solid ${meta.ring}`,
        animation: prefersReducedMotion() ? undefined : 'achievement-pop 650ms cubic-bezier(.2, 1.6, .4, 1) both',
      }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10, animation: prefersReducedMotion() ? undefined : 'achievement-medal 1.6s ease-in-out 650ms infinite' }}>
          <AchievementMedal meta={meta} size={96} text={medalText(celebration)} />
        </div>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
          {meta.group === 'followup' ? `Badge ${meta.medal} · ${meta.badge}` : `Badge ${meta.badge}`}
        </div>
        <h2 id="achievement-title" style={{ margin: '6px 0 10px', fontSize: 22, fontWeight: 800, color: 'var(--color-text-primary)' }}>
          {title}
        </h2>
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: 'var(--color-text-primary)' }}>{message}</p>
        <p style={{ margin: '12px 0 18px', fontSize: 13, color: 'var(--color-text-secondary)', minHeight: 1 }}>
          {next ?? ''}{queue.length > 1 ? `${next ? ' ' : ''}Masih ada ${queue.length - 1} badge lagi.` : ''}
        </p>
        <button ref={buttonRef} onClick={dismissCelebration} style={{
          border: 'none', background: 'var(--color-primary)', color: '#fff', borderRadius: 10, padding: '10px 22px',
          fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', minHeight: 40,
        }}>Lanjut</button>
      </div>
    </div>
  )
}
