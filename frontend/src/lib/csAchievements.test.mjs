// Run: npx -y node@22 --test --experimental-strip-types --disable-warning=ExperimentalWarning \
//   --import ./src/lib/test-support/tsResolverRegister.mjs src/lib/csAchievements.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { summarizeWeek, buildHallOfFameText, weekStart } from './csAchievements.ts'
import { LEAD_CS_ACHIEVEMENTS_SCHEMA_SQL, LEAD_CS_ACHIEVEMENT_TARGETS_SCHEMA_SQL } from './csAchievementsSql.ts'

const r = (cs_name, day, code, count = 0) => ({ cs_name, day, code, count })

test('weekly points use the highest follow-up badge per day; Most Improved is the biggest rise', () => {
  const rows = [
    // last week (26 Oct): Sefti 1 day Perunggu, Agita 3 days Kristal
    r('CS Sefti', '2026-10-27', 'fu1'),
    r('Agita', '2026-10-27', 'fu1'), r('Agita', '2026-10-27', 'fu5'), r('Agita', '2026-10-28', 'fu5'), r('Agita', '2026-10-29', 'fu5'),
    // this week (2 Nov): Sefti Emas twice + Perak, Agita Kristal once
    r('CS Sefti', '2026-11-02', 'fu1'), r('CS Sefti', '2026-11-02', 'fu2'), r('CS Sefti', '2026-11-02', 'fu3'),
    r('CS Sefti', '2026-11-03', 'fu3'), r('CS Sefti', '2026-11-04', 'fu2'), r('CS Sefti', '2026-11-04', 'cl3', 11),
    r('Agita', '2026-11-02', 'fu5'), r('Agita', '2026-11-03', 'week'),
    r('Old', '2026-10-01', 'fu5'), // outside both weeks
  ]
  const w = summarizeWeek(rows, '2026-11-02')
  const sefti = w.rows.find(x => x.cs === 'CS Sefti')
  assert.deepEqual([sefti.points, sefti.prevPoints, sefti.goldDays, sefti.bestClosing], [8, 1, 2, 11])
  const agita = w.rows.find(x => x.cs === 'Agita')
  assert.deepEqual([agita.points, agita.prevPoints], [5, 15])
  assert.equal(w.mostImproved.cs, 'CS Sefti')
  assert.equal(w.rows.some(x => x.cs === 'Old'), false)
  assert.equal(weekStart('2026-11-08'), '2026-11-02')

  const text = buildHallOfFameText(w)
  assert.match(text, /^Hall of Fame tim CS, 2 Nov sampai 7 Nov 2026/)
  assert.match(text, /Most Improved: Sefti, naik 7 poin/)
  assert.match(text, /Emas terbanyak: Sefti \(2 hari\), Agita \(1 hari\)/)
  assert.match(text, /Pecah rekor \(Kristal\): Agita/)
  assert.match(text, /10 closing dalam sehari: Sefti/)
  assert.match(text, /Badge Mingguan: Agita/)
  assert.doesNotMatch(text, /[—–]/)
})

test('an empty week says so', () => {
  assert.match(buildHallOfFameText(summarizeWeek([], '2026-11-02')), /Belum ada badge/)
})

test('Lead badge tables accept a re-import of the same CS day (replace, not duplicate)', () => {
  const d = new DatabaseSync(':memory:')
  d.exec(LEAD_CS_ACHIEVEMENTS_SCHEMA_SQL); d.exec(LEAD_CS_ACHIEVEMENT_TARGETS_SCHEMA_SQL)
  const ins = d.prepare('INSERT OR REPLACE INTO cs_achievements (cs_name, day, code, count, reached_at) VALUES (?,?,?,?,?)')
  ins.run('Agita', '2026-11-02', 'fu1', 82, null); ins.run('Agita', '2026-11-02', 'fu1', 90, null); ins.run('Dwi', '2026-11-02', 'fu1', 39, null)
  assert.equal(d.prepare('SELECT COUNT(*) n FROM cs_achievements').get().n, 2)
  assert.equal(d.prepare(`SELECT count FROM cs_achievements WHERE cs_name='Agita'`).get().count, 90)
})
