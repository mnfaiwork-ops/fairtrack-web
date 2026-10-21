// "Latest wins" bookkeeping for BTYD refreshes: an import during training issues a new ticket, and
// the stale run stops at its next check instead of writing over the newer one.
export class Superseded extends Error {
  constructor() {
    super('BTYD refresh superseded by a newer one')
    this.name = 'Superseded'
  }
}

export function createLatestOnly(): { next(): number, isCurrent(t: number): boolean, check(t: number): void } {
  let latest = 0
  return {
    next: () => ++latest,
    isCurrent: t => t === latest,
    check: t => { if (t !== latest) throw new Superseded() },
  }
}
