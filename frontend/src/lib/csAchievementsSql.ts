// Schema for the CS badge tables merged from FT CS DB files (see csAchievements.ts). Kept apart so
// db.ts can import it without pulling db.ts back in.

export const LEAD_CS_ACHIEVEMENTS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS cs_achievements (
  cs_name TEXT NOT NULL,
  day TEXT NOT NULL,
  code TEXT NOT NULL,
  count INTEGER NOT NULL,
  reached_at TEXT,
  PRIMARY KEY (cs_name, day, code)
)`

export const LEAD_CS_ACHIEVEMENT_TARGETS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS cs_achievement_targets (
  cs_name TEXT NOT NULL,
  day TEXT NOT NULL,
  targets TEXT NOT NULL,
  basis TEXT,
  median REAL,
  record INTEGER,
  PRIMARY KEY (cs_name, day)
)`
