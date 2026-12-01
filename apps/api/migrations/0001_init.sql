-- Fox Digital AI schema. Money columns are integer pence. Timestamps are ISO-8601 UTC.
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner', failed_logins INTEGER NOT NULL DEFAULT 0, locked_until TEXT, created_at TEXT NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE leads (id TEXT PRIMARY KEY, business_name TEXT NOT NULL, contact_name TEXT, email TEXT, service_type TEXT NOT NULL DEFAULT 'other', source TEXT NOT NULL DEFAULT 'intake', intake TEXT NOT NULL DEFAULT '{}', notes TEXT, score INTEGER, proposal TEXT, stage TEXT NOT NULL DEFAULT 'new', status_token_hash TEXT UNIQUE, ip_hash TEXT, customer_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_leads_stage ON leads(stage, score);
CREATE INDEX idx_leads_ip ON leads(ip_hash, created_at);
CREATE TABLE lead_interactions (id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE, kind TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE customers (id TEXT PRIMARY KEY, lead_id TEXT UNIQUE REFERENCES leads(id), business_name TEXT NOT NULL, contact_name TEXT, email TEXT, created_at TEXT NOT NULL);

CREATE TABLE quotes (id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE, items TEXT NOT NULL, total INTEGER NOT NULL, deposit INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_quotes_lead ON quotes(lead_id);

CREATE TABLE projects (id TEXT PRIMARY KEY, lead_id TEXT NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE, customer_id TEXT REFERENCES customers(id), type TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', qa_report TEXT, guild_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX idx_projects_status ON projects(status);
CREATE TABLE deliverables (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, path TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(project_id, path));
CREATE TABLE website_deployments (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, url TEXT NOT NULL, host TEXT, created_at TEXT NOT NULL);

CREATE TABLE invoices (id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL REFERENCES projects(id), customer_id TEXT REFERENCES customers(id), kind TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), status TEXT NOT NULL DEFAULT 'draft', issued_at TEXT, due_at TEXT, created_at TEXT NOT NULL, UNIQUE(project_id, kind));
CREATE TABLE payments (id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES invoices(id), amount INTEGER NOT NULL, method TEXT NOT NULL, reference TEXT, created_at TEXT NOT NULL);
CREATE INDEX idx_payments_invoice ON payments(invoice_id);
CREATE TABLE expenses (id TEXT PRIMARY KEY, description TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);

CREATE TABLE marketing_content (id TEXT PRIMARY KEY, channel TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL, posted_at TEXT);
CREATE TABLE agents (code TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, last_run_at TEXT, last_result TEXT);
CREATE TABLE agent_tasks (id TEXT PRIMARY KEY, agent_code TEXT NOT NULL, summary TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX idx_tasks_created ON agent_tasks(created_at);
CREATE TABLE approvals (id TEXT PRIMARY KEY, type TEXT NOT NULL, ref_id TEXT NOT NULL, title TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, decided_at TEXT);
CREATE UNIQUE INDEX idx_approvals_open ON approvals(type, ref_id) WHERE status = 'pending';
CREATE TABLE conversations (id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE, subject TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL);
CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, direction TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE audit_logs (id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL);
CREATE INDEX idx_audit_created ON audit_logs(created_at);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE services (code TEXT PRIMARY KEY, name TEXT NOT NULL, min_pence INTEGER NOT NULL, max_pence INTEGER NOT NULL, monthly INTEGER NOT NULL DEFAULT 0);

INSERT INTO agents (code, name) VALUES ('marketing','Marketing'),('sales','Sales'),('website','Website Development'),('discord','Discord'),('support','Support'),('finance','Finance'),('qa','QA'),('runner','Autonomous runner'),('ads','Ads (free channels)'),('builder','Deliverables builder');
INSERT INTO settings (key, value) VALUES ('emergency_stop','0'),('hot_score','70'),('business_name','Fox Digital'),('legal_name',''),('business_address',''),('contact_email',''),('bank_account_name',''),('bank_sort_code',''),('bank_account_number',''),('stripe_link',''),('paypal_note','PayPal available on request'),('site_url','');
