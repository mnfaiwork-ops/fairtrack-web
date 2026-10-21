// Node ESM resolver hook so `node --test` can import the REAL SQL constants straight out of
// conversionFunnelQueries.ts instead of a copy of them.
//
// Why this exists: the source files use extensionless relative imports (`import { getDB } from
// './db'`), which is what Vite and `moduleResolution: "bundler"` expect. Plain Node ESM refuses
// those — it wants a full path with the extension — so importing conversionFunnelQueries.ts
// directly dies with ERR_MODULE_NOT_FOUND on './db' before any test can run.
//
// The plan's whole point is that the test must exercise the real SQL (a copied string can drift
// out of sync and silently stop locking the definition). The alternatives were worse:
//   - copying the SQL into the test  → exactly the drift this plan exists to remove;
//   - rewriting the source's imports to add `.ts` extensions → a production edit far beyond the
//     two `export` keywords this task is allowed, touching files the change has no reason to touch.
// A resolver hook fixes it at the Node-ESM boundary only, with zero production changes.
//
// Registered by tsResolverRegister.mjs via `--import`.
export async function resolve(specifier, context, nextResolve) {
  // Leave node: builtins, bare package specifiers ('node:sqlite', '@tauri-apps/...') and anything
  // already carrying an extension alone — only extensionless RELATIVE paths need the retry.
  if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
    for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
      try {
        return await nextResolve(specifier + ext, context)
      } catch {
        // Try the next candidate; if none resolve, fall through and let Node raise its own error.
      }
    }
  }
  return nextResolve(specifier, context)
}
