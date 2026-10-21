// Kirimdev's API has no campaign endpoint yet, so a blast is recognised by its template body.
// Pure functions only: the sync engine feeds them rows, and the test suite can import them without Tauri.

const SHINGLE_WORDS = 6
const MIN_SHINGLES = 5
// CS often type the customer's name into a copied template, and templates get edited after sending,
// so a message only has to carry half of the template's 6-word runs rather than the exact text.
const MIN_SHARE = 0.5

export function normalizeForMatch(text: string | null): string {
  return (text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function shinglesOf(normalized: string): string[] {
  const words = normalized.split(' ').filter(Boolean)
  const out: string[] = []
  for (let i = 0; i + SHINGLE_WORDS <= words.length; i++) out.push(words.slice(i, i + SHINGLE_WORDS).join(' '))
  return out
}

/** Distinct 6-word runs of a template, never spanning a `{{…}}` placeholder. Empty when too short to tell apart. */
export function templateShingles(content: string | null): string[] {
  const set = new Set((content ?? '').split(/\{\{[^}]*\}\}/).flatMap(seg => shinglesOf(normalizeForMatch(seg))))
  return set.size >= MIN_SHINGLES ? [...set] : []
}

/** Change-detection signature stored with the template; equal signatures mean equal matching. */
export function templateMatchKey(content: string | null): string | null {
  const shingles = templateShingles(content)
  return shingles.length > 0 ? normalizeForMatch(content) : null
}

export interface MatchableTemplate { name: string, shingles: string[] }

/** The template whose runs the message carries most, if that share reaches the threshold. */
export function matchTemplate(content: string | null, templates: MatchableTemplate[]): string | null {
  const text = normalizeForMatch(content)
  if (!text) return null
  const present = new Set(shinglesOf(text))
  let best: { name: string, share: number } | null = null
  for (const t of templates) {
    if (t.shingles.length === 0) continue
    const share = t.shingles.filter(s => present.has(s)).length / t.shingles.length
    if (share >= MIN_SHARE && (!best || share > best.share)) best = { name: t.name, share }
  }
  return best?.name ?? null
}
