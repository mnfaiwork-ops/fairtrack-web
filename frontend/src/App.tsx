import { useEffect, useState } from 'react'
import { HashRouter, Route, Routes } from 'react-router-dom'
import { invoke } from '@tauri-apps/api/core'
import { initDB, isLoggedIn, backfillBrand, backfillCsMappingBrand, backfillImportBatchBrand, setConfig } from './lib/db'
import { redetectOrderBrands, reclassifyOrderCsSplit, type CsSplitRewrite } from './lib/parser'
import { backfillMissingSchedules } from './lib/schedule'
import { ensureCltvSchema } from './lib/cltvEngine'
import { seedCsTargetsOnce } from './lib/gmvTargets'
import { ensureBtydSchema } from './lib/btyd/btydEngine'
import { loadActiveBrand } from './lib/brandStore'
import { toLocalDateTimeString } from './lib/kpiDateUtils'
import Login from './pages/Login'
import SelectWorkspace from './pages/SelectWorkspace'
import AppShell from './components/AppShell'
import fairtrackIcon from './assets/fairtrack.svg'

type AppState = 'loading' | 'login' | 'workspace' | 'app'

const SPLASH_MIN_MS = 700

async function closeSplashscreen(startedAt: number) {
  const alreadyClosed = sessionStorage.getItem('splashClosed') === '1'
  if (!alreadyClosed) {
    const elapsed = performance.now() - startedAt
    if (elapsed < SPLASH_MIN_MS) {
      await new Promise(resolve => setTimeout(resolve, SPLASH_MIN_MS - elapsed))
    }
  }
  try {
    await invoke('close_splashscreen')
  } catch (err) {
    console.error('close_splashscreen invoke failed — main window may still be hidden', err)
  }
  sessionStorage.setItem('splashClosed', '1')
}

// Every row reclassifyOrderCsSplit() writes is a revenue attribution moving between cs_new_name and
// cs_retention_name (the latter is the revenue scope, see orderScopeSql.ts), so the pass has to leave
// a trace the user can be walked through over the phone. console.info does not: there is no
// tauri-plugin-log and no devtools in the shipped AppImage, so that output goes to a console nobody
// can open. app_config is the table the app already keeps its settings and backfill flags in, and
// Pengaturan > Backup can hand the whole DB over for inspection.
//
// Only a non-empty pass is recorded: overwriting the row on every quiet launch would erase the last
// pass that actually changed something, which is precisely the one worth reading.
const CS_SPLIT_AUDIT_KEY = 'cs_split_last_rewrite'

async function recordCsSplitRewrite(result: CsSplitRewrite): Promise<void> {
  if (result.total === 0) return
  console.info(`[startup] reclassified CS split on ${result.total} orders`, result.moves)
  try {
    await setConfig(CS_SPLIT_AUDIT_KEY, JSON.stringify({
      at: toLocalDateTimeString(new Date()),
      rewritten: result.total,
      moves: result.moves,
    }))
  } catch (err) {
    // Losing the audit row must never stop the app from starting.
    console.error('failed to record CS split rewrite', err)
  }
}

export default function App() {
  const [state, setState] = useState<AppState>('loading')
  const [error, setError] = useState<string | null>(null)

  async function afterLogin() {
    setState((await loadActiveBrand()) ? 'app' : 'workspace')
  }

  useEffect(() => {
    const startedAt = performance.now()
    initDB()
      .then(async () => {
        await redetectOrderBrands()
        // Orders just got corrected — re-sync customers.brand off them too, since the copy
        // that ran inside initDB() used the stale (pre-correction) order brands.
        await backfillBrand()
        // Stamp any null-brand mapping BEFORE the roster is read below: loadRetentionRoster() skips
        // a mapping with no brand, so a row left unstamped would keep its retention CS off the
        // roster for this whole launch. It reads orders.cs_new_name, so it has to run after the
        // brand corrections above.
        await backfillCsMappingBrand()
        // The CS new/retention split is computed at parse time from the row's brand, so it has to
        // be recomputed now that brands are settled — and re-applied against the current roster.
        // This runs AFTER backfillBrand(), not before: reclassifyOrderCsSplit() skips rows with a
        // null brand, so a row that backfillBrand() has just given a brand would otherwise keep a
        // split computed while it had none until the NEXT launch.
        await recordCsSplitRewrite(await reclassifyOrderCsSplit())
        await backfillImportBatchBrand()
        await backfillMissingSchedules()
        // Creates sku_prices / customer_cltv on first launch of this version and seeds prices. The
        // (slow) CLTV computation itself runs later, in the background, from AppShell.
        try {
          await ensureCltvSchema()
          await ensureBtydSchema()
        } catch (e) {
          console.error('CLTV schema setup failed', e)
        }
        try {
          await seedCsTargetsOnce()
        } catch (e) {
          console.error('CS target seed failed', e)
        }
        const nextState = (await isLoggedIn()) ? null : 'login'
        if (nextState === 'login') {
          setState('login')
        } else {
          await afterLogin()
        }
        await closeSplashscreen(startedAt)
      })
      .catch(async err => {
        console.error(err)
        setError(String(err))
        await closeSplashscreen(startedAt)
      })
  }, [])

  if (error) return (
    <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center', padding: 32, background: 'var(--color-bg)' }}>
      <div style={{ textAlign: 'center' }}>
        <p style={{ color: 'var(--color-danger)', fontWeight: 600, marginBottom: 12 }}>Gagal memuat: {error}</p>
        <button onClick={() => window.location.reload()} style={{
          padding: '10px 20px', borderRadius: 10, border: 'none', background: 'var(--color-primary)',
          color: '#fff', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
        }}>Coba lagi</button>
      </div>
    </div>
  )

  if (state === 'loading') return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, height: '100vh', alignItems: 'center', justifyContent: 'center', background: 'var(--color-bg)' }}>
      <img src={fairtrackIcon} alt="" width={44} height={44} className="splash-logo" />
      <div style={{ color: 'var(--color-text-secondary)', fontSize: 13 }}>Memuat FairTrack Lead...</div>
    </div>
  )

  if (state === 'login') return <Login onLogin={afterLogin} />

  if (state === 'workspace') return <SelectWorkspace onSelected={() => setState('app')} />

  return (
    <HashRouter>
      <Routes>
        <Route path="/*" element={<AppShell onLogout={() => setState('login')} onSwitchWorkspace={() => setState('workspace')} />} />
      </Routes>
    </HashRouter>
  )
}
