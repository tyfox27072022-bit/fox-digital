// File snapshots and the version fingerprint a customer signs off.
import { q, all, one, uid, now, sha256 } from './lib.js';

const KEEP = 10;
const PUBLIC_FILE = /\.(html|css|js|svg|png|jpe?g|webp|ico|xml)$/i;
// Only website assets are ever served. Briefs, checklists and access notes stay private.
export const isPublicSiteFile = (path) => PUBLIC_FILE.test(path) || path === 'robots.txt';

export const projectFiles = (env, projectId) => all(env, 'SELECT path,content FROM deliverables WHERE project_id=? ORDER BY path', projectId);

export const filesHash = (files) => sha256(JSON.stringify(files.filter((f) => isPublicSiteFile(f.path))
  .map((f) => [f.path, f.content]).sort((a, b) => (a[0] < b[0] ? -1 : 1))));

export const snapshotStmts = (env, projectId, reason, files, claimToken = null) => [
  claimToken
    ? q(env, `INSERT INTO deliverable_versions (id,project_id,reason,files,created_at)
      SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM projects WHERE id=? AND build_claim_token=?)`,
    uid(), projectId, reason, JSON.stringify(files.map(({ path, content }) => ({ path, content }))), now(), projectId, claimToken)
    : q(env, 'INSERT INTO deliverable_versions (id,project_id,reason,files,created_at) VALUES (?,?,?,?,?)', uid(), projectId, reason, JSON.stringify(files.map(({ path, content }) => ({ path, content }))), now()),
  claimToken
    ? q(env, `DELETE FROM deliverable_versions WHERE project_id=?1 AND id NOT IN
      (SELECT id FROM deliverable_versions WHERE project_id=?1 ORDER BY created_at DESC, rowid DESC LIMIT ${KEEP})
      AND EXISTS (SELECT 1 FROM projects WHERE id=?1 AND build_claim_token=?2)`, projectId, claimToken)
    : q(env, `DELETE FROM deliverable_versions WHERE project_id=?1 AND id NOT IN
      (SELECT id FROM deliverable_versions WHERE project_id=?1 ORDER BY created_at DESC, rowid DESC LIMIT ${KEEP})`, projectId),
];

export const hasSignoff = async (env, projectId) => !!(await one(env, 'SELECT 1 AS x FROM customer_signoffs WHERE project_id=? AND files_hash=?', projectId, await filesHash(await projectFiles(env, projectId))));
