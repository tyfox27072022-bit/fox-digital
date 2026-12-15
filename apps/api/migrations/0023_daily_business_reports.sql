-- Immutable daily snapshots are deduplicated by UTC date; reports contain aggregates only.
CREATE TABLE daily_business_reports (
  report_date TEXT PRIMARY KEY,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
