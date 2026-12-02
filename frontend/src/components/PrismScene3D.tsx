import { useEffect, useRef } from 'react'

// Lima pita warna brand FairTrack: hijau Amura, indigo FairTrack, oranye Reglow.
const BANDS = ['#86EFAC', '#A5B4FC', '#E0E7FF', '#818CF8', '#FDBA74'] as const

type Vec3 = [number, number, number]

interface IncomingParticle {
  t: number
  speed: number
  laneY: number
  laneZ: number
  size: number
  phase: number
}

interface OutgoingPulse {
  rayIdx: number
  t: number
  speed: number
  size: number
}

interface DustMote {
  x: number
  y: number
  z: number
  r: number
  phase: number
  speed: number
}

function rotateY([x, y, z]: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [x * c + z * s, y, -x * s + z * c]
}

function rotateX([x, y, z]: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [x, y * c - z * s, y * s + z * c]
}

function rotateZ([x, y, z]: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [x * c - y * s, x * s + y * c, z]
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

function norm(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

interface PrismScene3DProps {
  compact?: boolean
  /** Saat tombol Masuk ditekan, aliran cahaya prisma berakselerasi halus. */
  energized?: boolean
}

/**
 * Prisma data 3D interaktif:
 * Order yang tersebar menyatu jadi satu aliran cahaya, masuk ke prisma kaca 3D yang melayang,
 * lalu terpecah menjadi lima pita spektrum warna brand (Amura, FairTrack, Reglow).
 */
export default function PrismScene3D({ compact = false, energized = false }: PrismScene3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const energizedRef = useRef(energized)
  energizedRef.current = energized

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    // Pointer parallax state (normalized -1..1 relative to canvas)
    const pointer = { tx: 0, ty: 0, x: 0, y: 0, active: false }
    let surge = 0 // 0..1 refraction burst on click

    // Seed deterministic particles so initial frame looks rich & balanced
    const incoming: IncomingParticle[] = Array.from({ length: compact ? 18 : 28 }, (_, i) => ({
      t: i / (compact ? 18 : 28),
      speed: 0.14 + (i % 5) * 0.025,
      laneY: Math.sin(i * 2.37) * 1.0,
      laneZ: Math.cos(i * 1.73) * 0.85,
      size: 1.7 + (i % 3) * 0.9,
      phase: i * 1.13,
    }))

    const rayCount = compact ? 22 : 36
    const pulses: OutgoingPulse[] = Array.from({ length: compact ? 8 : 14 }, (_, i) => ({
      rayIdx: Math.floor((i / (compact ? 8 : 14)) * rayCount),
      t: (i * 0.37) % 1,
      speed: 0.22 + (i % 4) * 0.06,
      size: 2.2 + (i % 3) * 0.65,
    }))

    const dust: DustMote[] = Array.from({ length: compact ? 10 : 22 }, (_, i) => ({
      x: ((i * 73) % 100) / 100,
      y: ((i * 41 + 17) % 100) / 100,
      z: 0.3 + ((i * 29) % 10) / 14,
      r: 0.9 + (i % 3) * 0.6,
      phase: i * 0.9,
      speed: 0.3 + (i % 4) * 0.15,
    }))

    let width = 600
    let height = compact ? 200 : 380
    let dpr = Math.min(window.devicePixelRatio || 1, 2)

    function resize() {
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      width = rect.width
      height = rect.height
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
    }

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    // Listen to pointer on the parent section (.login-aside) for seamless parallax across the whole left panel
    const aside = canvas.closest('.login-aside') ?? canvas
    function onPointerMove(e: Event) {
      const pe = e as PointerEvent
      const rect = aside.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      pointer.tx = Math.max(-1, Math.min(1, ((pe.clientX - rect.left) / rect.width) * 2 - 1))
      pointer.ty = Math.max(-1, Math.min(1, ((pe.clientY - rect.top) / rect.height) * 2 - 1))
      pointer.active = true
    }
    function onPointerLeave() {
      pointer.tx = 0
      pointer.ty = 0
      pointer.active = false
    }
    function onClick() {
      surge = 1
    }

    aside.addEventListener('pointermove', onPointerMove, { passive: true })
    aside.addEventListener('pointerleave', onPointerLeave, { passive: true })
    canvas.addEventListener('click', onClick)

    // Triangular prism geometry in local 3D space (centered around origin)
    // Front triangle (z = +depth) and Back triangle (z = -depth)
    const R = 1.0
    const D = 0.56
    const localVerts: Vec3[] = [
      [0, -1.04 * R, D],          // 0: Front Apex
      [-0.94 * R, 0.72 * R, D],   // 1: Front Bottom-Left
      [0.94 * R, 0.72 * R, D],    // 2: Front Bottom-Right
      [0, -1.04 * R, -D],         // 3: Back Apex
      [-0.94 * R, 0.72 * R, -D],  // 4: Back Bottom-Left
      [0.94 * R, 0.72 * R, -D],   // 5: Back Bottom-Right
    ]

    const faces: { idx: number[]; kind: 'front' | 'back' | 'left' | 'right' | 'base' }[] = [
      { idx: [0, 2, 1], kind: 'front' },
      { idx: [3, 4, 5], kind: 'back' },
      { idx: [0, 1, 4, 3], kind: 'left' },
      { idx: [0, 3, 5, 2], kind: 'right' },
      { idx: [1, 2, 5, 4], kind: 'base' },
    ]

    let rafId = 0
    let lastTs = performance.now()
    let time = 0

    function drawFrame(dt: number) {
      if (!ctx) return
      const speedMul = energizedRef.current ? 2.1 : 1.0
      time += dt * speedMul

      // Smooth spring damping toward target pointer
      const damp = 1 - Math.exp(-dt * 5.5)
      pointer.x += (pointer.tx - pointer.x) * damp
      pointer.y += (pointer.ty - pointer.y) * damp
      surge = Math.max(0, surge - dt * 1.4)

      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, width, height)

      // Center of the prism in 2D canvas coordinates
      const cx = width * (compact ? 0.40 : 0.43)
      const cy = height * (compact ? 0.47 : 0.46)
      const unit = Math.min(width * (compact ? 0.21 : 0.145), height * (compact ? 0.34 : 0.285))
      const fov = unit * 5.2

      // Gentle 3D levitation + organic orbital breathing + pointer parallax
      const floatY = Math.sin(time * 1.35) * (compact ? 4.5 : 8.5)
      const yaw = -0.44 + Math.sin(time * 0.65) * 0.14 + pointer.x * 0.36
      const pitch = 0.14 + Math.cos(time * 0.52) * 0.06 - pointer.y * 0.22
      const roll = Math.sin(time * 0.42) * 0.035

      function transformPoint(p: Vec3): Vec3 {
        let v = rotateY(p, yaw)
        v = rotateX(v, pitch)
        v = rotateZ(v, roll)
        return [v[0] * unit, v[1] * unit + floatY, v[2] * unit]
      }

      function project(v: Vec3): [number, number, number] {
        const s = fov / (fov - v[2])
        return [cx + v[0] * s, cy + v[1] * s, s]
      }

      // 1. Atmospheric 3D ambient glows behind prism
      const glowPulse = 1 + Math.sin(time * 1.1) * 0.08 + surge * 0.35
      const coreGlow = ctx.createRadialGradient(cx, cy + floatY * 0.4, 4, cx, cy, unit * 2.55 * glowPulse)
      coreGlow.addColorStop(0, `rgba(99, 102, 241, ${0.34 + surge * 0.18})`)
      coreGlow.addColorStop(0.45, 'rgba(79, 70, 229, 0.14)')
      coreGlow.addColorStop(1, 'rgba(20, 17, 54, 0)')
      ctx.fillStyle = coreGlow
      ctx.fillRect(0, 0, width, height)

      // Subtle Amura (upper-right) & Reglow (lower-right) atmospheric tint
      const amuraGlow = ctx.createRadialGradient(width * 0.78, height * 0.22, 2, width * 0.78, height * 0.22, unit * 2.1)
      amuraGlow.addColorStop(0, `rgba(134, 239, 172, ${0.12 + surge * 0.08})`)
      amuraGlow.addColorStop(1, 'rgba(134, 239, 172, 0)')
      ctx.fillStyle = amuraGlow
      ctx.fillRect(0, 0, width, height)

      const reglowGlow = ctx.createRadialGradient(width * 0.78, height * 0.78, 2, width * 0.78, height * 0.78, unit * 2.1)
      reglowGlow.addColorStop(0, `rgba(253, 186, 116, ${0.12 + surge * 0.08})`)
      reglowGlow.addColorStop(1, 'rgba(253, 186, 116, 0)')
      ctx.fillStyle = reglowGlow
      ctx.fillRect(0, 0, width, height)

      // 2. 3D Perspective Architectural Floor Grid (desktop)
      const floorY = cy + unit * (compact ? 1.12 : 1.18)
      if (!compact) {
        const horizonY = floorY - unit * 0.92
        const vpX = cx + pointer.x * 26
        ctx.save()
        // Horizontal receding grid lines
        const rows = 6
        for (let r = 0; r < rows; r++) {
          const frac = (r + 1) / rows
          const y = lerp(horizonY + unit * 0.45, floorY + unit * 0.56, frac * frac)
          const alpha = 0.05 + frac * 0.14
          const g = ctx.createLinearGradient(width * 0.04, y, width * 0.96, y)
          g.addColorStop(0, 'rgba(99,102,241,0)')
          g.addColorStop(0.25, `rgba(129,140,248,${alpha})`)
          g.addColorStop(0.55, `rgba(129,140,248,${alpha * 1.15})`)
          g.addColorStop(1, 'rgba(99,102,241,0)')
          ctx.strokeStyle = g
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(width * 0.04, y)
          ctx.lineTo(width * 0.96, y)
          ctx.stroke()
        }
        // Converging perspective depth lines
        const yTop = horizonY + unit * 0.45
        const yBot = floorY + unit * 0.56
        for (let c = -6; c <= 6; c++) {
          const bx = vpX + c * (width * 0.105)
          const tTop = (yTop - horizonY) / (yBot - horizonY)
          const tx = vpX + (bx - vpX) * tTop
          const distFade = Math.max(0, 1 - Math.abs(c) / 6.8)
          const g = ctx.createLinearGradient(tx, yTop, bx, yBot)
          g.addColorStop(0, 'rgba(99,102,241,0)')
          g.addColorStop(0.5, `rgba(129,140,248,${0.18 * distFade})`)
          g.addColorStop(1, `rgba(99,102,241,${0.04 * distFade})`)
          ctx.strokeStyle = g
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(tx, yTop)
          ctx.lineTo(bx, yBot)
          ctx.stroke()
        }

        // Subtle glowing ripple ring on the floor directly beneath the prism
        const rippleT = (time * 0.35) % 1
        const ripRx = unit * (0.55 + rippleT * 1.45)
        const ripRy = ripRx * 0.18
        ctx.strokeStyle = `rgba(129, 140, 248, ${(1 - rippleT) * (0.22 + surge * 0.25)})`
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.ellipse(cx + pointer.x * 8, floorY + unit * 0.04, ripRx, ripRy, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }

      // 3. Dynamic Floating Cast Shadow beneath the prism
      const heightRatio = 1 - (floatY / (compact ? 18 : 30)) * 0.22
      const shadowX = cx - pointer.x * 10
      const shadowY = floorY + (compact ? 2 : 4)
      const shadowRx = unit * 1.15 * heightRatio
      const shadowRy = unit * 0.18 * heightRatio
      const shadowGrad = ctx.createRadialGradient(shadowX, shadowY, 2, shadowX, shadowY, shadowRx)
      shadowGrad.addColorStop(0, `rgba(3, 2, 16, ${0.78 * heightRatio})`)
      shadowGrad.addColorStop(0.55, `rgba(7, 5, 28, ${0.38 * heightRatio})`)
      shadowGrad.addColorStop(1, 'rgba(7, 5, 28, 0)')
      ctx.save()
      ctx.translate(shadowX, shadowY)
      ctx.scale(1, shadowRy / shadowRx)
      ctx.beginPath()
      ctx.arc(0, 0, shadowRx, 0, Math.PI * 2)
      ctx.fillStyle = shadowGrad
      ctx.fill()
      ctx.restore()

      // 4. Ambient 3D Dust Motes (parallax background depth)
      for (const m of dust) {
        const mx = ((m.x + time * 0.008 * m.speed) % 1) * width + pointer.x * 18 * m.z
        const my = m.y * height + Math.sin(time * m.speed + m.phase) * 6 + pointer.y * 12 * m.z
        const alpha = (0.14 + Math.sin(time * 1.4 + m.phase) * 0.1) * m.z
        ctx.fillStyle = `rgba(199, 210, 254, ${Math.max(0.03, alpha)})`
        ctx.beginPath()
        ctx.arc(mx, my, m.r * m.z, 0, Math.PI * 2)
        ctx.fill()
      }

      // Compute transformed 3D vertices & projected 2D vertices of prism
      const worldVerts = localVerts.map(transformPoint)
      const projVerts = worldVerts.map(project)

      // Exact 3D entry point on left prism face (mid-left edge) & exit band along right face
      const entryWorld = transformPoint([-0.46 * R, -0.02 * R, 0.28 * D])
      const [entryX, entryY] = project(entryWorld)

      const exitTopWorld = transformPoint([0.36 * R, -0.34 * R, -0.05 * D])
      const exitBotWorld = transformPoint([0.76 * R, 0.44 * R, -0.05 * D])
      const [exitTopX, exitTopY] = project(exitTopWorld)
      const [exitBotX, exitBotY] = project(exitBotWorld)

      // 5. Outgoing 3D Dispersion Spectrum (volumetric cones + crisp rays + traveling comet pulses)
      ctx.save()
      // Soft volumetric light cones behind the rays
      for (let b = 0; b < 5; b++) {
        const t0 = b / 5
        const t1 = (b + 1) / 5
        const x1a = lerp(exitTopX, exitBotX, t0)
        const y1a = lerp(exitTopY, exitBotY, t0)
        const x1b = lerp(exitTopX, exitBotX, t1)
        const y1b = lerp(exitTopY, exitBotY, t1)
        const y2a = lerp(height * 0.04, height * 0.96, t0)
        const y2b = lerp(height * 0.04, height * 0.96, t1)

        const coneGrad = ctx.createLinearGradient(x1a, (y1a + y1b) / 2, width, (y2a + y2b) / 2)
        coneGrad.addColorStop(0, `${BANDS[b]}38`)
        coneGrad.addColorStop(0.55, `${BANDS[b]}18`)
        coneGrad.addColorStop(1, `${BANDS[b]}05`)
        ctx.fillStyle = coneGrad
        ctx.beginPath()
        ctx.moveTo(x1a, y1a)
        ctx.lineTo(width + 8, y2a)
        ctx.lineTo(width + 8, y2b)
        ctx.lineTo(x1b, y1b)
        ctx.closePath()
        ctx.fill()
      }

      // Crisp animated dispersion rays
      const rayEndpoints: { x1: number; y1: number; x2: number; y2: number; color: string }[] = []
      for (let i = 0; i < rayCount; i++) {
        const t = i / (rayCount - 1)
        const x1 = lerp(exitTopX, exitBotX, t)
        const y1 = lerp(exitTopY, exitBotY, t)
        const wave = Math.sin(time * 1.4 + i * 0.45) * (compact ? 2.5 : 4.2)
        const y2 = lerp(height * 0.04, height * 0.96, t) + wave
        const color = BANDS[Math.min(4, Math.floor(t * 5))]
        const bold = i % 4 === 0
        rayEndpoints.push({ x1, y1, x2: width + 6, y2, color })

        const shimmer = 0.78 + Math.sin(time * 2.2 + i * 0.9) * 0.22
        const rg = ctx.createLinearGradient(x1, y1, width, y2)
        rg.addColorStop(0, color)
        rg.addColorStop(0.85, color)
        rg.addColorStop(1, `${color}44`)
        ctx.strokeStyle = rg
        ctx.globalAlpha = Math.min(1, (bold ? 0.88 : 0.42) * shimmer + surge * 0.2)
        ctx.lineWidth = bold ? (compact ? 1.4 : 1.8) : 0.9
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(width + 6, y2)
        ctx.stroke()
      }
      ctx.globalAlpha = 1

      // Traveling luminous comet pulses along the dispersion rays
      for (const p of pulses) {
        if (!reducedMotion) {
          p.t += dt * p.speed * speedMul * (1 + surge * 1.8)
          if (p.t > 1.08) {
            p.t = -0.05
            p.rayIdx = (p.rayIdx + 7) % rayCount
          }
        }
        if (p.t < 0 || p.t > 1) continue
        const ray = rayEndpoints[p.rayIdx]
        if (!ray) continue
        const px = lerp(ray.x1, ray.x2, p.t)
        const py = lerp(ray.y1, ray.y2, p.t)
        const tailT = Math.max(0, p.t - 0.12)
        const tx = lerp(ray.x1, ray.x2, tailT)
        const ty = lerp(ray.y1, ray.y2, tailT)

        // Comet tail
        const tailGrad = ctx.createLinearGradient(tx, ty, px, py)
        tailGrad.addColorStop(0, `${ray.color}00`)
        tailGrad.addColorStop(1, `${ray.color}CC`)
        ctx.strokeStyle = tailGrad
        ctx.lineWidth = p.size * 0.95
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(px, py)
        ctx.stroke()

        // Glow halo + white core
        const halo = ctx.createRadialGradient(px, py, 0.5, px, py, p.size * 4.5)
        halo.addColorStop(0, '#FFFFFF')
        halo.addColorStop(0.3, `${ray.color}AA`)
        halo.addColorStop(1, `${ray.color}00`)
        ctx.fillStyle = halo
        ctx.beginPath()
        ctx.arc(px, py, p.size * 4.5, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      // 6. Incoming Order Particles -> Converging Magnetic Stream -> Luminous Beam
      const beamStartX = Math.max(width * 0.18, entryX - unit * 1.35)
      const beamStartY = entryY + unit * 0.15

      for (const pt of incoming) {
        if (!reducedMotion) {
          pt.t += dt * pt.speed * speedMul
          if (pt.t > 1) pt.t -= 1
        }
        // Funnel envelope: wide scattered on the left, tight focal convergence toward beamStart
        const t = pt.t
        const x = lerp(width * 0.01, beamStartX + 18, t)
        const funnel = Math.pow(1 - t, 1.55)
        const swirl = Math.sin(time * 1.9 + pt.phase + t * 5) * unit * 0.08 * funnel
        const y = lerp(beamStartY + unit * 0.12, beamStartY, t) + pt.laneY * unit * 0.62 * funnel + swirl
        const depthScale = 0.72 + (pt.laneZ + 1) * 0.25
        const alpha = Math.sin(t * Math.PI) * 0.85 + 0.12
        const r = pt.size * depthScale * (1 - t * 0.25)

        if (r > 2.2) {
          const hg = ctx.createRadialGradient(x, y, 0.5, x, y, r * 3.8)
          hg.addColorStop(0, `rgba(199, 210, 254, ${alpha * 0.65})`)
          hg.addColorStop(1, 'rgba(129, 140, 248, 0)')
          ctx.fillStyle = hg
          ctx.beginPath()
          ctx.arc(x, y, r * 3.8, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.fillStyle = `rgba(224, 231, 255, ${alpha})`
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fill()
      }

      // Incoming focused laser beam (outer glow + crisp white core)
      ctx.save()
      ctx.lineCap = 'round'
      const beamGlow = ctx.createLinearGradient(beamStartX - 24, beamStartY + 4, entryX, entryY)
      beamGlow.addColorStop(0, 'rgba(129, 140, 248, 0)')
      beamGlow.addColorStop(0.35, 'rgba(129, 140, 248, 0.42)')
      beamGlow.addColorStop(1, `rgba(224, 231, 255, ${0.72 + surge * 0.28})`)
      ctx.strokeStyle = beamGlow
      ctx.lineWidth = compact ? 6.5 : 9
      ctx.beginPath()
      ctx.moveTo(beamStartX - 24, beamStartY + 4)
      ctx.lineTo(entryX, entryY)
      ctx.stroke()

      const beamCore = ctx.createLinearGradient(beamStartX - 10, beamStartY + 2, entryX, entryY)
      beamCore.addColorStop(0, 'rgba(224, 231, 255, 0)')
      beamCore.addColorStop(0.25, 'rgba(224, 231, 255, 0.85)')
      beamCore.addColorStop(1, '#FFFFFF')
      ctx.strokeStyle = beamCore
      ctx.lineWidth = compact ? 2.1 : 2.6
      ctx.beginPath()
      ctx.moveTo(beamStartX - 10, beamStartY + 2)
      ctx.lineTo(entryX, entryY)
      ctx.stroke()
      ctx.restore()

      // 7. 3D Glassmorphic Triangular Prism (painter's algorithm depth-sorted faces)
      const lightDir = norm([0.55 + pointer.x * 0.4, -0.65 - pointer.y * 0.3, 0.7])
      const sortedFaces = faces
        .map(f => {
          const avgZ = f.idx.reduce((sum, vi) => sum + worldVerts[vi][2], 0) / f.idx.length
          const e1 = sub(worldVerts[f.idx[1]], worldVerts[f.idx[0]])
          const e2 = sub(worldVerts[f.idx[2]], worldVerts[f.idx[0]])
          const normal = norm(cross(e1, e2))
          return { ...f, avgZ, normal }
        })
        .sort((a, b) => a.avgZ - b.avgZ)

      // Draw back faces first, then internal caustics, then front faces for authentic crystal glass depth!
      const backFaces = sortedFaces.filter(f => f.avgZ < 0)
      const frontFaces = sortedFaces.filter(f => f.avgZ >= 0)

      function drawPrismFace(f: (typeof sortedFaces)[number], isFront: boolean) {
        if (!ctx) return
        const pts = f.idx.map(vi => projVerts[vi])
        const lit = Math.max(0, Math.abs(dot(f.normal, lightDir)))

        ctx.beginPath()
        pts.forEach(([px, py], idx) => {
          if (idx === 0) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
        })
        ctx.closePath()

        // Compute bounding box for directional crystal gradient
        const xs = pts.map(p => p[0])
        const ys = pts.map(p => p[1])
        const fg = ctx.createLinearGradient(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))

        if (f.kind === 'right') {
          fg.addColorStop(0, `rgba(99, 102, 241, ${0.46 + lit * 0.24 + surge * 0.14})`)
          fg.addColorStop(0.5, `rgba(67, 56, 202, ${0.52 + lit * 0.18})`)
          fg.addColorStop(1, `rgba(49, 46, 129, ${0.62 + lit * 0.12})`)
        } else if (f.kind === 'front') {
          fg.addColorStop(0, `rgba(79, 70, 229, ${0.26 + lit * 0.16})`)
          fg.addColorStop(0.55, `rgba(30, 27, 75, ${0.56 + lit * 0.1})`)
          fg.addColorStop(1, 'rgba(20, 17, 54, 0.72)')
        } else if (f.kind === 'base') {
          fg.addColorStop(0, 'rgba(49, 46, 129, 0.34)')
          fg.addColorStop(1, 'rgba(30, 27, 75, 0.5)')
        } else {
          fg.addColorStop(0, `rgba(67, 56, 202, ${0.22 + lit * 0.18})`)
          fg.addColorStop(1, 'rgba(30, 27, 75, 0.45)')
        }

        ctx.fillStyle = fg
        ctx.fill()

        // Subtle glass specular highlight sheen on lit front/right faces
        if (isFront && (f.kind === 'front' || f.kind === 'right')) {
          const sheen = ctx.createLinearGradient(pts[0][0], pts[0][1], pts[1][0], pts[1][1])
          sheen.addColorStop(0, `rgba(224, 231, 255, ${0.22 + lit * 0.15 + surge * 0.16})`)
          sheen.addColorStop(0.45, 'rgba(199, 210, 254, 0.04)')
          sheen.addColorStop(1, 'rgba(199, 210, 254, 0)')
          ctx.fillStyle = sheen
          ctx.fill()
        }

        // Crisp crystal edges
        ctx.strokeStyle = isFront
          ? `rgba(224, 231, 255, ${0.68 + lit * 0.24 + surge * 0.18})`
          : 'rgba(129, 140, 248, 0.34)'
        ctx.lineWidth = isFront ? (compact ? 1.3 : 1.65) : 0.9
        ctx.lineJoin = 'round'
        ctx.stroke()
      }

      for (const f of backFaces) drawPrismFace(f, false)

      // Internal refracted caustics visible INSIDE the translucent crystal!
      ctx.save()
      for (let b = 0; b < 5; b++) {
        const t = (b + 0.5) / 5
        const tx = lerp(exitTopX, exitBotX, t)
        const ty = lerp(exitTopY, exitBotY, t)
        const cg = ctx.createLinearGradient(entryX, entryY, tx, ty)
        cg.addColorStop(0, '#FFFFFF')
        cg.addColorStop(0.4, BANDS[b])
        cg.addColorStop(1, BANDS[b])
        ctx.strokeStyle = cg
        ctx.globalAlpha = 0.58 + Math.sin(time * 2.4 + b) * 0.18 + surge * 0.25
        ctx.lineWidth = compact ? 1.2 : 1.5
        ctx.beginPath()
        ctx.moveTo(entryX, entryY)
        ctx.lineTo(tx, ty)
        ctx.stroke()
      }
      ctx.restore()

      for (const f of frontFaces) drawPrismFace(f, true)

      // Bright glowing 3D crystal spine (front apex -> front bottom-right)
      const [ax, ay] = projVerts[0]
      const [brx, bry] = projVerts[2]
      ctx.save()
      const spineGrad = ctx.createLinearGradient(ax, ay, brx, bry)
      spineGrad.addColorStop(0, '#FFFFFF')
      spineGrad.addColorStop(0.5, 'rgba(224, 231, 255, 0.85)')
      spineGrad.addColorStop(1, 'rgba(199, 210, 254, 0.4)')
      ctx.strokeStyle = spineGrad
      ctx.lineWidth = compact ? 1.8 : 2.3
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.lineTo(brx, bry)
      ctx.stroke()
      ctx.restore()

      // 8. Focal Impact Flare at beam entry point + Apex Crystal Sparkle
      const flareR = (compact ? 16 : 24) * (1 + Math.sin(time * 3.1) * 0.12 + surge * 0.55)
      const impactGrad = ctx.createRadialGradient(entryX, entryY, 1, entryX, entryY, flareR)
      impactGrad.addColorStop(0, '#FFFFFF')
      impactGrad.addColorStop(0.24, 'rgba(224, 231, 255, 0.9)')
      impactGrad.addColorStop(0.55, 'rgba(129, 140, 248, 0.4)')
      impactGrad.addColorStop(1, 'rgba(129, 140, 248, 0)')
      ctx.fillStyle = impactGrad
      ctx.beginPath()
      ctx.arc(entryX, entryY, flareR, 0, Math.PI * 2)
      ctx.fill()

      // Apex crystal star glint
      const glintR = (compact ? 9 : 14) * (0.85 + Math.sin(time * 2.1 + 1.2) * 0.2 + surge * 0.4)
      const apexGrad = ctx.createRadialGradient(ax, ay, 0.5, ax, ay, glintR)
      apexGrad.addColorStop(0, '#FFFFFF')
      apexGrad.addColorStop(0.35, 'rgba(224, 231, 255, 0.55)')
      apexGrad.addColorStop(1, 'rgba(224, 231, 255, 0)')
      ctx.fillStyle = apexGrad
      ctx.beginPath()
      ctx.arc(ax, ay, glintR, 0, Math.PI * 2)
      ctx.fill()

      ctx.restore()
    }

    function loop(ts: number) {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000))
      lastTs = ts
      if (document.visibilityState === 'visible') {
        drawFrame(dt)
      }
      rafId = requestAnimationFrame(loop)
    }

    if (reducedMotion) {
      drawFrame(0.016)
    } else {
      rafId = requestAnimationFrame(loop)
    }

    return () => {
      cancelAnimationFrame(rafId)
      ro.disconnect()
      aside.removeEventListener('pointermove', onPointerMove)
      aside.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('click', onClick)
    }
  }, [compact])

  return (
    <canvas
      ref={canvasRef}
      className={compact ? 'login-art login-art--compact' : 'login-art login-art--wide'}
      {...(compact
        ? { 'aria-hidden': true }
        : {
            role: 'img',
            'aria-label':
              'Order yang tersebar menyatu jadi satu aliran, masuk ke prisma 3D FairTrack, lalu terpecah jadi kelompok pelanggan.',
          })}
    />
  )
}
