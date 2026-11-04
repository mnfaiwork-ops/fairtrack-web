/**
 * A tiny module-level store factory for work-in-progress UI state that must survive
 * navigation. Pages are route components (`AppShell.tsx` renders one `<Routes>` child at a
 * time) and POS renders only its active tab, so a page's `useState` is destroyed the moment
 * the user switches away and back. Storing the state at module level — same idiom as
 * `notificationStore.ts` and `importStatus.ts` — keeps it alive for the life of the app.
 *
 * Deliberately in-memory: state is lost on app restart, which is what these drafts want
 * (a half-typed cart or bundle is not worth persisting, and stale drafts are worse than none).
 *
 * Usage:
 *   type State = { items: string[] }
 *   export const cartStore = createModuleStore<State>({ items: [] })
 *   // in a component:
 *   const state = useSyncExternalStore(cartStore.subscribe, cartStore.get)
 *   // to mutate:
 *   cartStore.set({ items: [...] })
 *   cartStore.update(prev => ({ ...prev, items: [] }))
 */
export interface ModuleStore<T> {
  /** Current value. Stable reference between mutations (see `update`). */
  get: () => T
  /** Replace the value. Alias kept for symmetry with `get`. */
  set: (next: T) => void
  /** Functional update — use this for anything derived from the previous value. */
  update: (updater: (prev: T) => T) => void
  /** Subscribe to changes; returns an unsubscribe function. */
  subscribe: (cb: () => void) => () => void
  /** Reset to the initial value (call on logout if a draft must not follow the next user). */
  reset: () => void
}

export function createModuleStore<T>(initial: T): ModuleStore<T> {
  const initialRef = { value: initial }
  let state = initial
  const listeners = new Set<() => void>()

  function emit() {
    listeners.forEach(l => l())
  }

  return {
    get: () => state,
    set: (next: T) => {
      if (Object.is(next, state)) return
      state = next
      emit()
    },
    update: (updater: (prev: T) => T) => {
      const next = updater(state)
      if (Object.is(next, state)) return
      state = next
      emit()
    },
    subscribe: (cb: () => void) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    reset: () => {
      if (Object.is(initialRef.value, state)) return
      state = initialRef.value
      emit()
    },
  }
}
