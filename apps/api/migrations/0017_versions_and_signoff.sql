-- Recoverable snapshots of project files, and customer sign-off of an exact version.
CREATE TABLE deliverable_versions (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, reason TEXT NOT NULL, files TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX deliverable_versions_project ON deliverable_versions(project_id, created_at);
CREATE TABLE customer_signoffs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, files_hash TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(project_id, files_hash));
