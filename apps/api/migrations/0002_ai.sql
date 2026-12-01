-- Free AI writing (Cloudflare Workers AI). ai_polished: 0 = proposal not yet offered to the AI writer.
ALTER TABLE leads ADD COLUMN ai_polished INTEGER NOT NULL DEFAULT 0;
INSERT INTO settings (key, value) VALUES ('ai_enabled', '1');
