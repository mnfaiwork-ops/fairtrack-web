// Registers tsResolverHook.mjs so `node --test` can resolve the app's extensionless relative
// imports. Usage (from the repo root):
//
//   node --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//     --import ./src/lib/test-support/tsResolverRegister.mjs \
//     src/lib/conversionFunnelQueries.test.mjs
//
// See tsResolverHook.mjs for why this indirection is needed.
import { register } from 'node:module'

register(new URL('./tsResolverHook.mjs', import.meta.url))
