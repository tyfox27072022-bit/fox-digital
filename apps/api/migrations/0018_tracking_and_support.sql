ALTER TABLE projects ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE projects ADD COLUMN due_date TEXT;
ALTER TABLE projects ADD COLUMN next_action TEXT;
CREATE TABLE support_requests (id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, closed_at TEXT);
CREATE INDEX support_requests_lead ON support_requests(lead_id, created_at);
