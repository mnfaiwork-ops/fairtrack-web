// Daily achievements for the CS (Fai, 2026-11-02; v2 the same day). Badge catalogue, the words for
// each badge and the target maths. Pure module: the tests import it directly.
//
// Follow-up badges use personal targets: each CS's own median over her last 20 working days, so a CS
// who does 80 a day and one who does 20 both have to beat their usual day. Legenda means beating her
// own best day, capped at twice her usual day. Below 10 days of history the fixed 15/30/45/55/65 apply. Closing, Tuntas (all CP4/CP5
// due today done), Mingguan, streak and three secret badges sit next to them.
//
// Placeholders in the words: {n} the count, {nama} the CS's first name, {sisa} how many to the next
// badge of the same kind.

export type FollowupCode = 'fu1' | 'fu2' | 'fu3' | 'fu4' | 'fu5'
export type ClosingCode = 'cl1' | 'cl2' | 'cl3'
export type StreakCode = 'streak5' | 'streak10' | 'streak20'
export type SecretCode = 'pagi' | 'winback' | 'comeback'
export type BadgeCode = FollowupCode | ClosingCode | StreakCode | SecretCode | 'tuntas' | 'week'
export type BadgeGroup = 'followup' | 'closing' | 'tuntas' | 'week' | 'streak' | 'secret'

export interface BadgeMeta {
  code: BadgeCode
  group: BadgeGroup
  badge: string
  medal: string
  /** Medal fill, ring and text colour; fixed so the badge looks the same in light and dark mode. */
  fill: string
  ring: string
  ink: string
  /** Confetti multiplier: the big moments get the biggest show. */
  power: number
  /** How to get it, shown on the Dashboard card. Secret badges show nothing until earned. */
  hint: string
}

const BRONZE = { fill: '#F6D3A8', ring: '#B8732E', ink: '#7A4515' }
const SILVER = { fill: '#E2E8F0', ring: '#7C8BA1', ink: '#334155' }
const GOLD = { fill: '#FDE68A', ring: '#C99A06', ink: '#7A5A00' }
const SAPPHIRE = { fill: '#BAE6FD', ring: '#0284C7', ink: '#075985' }
const CRYSTAL = { fill: '#DDD6FE', ring: '#7C3AED', ink: '#4C1D95' }
const GREEN = { fill: '#BBF7D0', ring: '#16A34A', ink: '#14532D' }
const ROSE = { fill: '#FBCFE8', ring: '#DB2777', ink: '#831843' }
const TEAL = { fill: '#99F6E4', ring: '#0D9488', ink: '#134E4A' }
const ORANGE = { fill: '#FED7AA', ring: '#EA580C', ink: '#7C2D12' }

export const FOLLOWUP_BADGES: BadgeMeta[] = [
  { code: 'fu1', group: 'followup', badge: 'Pemanasan', medal: 'Perunggu', ...BRONZE, power: 1, hint: 'Sama dengan hari biasamu' },
  { code: 'fu2', group: 'followup', badge: 'Ngebut', medal: 'Perak', ...SILVER, power: 1.1, hint: '120% hari biasamu' },
  { code: 'fu3', group: 'followup', badge: 'Juara Hari Ini', medal: 'Emas', ...GOLD, power: 1.25, hint: '140% hari biasamu' },
  { code: 'fu4', group: 'followup', badge: 'Bintang Tim', medal: 'Safir', ...SAPPHIRE, power: 1.4, hint: '160% hari biasamu' },
  { code: 'fu5', group: 'followup', badge: 'Legenda', medal: 'Kristal', ...CRYSTAL, power: 1.6, hint: 'Pecahkan rekor pribadimu (maksimal 2× hari biasamu)' },
]

export const CLOSING_TARGETS = [3, 5, 10] as const
export const CLOSING_BADGES: BadgeMeta[] = [
  { code: 'cl1', group: 'closing', badge: '3 Closing', medal: 'Closing', ...GREEN, power: 1, hint: '3 closing dalam sehari' },
  { code: 'cl2', group: 'closing', badge: '5 Closing', medal: 'Closing', ...GREEN, power: 1.25, hint: '5 closing dalam sehari' },
  { code: 'cl3', group: 'closing', badge: '10 Closing', medal: 'Closing', ...GREEN, power: 1.6, hint: '10 closing dalam sehari' },
]

export const TUNTAS_BADGE: BadgeMeta = { code: 'tuntas', group: 'tuntas', badge: 'Tuntas', medal: 'Tuntas', ...TEAL, power: 0.8, hint: 'Semua CP4 dan CP5 yang jatuh tempo hari ini selesai' }
export const WEEK_BADGE: BadgeMeta = { code: 'week', group: 'week', badge: 'Mingguan', medal: 'Mingguan', ...GOLD, power: 1.4, hint: 'Emas di 4 hari kerja dalam seminggu' }
/** Emas days needed in one Monday–Saturday week. */
export const WEEK_GOLD_DAYS = 4

export const STREAK_MILESTONES = [5, 10, 20] as const
export const STREAK_BADGES: BadgeMeta[] = [
  { code: 'streak5', group: 'streak', badge: 'Streak 5', medal: 'Streak', ...ORANGE, power: 1, hint: '5 hari kerja berturut-turut dapat Perunggu' },
  { code: 'streak10', group: 'streak', badge: 'Streak 10', medal: 'Streak', ...ORANGE, power: 1.3, hint: '10 hari kerja berturut-turut' },
  { code: 'streak20', group: 'streak', badge: 'Streak 20', medal: 'Streak', ...ORANGE, power: 1.6, hint: '20 hari kerja berturut-turut' },
]

export const SECRET_BADGES: BadgeMeta[] = [
  { code: 'pagi', group: 'secret', badge: 'Closing Pagi', medal: 'Rahasia', ...ROSE, power: 1, hint: 'Closing sebelum jam 10' },
  { code: 'winback', group: 'secret', badge: 'Comeback Customer', medal: 'Rahasia', ...ROSE, power: 1.2, hint: 'Customer Winback closing lagi' },
  { code: 'comeback', group: 'secret', badge: 'Bangkit', medal: 'Rahasia', ...ROSE, power: 1.1, hint: 'Dua kali lipat dari hari kerja sebelumnya' },
]

export const ALL_BADGES: BadgeMeta[] = [...FOLLOWUP_BADGES, ...CLOSING_BADGES, TUNTAS_BADGE, WEEK_BADGE, ...STREAK_BADGES, ...SECRET_BADGES]

export function badgeMeta(code: string): BadgeMeta | undefined {
  return ALL_BADGES.find(b => b.code === code)
}

/** Fixed follow-up targets for a CS with less than MIN_HISTORY_DAYS of data. */
export const DEFAULT_FOLLOWUP_TARGETS = [15, 30, 45, 55, 65]
export const HISTORY_WORKING_DAYS = 20
export const MIN_HISTORY_DAYS = 10
const MULTIPLIERS = [1, 1.2, 1.4, 1.6]
/** Kristal asks for her record + 1, but never more than this times her usual day. */
export const KRISTAL_MAX_MULTIPLIER = 2
/** No personal Perunggu below this, so a slow fortnight does not make the first badge free. */
export const MIN_FIRST_TARGET = 10

export function median(values: number[]): number {
  if (values.length === 0) return 0
  const v = [...values].sort((a, b) => a - b)
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

export interface FollowupTargets {
  targets: number[]
  basis: 'personal' | 'default'
  median: number
  record: number
}

/**
 * The five follow-up targets for today. `history` are the counts of her last working days with any
 * follow-up (most recent first, today excluded); `record` her best day ever before today.
 */
export function computeFollowupTargets(history: number[], record: number): FollowupTargets {
  const recent = history.slice(0, HISTORY_WORKING_DAYS)
  if (recent.length < MIN_HISTORY_DAYS) {
    return { targets: [...DEFAULT_FOLLOWUP_TARGETS], basis: 'default', median: median(recent), record }
  }
  const m = median(recent)
  const targets: number[] = []
  for (const mult of MULTIPLIERS) {
    const floor = targets.length === 0 ? MIN_FIRST_TARGET : targets[targets.length - 1] + 1
    targets.push(Math.max(floor, Math.round(m * mult)))
  }
  // One freak day (a 146 against a usual 37) would make Kristal unreachable, so the record counts up
  // to twice her usual day.
  targets.push(Math.max(targets[3] + 1, Math.min(record + 1, Math.round(m * KRISTAL_MAX_MULTIPLIER))))
  return { targets, basis: 'personal', median: m, record }
}

export const BADGE_MESSAGES: Record<BadgeCode, string[]> = {
  fu1: [
    'Awal yang bagus banget, yuk lanjut lagi!',
    '{n} customer sudah kamu sapa hari ini. Mantap, terusin ya!',
    'Pemanasan beres. Sekarang tinggal ngegas pelan-pelan.',
    'Wah, sudah {n} aja. Hari ini kayaknya bakal seru.',
    '{nama}, start kamu hari ini rapi banget. Lanjut!',
    'Badge pertama sudah di tangan. Yang berikutnya nunggu kamu.',
    'Langkah pertama hari ini sudah kelar. Keren!',
    '{n} customer, {n} obrolan. Pelan tapi pasti ya.',
    'Mesinnya sudah panas nih. Gas terus!',
    'Bagus banget mulainya. Jaga ritme ini ya.',
    'Satu badge sudah dapat, semangatmu kelihatan banget hari ini.',
    'Hari ini dibuka dengan {n} follow up. Siap lanjut?',
    '{nama}, {n} customer sudah dengar kabar dari kamu. Lanjut lagi yuk.',
    'Pemanasannya lancar. Customer berikutnya sudah antre.',
    'Wih, cepat juga. Tetap santai dan terus jalan ya.',
    'Mulai dari sini, tiap chat bikin target makin dekat.',
    'Keren, {n} sudah aman. Kopi dulu boleh, habis itu lanjut.',
    'Badge Perunggu buat kamu. Perak sudah kelihatan dari sini.',
    'Awal hari yang produktif. Bangga sama kamu!',
    'Yang susah itu mulai, dan kamu sudah lewat bagian itu.',
    '{n} customer sudah kamu bantu hari ini. Itu banyak lho.',
    '{nama} lagi on fire nih. Teruskan!',
    'Nice! Ritme kamu hari ini enak banget dilihat.',
    'Satu target kecil beres. Yuk kejar yang berikutnya.',
    'Sudah {n}, dan hari masih panjang. Semangat terus!',
    'Tiap follow up itu kesempatan closing. Kamu sudah buka {n}.',
    'Langkahmu hari ini mantap. Lanjut ke Perak yuk.',
    'Badge pertama hari ini. Rasanya enak kan?',
    'Customer pasti senang diperhatikan. {n} orang sudah merasakannya.',
    'Mulai yang bagus. Tinggal pertahankan iramanya.',
    'Perunggu sudah aman. Perak tinggal {sisa} lagi.',
    '{nama}, pemanasan kamu juara. Lanjut ya.',
    'Hari ini kamu mulai dengan gaya. {n} follow up!',
    'Yes! Target pertama tercapai. Gas pelan-pelan ke berikutnya.',
    'Sudah {n} customer yang kamu sapa. Mantap jiwa.',
    'Kerja bagus. Customer berikutnya pasti juga nungguin kabarmu.',
    'Langkah awal sudah oke banget. Ayo terus!',
    'Pemanasan selesai, sekarang waktunya ngebut.',
    'Ini baru mulai, dan kamu sudah keren.',
    '{n} orang sudah kamu follow up. Satu per satu, terus jalan.',
    'Senang lihat kamu mulai sekencang ini. Lanjut!',
    'Badge Pemanasan resmi milik kamu hari ini.',
    'Yuk, jaga semangatnya sampai sore.',
    '{nama}, {n} sudah beres sebelum kamu sadar. Lanjut lagi!',
    'Awal yang manis. Target berikutnya pasti kebalap juga.',
    'Satu badge di tangan, empat lagi menunggu.',
    'Mantap, pemanasan sukses. Saatnya naik level.',
    'Kamu sudah bikin {n} customer merasa diingat hari ini.',
    'Bagus! Customer yang kamu sapa hari ini sudah {n}.',
    'Mulainya enak, lanjutnya pasti makin enak. Semangat!',
  ],
  fu2: [
    'Wah, {n} customer! Kamu ngebut banget hari ini.',
    'Badge Perak buat kamu. Semangatmu keren banget!',
    '{nama}, {n} follow up sudah beres. Mantap!',
    'Separuh jalan menuju Emas. Gas terus!',
    '{n} customer sudah kamu sapa. Itu kerja yang serius.',
    'Ngebutnya kelihatan banget. Keren!',
    'Perak sudah di tangan. Emas tinggal {sisa} lagi.',
    'Kamu konsisten banget hari ini. Lanjut yuk.',
    '{nama} lagi ngebut, jangan ada yang ngerem!',
    'Wih, {n}! Customer kamu beruntung punya CS kayak kamu.',
    'Dua badge hari ini. Kamu memang jago.',
    '{n} orang sudah dapat kabar dari kamu. Hebat!',
    'Ritmenya stabil banget. Terus pertahankan.',
    'Mantap, {n} sudah lewat. Hari ini punyamu.',
    'Kerja kerasmu kelihatan. Badge Perak, selamat ya!',
    'Kamu sudah follow up {n} customer dan masih semangat. Salut!',
    'Ngebut tapi tetap rapi. Itu kamu banget.',
    '{nama}, {n} customer itu bukan angka kecil. Keren!',
    'Dua dari lima badge sudah kamu kumpulkan. Yuk lanjut.',
    'Tiap chat yang kamu kirim bikin peluang closing makin besar.',
    'Perak buat kamu hari ini. Emas sudah dekat banget.',
    'Wah, cepat banget naik ke {n}. Mantap!',
    'Energi kamu hari ini nular ke satu tim.',
    '{n} follow up! Customer pasti merasa diperhatikan.',
    'Kamu lagi di jalur yang bagus banget. Terus!',
    'Badge kedua hari ini. Bangga lihatnya.',
    '{nama}, ngebutmu hari ini keren banget.',
    'Sudah {n}, dan kamu belum kelihatan capek. Hebat!',
    'Lanjut terus, Emas tinggal sedikit lagi.',
    'Perak sudah aman. Saatnya incar Emas.',
    '{n} customer, {n} kesempatan. Kerja bagus!',
    'Ini dia CS yang lagi produktif-produktifnya.',
    'Mantap banget. Pertahankan kecepatan ini ya.',
    'Kamu sudah melewati {n}. Rasanya pasti puas.',
    '{nama}, dua badge dalam sehari. Lanjut lagi yuk!',
    'Ngebutnya pas, hasilnya juga pas. Keren!',
    'Hari ini kamu benar-benar on. {n} follow up!',
    'Satu langkah besar hari ini. Emas menunggu.',
    'Wih, sudah {n} customer kamu sapa. Salut banget.',
    'Kerja kamu hari ini bikin target tim makin dekat.',
    'Badge Ngebut resmi milik kamu. Selamat!',
    'Customer kamu hari ini sudah {n}. Mantap jiwa.',
    'Yuk, tinggal {sisa} lagi ke Emas.',
    '{nama}, kamu lagi keren-kerennya hari ini.',
    'Perak didapat dengan gaya. Lanjut!',
    'Semangatmu hari ini patut dicontoh. {n} follow up!',
    'Kamu sudah sejauh ini. Tanggung kalau berhenti sekarang.',
    '{n} sudah lewat. Hari ini produktif banget ya.',
    'Mantap! Ngebutnya kamu bikin satu tim ikut semangat.',
    'Dua badge sudah terkumpul. Lanjut ke Emas!',
  ],
  fu3: [
    'Wow, kamu keren banget sudah dapat {n} customer hari ini!',
    'Semangatmu keren banget hari ini. Badge Emas buat kamu!',
    '{nama}, {n} follow up! Kamu juara hari ini.',
    'Emas! Kerja kerasmu hari ini luar biasa.',
    '{n} customer sudah kamu sapa. Hebat banget!',
    'Juara Hari Ini resmi jadi milik kamu.',
    'Wah, {n}! Customer kamu hari ini beruntung banget.',
    'Kamu benar-benar tampil maksimal hari ini.',
    'Badge Emas di tangan. Bangga banget sama kamu!',
    '{nama}, kamu bikin hari ini jadi hari yang hebat.',
    '{n} follow up itu kerja yang luar biasa. Selamat!',
    'Tiga badge hari ini. Kamu memang juara.',
    'Wow, sudah {n}. Semangatmu nggak ada habisnya ya.',
    'Emas buat CS yang paling semangat hari ini.',
    'Kamu sudah melewati target utama hari ini. Keren banget!',
    '{nama}, {n} customer! Salut sama konsistensimu.',
    'Juara! Hari ini kamu kerja dengan hati.',
    'Angka {n} ini hasil kerja keras kamu. Selamat ya!',
    'Wih, Emas! Customer pasti senang kamu perhatikan.',
    'Kamu sudah bikin {n} orang merasa diingat hari ini.',
    'Luar biasa. {n} follow up dan masih semangat.',
    '{nama}, kamu inspirasi buat satu tim hari ini.',
    'Badge Juara Hari Ini, pantas banget buat kamu.',
    'Wow! {n} customer, kerja kamu hari ini top banget.',
    'Emas sudah aman. Kalau masih kuat, Safir menunggu.',
    'Kamu luar biasa hari ini. Bangga!',
    '{n} sudah tembus. Hari ini milik kamu.',
    'Hebat banget, {nama}. Kamu sudah di level Emas.',
    'Wah, keren banget! {n} follow up dalam sehari.',
    'Semangatmu hari ini bikin target tim terasa ringan.',
    'Tiga badge sudah terkumpul. Kamu juara sejati.',
    'Kerja bagus banget hari ini. Emas buat kamu!',
    '{nama}, {n} customer itu angka yang bikin bangga.',
    'Kamu sudah sampai Emas. Rasanya pasti mantap.',
    'Wow, juara! Hari ini kamu tampil beda.',
    '{n} customer sudah dapat perhatian dari kamu. Hebat!',
    'Badge Emas, dan kamu pantas dapat semuanya.',
    'Luar biasa, {nama}. Teruskan semangat ini.',
    'Hari ini kamu bikin standar baru. {n} follow up!',
    'Keren banget! Kamu sudah melewati {n}.',
    'Juara Hari Ini, selamat! Kamu kerja luar biasa.',
    '{nama}, Emas! Semangatmu keren banget hari ini.',
    'Wow, {n}. Satu tim pasti ikut bangga.',
    'Kamu sudah memberi yang terbaik hari ini. Salut!',
    'Emas sudah kamu raih. Mau coba lanjut ke Safir?',
    'Hebat! {n} customer kamu sapa dengan sabar.',
    'Kerja kerasmu terbayar dengan badge Emas.',
    'Keren banget hari ini. Kamu juaranya!',
    'Wow, kamu luar biasa. {n} follow up sudah beres.',
    '{nama}, hari ini kamu benar-benar bersinar.',
  ],
  fu4: [
    'Wow, {n} customer! Kamu bintang tim hari ini.',
    'Badge Safir! Semangatmu luar biasa banget.',
    '{nama}, {n} follow up. Kamu di level lain hari ini!',
    'Bintang Tim resmi milik kamu. Keren banget!',
    '{n} customer sudah kamu sapa. Ini kerja yang luar biasa.',
    'Wah, sudah {n}! Energi kamu hari ini nggak habis-habis.',
    'Empat badge dalam sehari. Kamu bintangnya.',
    '{nama}, kamu lagi bersinar terang hari ini.',
    'Safir buat CS yang paling rajin hari ini. Selamat!',
    'Luar biasa! {n} follow up dan kamu masih jalan.',
    'Kamu sudah jauh melewati target. Bangga banget!',
    'Wow, {n}. Satu tim pasti terinspirasi sama kamu.',
    'Bintang Tim! Kerja kerasmu hari ini kelihatan banget.',
    '{nama}, {n} customer itu prestasi besar.',
    'Hebat banget. Sedikit lagi ke Legenda.',
    'Kamu sudah bikin {n} customer merasa diperhatikan.',
    'Safir di tangan. Tinggal {sisa} lagi ke Legenda.',
    'Wow! Hari ini kamu kerja kayak juara dunia.',
    '{nama}, semangatmu hari ini patut diacungi jempol.',
    'Empat badge, satu hari. Luar biasa!',
    'Kamu benar-benar bintang hari ini. Salut!',
    'Wah, {n} follow up. Customer kamu pasti senang.',
    'Kerja kamu hari ini jadi contoh buat semua.',
    'Bintang Tim, dan kamu pantas banget dapatnya.',
    '{nama}, {n}! Kamu bikin hari ini spesial.',
    'Luar biasa banget. Semangatmu nular ke semua orang.',
    'Safir buat kamu. Legenda sudah kelihatan.',
    'Kamu sudah sejauh ini. Hebat, hebat banget.',
    'Wow, {n} customer. Ini hari terbaikmu?',
    'Badge keempat hari ini. Kamu memang bintang.',
    '{nama}, kerja kamu hari ini luar biasa rapi.',
    'Sudah {n}, dan kamu masih semangat. Keren!',
    'Bintang Tim hari ini adalah kamu.',
    'Wah, luar biasa. {n} follow up dalam sehari!',
    'Kamu bikin target tim terasa dekat banget.',
    'Safir! Semangatmu hari ini benar-benar keren.',
    '{nama}, {n} customer. Tinggal sedikit lagi ke puncak.',
    'Hebat! Kamu sudah melewati {n}.',
    'Kerja kerasmu hari ini bikin bangga satu tim.',
    'Wow, empat badge. Kamu luar biasa!',
    'Bintang Tim, selamat! Kamu kerja dengan sepenuh hati.',
    '{nama}, hari ini kamu benar-benar on fire.',
    '{n} customer sudah kamu bantu. Itu banyak banget.',
    'Kamu luar biasa. Legenda tinggal {sisa} langkah lagi.',
    'Safir sudah aman. Mau coba sampai puncak?',
    'Wah, bintang kita lagi bersinar. {n} follow up!',
    'Keren banget, {nama}. Kamu di level Safir.',
    'Luar biasa! Customer kamu hari ini dilayani dengan baik.',
    'Hari ini kamu bikin angka keren sendiri. {n}!',
    'Bintang Tim! Semangat terus, kamu hebat.',
  ],
  fu5: [
    'Legenda! {n} customer hari ini, kamu luar biasa banget.',
    'Wow, {nama}! {n} follow up. Kamu legenda hari ini.',
    'Badge Kristal! Semua badge hari ini sudah kamu kumpulkan.',
    'Lima badge dalam sehari. Kamu benar-benar legenda.',
    '{n} customer sudah kamu sapa. Ini luar biasa!',
    '{nama}, kamu sampai di puncak hari ini. Selamat!',
    'Legenda! Semangatmu hari ini nggak ada lawannya.',
    'Wow, {n}! Satu tim pasti bangga punya kamu.',
    'Kamu sudah sampai level tertinggi. Hebat banget!',
    'Kristal buat CS paling luar biasa hari ini.',
    '{nama}, {n} follow up. Kamu bikin sejarah hari ini.',
    'Semua badge sudah kamu dapat. Waktunya bangga!',
    'Legenda hari ini adalah kamu. Selamat ya!',
    'Wow, luar biasa! {n} customer dalam sehari.',
    'Kamu sudah memberi segalanya hari ini. Salut banget.',
    '{nama}, kamu inspirasi buat satu tim. {n}!',
    'Puncak sudah kamu taklukkan. Keren banget!',
    'Badge Legenda, pantas banget buat kamu.',
    'Wow, {n} customer merasa diperhatikan hari ini berkat kamu.',
    'Kamu legenda! Istirahat sebentar, kamu pantas.',
    '{nama}, lima badge hari ini. Luar biasa!',
    'Legenda! Kerja kerasmu hari ini bikin semua kagum.',
    'Hari ini kamu tampil sempurna. {n} follow up!',
    'Kristal di tangan. Nggak ada badge yang tersisa!',
    'Wow, {nama}. Kamu benar-benar luar biasa hari ini.',
    'Semangatmu hari ini keren banget, level Legenda.',
    '{n}! Kamu bikin target tim terasa mudah.',
    'Kamu sudah di puncak. Bangga banget sama kamu!',
    'Legenda hari ini, dan semoga besok juga.',
    '{nama}, {n} customer. Ini hari yang nggak akan lupa.',
    'Luar biasa! Semua badge hari ini milik kamu.',
    'Wow, puncak! Kerja kamu hari ini top banget.',
    'Badge Kristal, selamat! Kamu kerja luar biasa.',
    'Kamu sudah melewati semua target hari ini. Hebat!',
    '{nama}, legenda! Customer kamu beruntung banget.',
    'Lima badge sudah kamu kumpulkan hari ini. Selamat!',
    'Wow, {n} follow up. Kamu bikin standar baru.',
    'Legenda! Semangatmu bikin satu tim ikut bersemangat.',
    'Kamu sudah sampai puncak. Nikmati momennya!',
    '{nama}, kerja kamu hari ini benar-benar legendaris.',
    'Kristal! Kamu layak dapat tepuk tangan dari semua.',
    'Wow, luar biasa banget. {n} customer sudah kamu bantu.',
    'Hari ini kamu legenda. Besok kita lihat lagi ya!',
    'Semua badge sudah terkumpul. Kamu juara sejati.',
    '{nama}, {n}! Kamu bikin bangga satu tim.',
    'Legenda! Ini hasil kerja keras kamu seharian.',
    'Wow, kamu sampai di level tertinggi hari ini.',
    'Puncak sudah kamu raih. Selamat, kamu hebat!',
    'Kristal buat kamu. Hari ini benar-benar hari kamu.',
    '{nama}, legenda hari ini. Terima kasih sudah kerja sekeras ini.',
  ],
  cl1: [
    '3 closing hari ini! Customer percaya sama kamu.',
    'Closing ketiga masuk. Mantap, {nama}!',
    'Wah, sudah 3 closing. Hari ini mulai panen.',
    'Tiga customer sudah order lewat kamu hari ini. Keren!',
    'Badge Closing pertama buat kamu. Lanjut cari yang keempat.',
    '{nama}, 3 closing sudah aman. Ritmenya enak nih.',
    'Closing nomor 3! Obrolanmu memang meyakinkan.',
    'Tiga orang sudah bilang iya hari ini. Mantap!',
    'Satu badge closing di tangan. Yang lima sudah dekat.',
    'Hari ini mulai berbuah. 3 closing!',
    'Keren, 3 closing. Customer suka cara kamu jelasin.',
    '{nama}, closing ketiga hari ini. Gas terus!',
    '3 closing sebelum hari selesai. Bagus banget.',
    'Customer ketiga sudah checkout. Lanjut yuk!',
    'Mantap, tiga closing. Tinggal {sisa} lagi ke badge berikutnya.',
  ],
  cl2: [
    '5 closing hari ini! Kamu lagi panen besar.',
    '{nama}, lima closing! Customer suka banget sama kamu.',
    'Badge 5 Closing resmi milik kamu. Keren!',
    'Wah, sudah 5 closing. Omzet hari ini naik gara-gara kamu.',
    'Lima customer sudah order lewat kamu. Hebat!',
    'Closing kelima masuk. Kamu jago banget jualan.',
    '{nama}, 5 closing dalam sehari itu luar biasa.',
    'Hari ini kamu bikin target omzet terasa dekat.',
    'Lima closing! Tinggal {sisa} lagi ke badge closing tertinggi.',
    'Kerja kerasmu hari ini kelihatan di omzet. 5 closing!',
    'Wih, 5 closing. Customer percaya penuh sama kamu.',
    'Badge closing kedua hari ini. Mantap jiwa.',
    '{nama}, lima orang sudah bilang iya hari ini. Keren!',
    'Panen hari ini lancar banget. 5 closing!',
    'Kamu lagi di jalur closing terbaik. Lanjut!',
  ],
  cl3: [
    '10 closing hari ini! Kamu luar biasa banget.',
    '{nama}, sepuluh closing! Ini hari terbaik kamu?',
    'Badge 10 Closing! Satu tim pasti kagum.',
    'Wah, 10 customer order lewat kamu hari ini. Hebat!',
    'Sepuluh closing dalam sehari. Kamu juara jualan.',
    '{nama}, 10 closing itu prestasi besar. Selamat!',
    'Closing kesepuluh masuk! Omzet hari ini milik kamu.',
    'Luar biasa! Sepuluh orang percaya sama rekomendasimu.',
    'Badge closing tertinggi sudah kamu raih. Keren banget!',
    'Wow, 10 closing. Kamu bikin standar baru hari ini.',
    '{nama}, hari ini kamu bukti kalau follow up itu berbuah.',
    'Sepuluh closing! Terima kasih sudah kerja sekeras ini.',
    'Kamu sampai di badge closing paling atas. Salut!',
    'Wow, panen raya. 10 closing hari ini!',
    '{nama}, sepuluh closing. Satu tim bangga sama kamu.',
  ],
  tuntas: [
    'Semua CP4 dan CP5 hari ini sudah kamu kerjakan. Tuntas!',
    '{nama}, tugas wajib hari ini beres semua. Mantap!',
    'CP4 dan CP5 bersih. Customer broadcast nggak ada yang terlewat.',
    'Tuntas! Semua customer CP4 dan CP5 sudah kamu hubungi.',
    'Daftar wajib hari ini kosong. Kerja rapi banget.',
    '{nama}, nggak ada CP4 atau CP5 yang tertinggal hari ini. Keren!',
    'Badge Tuntas buat kamu. Disiplinmu juara.',
    'Semua yang jatuh tempo hari ini sudah disapa. Mantap!',
    'CP4 dan CP5 selesai. Sekarang bebas follow up yang lain.',
    'Tuntas hari ini! Customer pasti senang di-follow up tepat waktu.',
    '{nama}, tugas wajib sudah beres. Tinggal cari closing.',
    'Bersih! Nggak ada follow up wajib yang menunggu.',
    'Kerja tepat waktu kayak gini yang bikin customer balik lagi.',
    'Badge Tuntas! Kamu memang bisa diandalkan.',
    'CP4 dan CP5 hari ini aman semua. Terima kasih!',
  ],
  week: [
    'Empat hari Emas minggu ini! Kamu konsisten banget.',
    '{nama}, badge Mingguan buat kamu. Satu minggu yang keren!',
    'Minggu ini kamu tampil hebat. Empat hari Emas!',
    'Badge Mingguan! Konsistensimu patut dicontoh.',
    '{nama}, empat hari di level Emas dalam seminggu. Salut!',
    'Satu minggu penuh semangat. Badge Mingguan resmi milik kamu.',
    'Konsisten itu susah, dan kamu berhasil. Badge Mingguan!',
    'Minggu ini milik kamu. Empat hari Emas!',
    '{nama}, minggu ini kamu luar biasa. Pertahankan ya!',
    'Badge Mingguan! Satu tim pasti lihat kerja kerasmu.',
  ],
  streak5: [
    '5 hari berturut-turut! Semangatmu nggak putus.',
    '{nama}, streak 5 hari. Konsisten banget!',
    'Lima hari beruntun dapat badge. Keren!',
    'Streak 5 hari! Jaga terus ya.',
    '{nama}, lima hari tanpa bolong. Mantap!',
    'Lima hari berturut-turut. Kebiasaan bagus sudah terbentuk.',
  ],
  streak10: [
    '10 hari berturut-turut! Kamu luar biasa konsisten.',
    '{nama}, streak 10 hari. Ini bukan kebetulan lagi.',
    'Sepuluh hari beruntun! Disiplinmu juara.',
    'Streak 10 hari! Satu tim pasti kagum.',
    '{nama}, sepuluh hari tanpa putus. Hebat banget!',
    'Sepuluh hari berturut-turut. Kamu memang bisa diandalkan.',
  ],
  streak20: [
    '20 hari berturut-turut! Kamu legenda konsistensi.',
    '{nama}, streak 20 hari. Luar biasa!',
    'Dua puluh hari beruntun! Ini prestasi besar.',
    'Streak 20 hari! Terima kasih sudah sekonsisten ini.',
    '{nama}, dua puluh hari tanpa putus. Satu tim bangga!',
    'Dua puluh hari berturut-turut. Kamu inspirasi buat semua.',
  ],
  pagi: [
    'Badge rahasia: Closing Pagi! Sudah closing sebelum jam 10.',
    '{nama}, closing sebelum jam 10. Pagi kamu produktif banget!',
    'Rahasia terbuka: Closing Pagi. Hari ini mulai dengan omzet!',
    'Closing pagi-pagi! Kopi pun belum dingin.',
    '{nama}, belum jam 10 sudah closing. Keren!',
    'Badge rahasia Closing Pagi buat kamu. Awal hari yang manis.',
  ],
  winback: [
    'Badge rahasia: Comeback Customer! Customer winback closing lagi.',
    '{nama}, customer lama balik order lewat kamu. Keren banget!',
    'Rahasia terbuka: customer yang lama hilang sekarang closing lagi.',
    'Winback berhasil! Customer lama percaya lagi sama kamu.',
    '{nama}, kamu berhasil bawa customer lama pulang. Hebat!',
    'Badge rahasia Comeback Customer. Ini closing yang paling susah, dan kamu bisa.',
  ],
  comeback: [
    'Badge rahasia: Bangkit! Hari ini dua kali lipat dari kemarin.',
    '{nama}, hari ini kamu ngebut dua kali lipat. Keren!',
    'Rahasia terbuka: Bangkit. Kemarin pelan, hari ini kencang!',
    'Dua kali lipat dari kemarin. Semangatmu balik penuh!',
    '{nama}, comeback yang keren. Hari ini jauh lebih tinggi.',
    'Badge rahasia Bangkit buat kamu. Begini caranya balas hari kemarin.',
  ]
}

export interface MessageVars { n: number, nama: string, sisa?: number | null }

/** Fills the placeholders. "CS Dilla" becomes "Dilla"; no name drops the "{nama}, " lead-in. */
export function fillMessage(template: string, vars: MessageVars): string {
  const first = vars.nama.trim().replace(/^cs\s+/i, '').split(/\s+/)[0] ?? ''
  let s = template.replace(/\{n\}/g, String(vars.n)).replace(/\{sisa\}/g, String(vars.sisa ?? ''))
  if (first) return s.replace(/\{nama\}/g, first)
  s = s.replace(/^\{nama\},\s*/, '').replace(/\{nama\}\s*/g, '')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/**
 * A message index for `code` that is not in `recent` (indexes used lately, newest first). Falls back
 * to the oldest used one when all were used. `random` is injectable for the tests.
 */
export function pickMessageIndex(code: BadgeCode, recent: number[], random: () => number = Math.random): number {
  const total = BADGE_MESSAGES[code].length
  const used = new Set(recent)
  const free = Array.from({ length: total }, (_, i) => i).filter(i => !used.has(i))
  if (free.length > 0) return free[Math.floor(random() * free.length)]
  return recent[recent.length - 1] ?? 0
}
