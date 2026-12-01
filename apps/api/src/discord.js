// Live provisioning through the OFFICIAL Discord Bot API only. Never user tokens, never self-bots.
// Idempotent: existing roles/channels (matched by name) are skipped. Run again if "remaining" > 0.
import { addDays, auditStmt, fail, hmacSha256, now, one, q, randomToken, run, uid } from './lib.js';
import { discordPlan } from './builders.js';
import { parseLead } from './agents.js';
import { resendReady, sendResendEmail } from './resend.js';

const API = 'https://discord.com/api/v10';
const VIEW = 1n << 10n, SEND = 1n << 11n;
const MAX_CREATES = 20; // stays well under the subrequest limit

export async function provision(env, guildId, plan) {
  if (!env.DISCORD_BOT_TOKEN) fail(409, 'DISCORD_BOT_TOKEN secret is not set. Use the written plan, or see docs/DISCORD.md.');
  if (!/^\d{17,20}$/.test(guildId || '')) fail(400, 'Enter a valid Discord server (guild) ID');
  const call = async (method, path, body) => {
    const res = await (env.fetch || fetch)(API + path, { method, headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    if (res.status === 429) fail(429, 'Discord rate limit reached. Wait a minute and run again.');
    if (!res.ok) fail(502, `Discord refused the request (HTTP ${res.status}). Check the bot is in the server with Manage Roles and Manage Channels.`);
    return res.json();
  };
  const roles = await call('GET', `/guilds/${guildId}/roles`);
  const channels = await call('GET', `/guilds/${guildId}/channels`);
  const created = [];
  let remaining = 0;
  const create = async (kind, body) => {
    if (created.length >= MAX_CREATES) { remaining++; return null; }
    const out = await call('POST', `/guilds/${guildId}/${kind}`, body);
    created.push(body.name);
    return out;
  };
  const roleIds = {};
  for (const r of plan.roles) {
    const found = roles.find((x) => x.name === r.name) || (await create('roles', { name: r.name, color: r.color, permissions: '0' }));
    roleIds[r.name] = found?.id;
  }
  const everyone = guildId; // the @everyone role id equals the guild id
  for (const cat of plan.categories) {
    const overwrites = cat.staffOnly ? [{ id: everyone, type: 0, deny: String(VIEW) }, { id: roleIds.Staff, type: 0, allow: String(VIEW) }] : [];
    const parent = channels.find((x) => x.type === 4 && x.name === cat.name) || (await create('channels', { name: cat.name, type: 4, permission_overwrites: overwrites }));
    if (!parent) { remaining += cat.channels.length; continue; }
    for (const ch of cat.channels) {
      const type = ch.voice ? 2 : 0;
      if (channels.some((x) => x.type === type && x.parent_id === parent.id && x.name.toLowerCase() === ch.name.toLowerCase())) continue;
      const own = ch.readOnly ? [{ id: everyone, type: 0, deny: String(SEND) }, { id: roleIds.Staff, type: 0, allow: String(SEND) }] : overwrites;
      await create('channels', { name: ch.name, type, parent_id: parent.id, permission_overwrites: own });
    }
  }
  return { created, remaining };
}

const encoder = new TextEncoder();
const hexBytes = (hex) => new Uint8Array((hex.match(/../g) || []).map((pair) => parseInt(pair, 16)));
const BOT_PERMISSIONS = 268438544; // manage roles/channels, view and send messages
const issueReady = (env) => Boolean(env.DISCORD_BOT_TOKEN && env.AUTH_PEPPER?.length >= 32 && /^\d{17,20}$/.test(env.DISCORD_APPLICATION_ID || '') && /^[a-f0-9]{64}$/i.test(env.DISCORD_PUBLIC_KEY || ''));

export async function verifyDiscordSignature(rawBody, signatureHex, timestamp, publicKeyHex, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!/^[a-f0-9]{128}$/i.test(signatureHex || '') || !/^[a-f0-9]{64}$/i.test(publicKeyHex || '') || !/^\d{10,13}$/.test(timestamp || '')) return false;
  const time = Number(timestamp);
  const seconds = time > 10_000_000_000 ? Math.floor(time / 1000) : time;
  if (!Number.isSafeInteger(seconds) || Math.abs(nowSeconds - seconds) > 300) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexBytes(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hexBytes(signatureHex), encoder.encode(timestamp + rawBody));
  } catch { return false; }
}

async function eligibleDiscordProject(env, invoiceId) {
  const project = await one(env, `SELECT p.id,p.type,p.status,l.email,l.business_name
    FROM invoices i JOIN projects p ON p.id=i.project_id JOIN leads l ON l.id=p.lead_id WHERE i.id=?`, invoiceId);
  if (!project || project.type !== 'discord' || project.status !== 'delivered') return null;
  const paid = await one(env, `SELECT COUNT(*) AS total,
      SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) AS paid,
      SUM(CASE WHEN kind='final' AND status='paid' THEN 1 ELSE 0 END) AS final_paid
    FROM invoices WHERE project_id=?`, project.id);
  if (!paid?.total || paid.paid !== paid.total || !paid.final_paid) return null;
  return project;
}

async function sendOrderKeyEmail(env, project, key, id) {
  if (!resendReady(env) || !project.email || !issueReady(env)) return 'not_configured';
  const link = 'https://discord.com/oauth2/authorize?client_id=' + encodeURIComponent(env.DISCORD_APPLICATION_ID) + '&scope=bot%20applications.commands&permissions=' + BOT_PERMISSIONS;
  try {
    await sendResendEmail(env, {
      to: [project.email],
      subject: 'Your Fox Digital Discord setup order key',
      text: 'Your Discord setup order is paid. Add the Fox Digital bot to your server: ' + link + '\n\nIn your server, a server owner or administrator can run /foxsetup with this one-time order key: ' + key + '\n\nThe key expires in 30 days and works for one server. Never post it in a public channel. If it expires, contact Fox Digital.',
      html: '<p>Your Discord setup order is paid.</p><p><a href="' + link + '">Add the Fox Digital bot to your server</a>.</p><p>In your server, a server owner or administrator can run <code>/foxsetup</code> with this one-time order key:</p><p style="font:700 1.25rem monospace;overflow-wrap:anywhere">' + key + '</p><p>The key expires in 30 days and works for one server. Never post it in a public channel. If it expires, contact Fox Digital.</p>',
      idempotencyKey: 'discord-order-key/' + id,
    });
    return 'sent';
  } catch { return 'failed'; }
}

async function issueKey(env, project, { rotate = false, actor = 'stripe' } = {}) {
  if (!issueReady(env)) fail(409, 'Discord bot, application ID and public key must be configured first');
  if (!env.AUTH_PEPPER || env.AUTH_PEPPER.length < 32) fail(503, 'Order-key security is not configured');
  const active = await one(env, 'SELECT * FROM discord_order_keys WHERE project_id=? AND consumed_at IS NULL AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1', project.id);
  if (active && active.expires_at > now() && !rotate) return { existing: true, emailStatus: active.email_status };
  const createdAt = now();
  const id = uid();
  const key = randomToken(24);
  const keyHash = await hmacSha256(env.AUTH_PEPPER, 'discord-order-key:' + key);
  await env.DB.batch([
    q(env, 'UPDATE discord_order_keys SET revoked_at=? WHERE project_id=? AND consumed_at IS NULL AND revoked_at IS NULL', createdAt, project.id),
    q(env, 'INSERT INTO discord_order_keys (id,project_id,key_hash,created_at,expires_at,email_status) VALUES (?,?,?,?,?,?)', id, project.id, keyHash, createdAt, addDays(30), 'pending'),
    auditStmt(env, actor, 'discord.order_key_issued', project.id),
  ]);
  const emailStatus = await sendOrderKeyEmail(env, project, key, id);
  await run(env, 'UPDATE discord_order_keys SET email_status=? WHERE id=?', emailStatus, id);
  return { key, emailStatus, expiresAt: addDays(30), email: project.email || null };
}

export async function issuePaidDiscordOrderKey(env, invoiceId) {
  const project = await eligibleDiscordProject(env, invoiceId);
  if (!project) return { issued: false };
  try {
    const result = await issueKey(env, project, { actor: 'stripe' });
    return { issued: !result.existing, emailStatus: result.emailStatus };
  } catch (error) {
    if (error?.status) return { issued: false, status: error.status };
    // A second paid invoice event may race the first. The active-key index keeps one key per project.
    if (await one(env, 'SELECT id FROM discord_order_keys WHERE project_id=? AND consumed_at IS NULL AND revoked_at IS NULL', project.id)) return { issued: false, existing: true };
    throw error;
  }
}

export async function paidDiscordOrderKeyStatus(env, projectId) {
  const project = await one(env, `SELECT p.id,p.type,p.status,l.email FROM projects p JOIN leads l ON l.id=p.lead_id WHERE p.id=?`, projectId);
  if (!project || project.type !== 'discord') return null;
  const paid = await one(env, `SELECT COUNT(*) AS total,
      SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) AS paid,
      SUM(CASE WHEN kind='final' AND status='paid' THEN 1 ELSE 0 END) AS final_paid
    FROM invoices WHERE project_id=?`, projectId);
  const eligible = project.status === 'delivered' && paid?.total > 0 && paid.paid === paid.total && paid.final_paid > 0;
  const key = await one(env, 'SELECT created_at,expires_at,consumed_at,guild_id,email_status FROM discord_order_keys WHERE project_id=? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1', projectId);
  return { paid: Boolean(eligible), key: key || null };
}

export async function issueDiscordOrderKeyForOwner(env, projectId) {
  const project = await one(env, `SELECT p.id,p.type,p.status,l.email,l.business_name
    FROM projects p JOIN leads l ON l.id=p.lead_id WHERE p.id=?`, projectId);
  if (!project || project.type !== 'discord') fail(404, 'Discord project not found');
  const paid = await one(env, `SELECT COUNT(*) AS total,
      SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) AS paid,
      SUM(CASE WHEN kind='final' AND status='paid' THEN 1 ELSE 0 END) AS final_paid
    FROM invoices WHERE project_id=?`, projectId);
  if (project.status !== 'delivered' || !paid?.total || paid.paid !== paid.total || !paid.final_paid) fail(409, 'The Discord order key is available only after the delivered order and all invoices are fully paid');
  return issueKey(env, project, { rotate: true, actor: 'owner' });
}

function permissionAllowed(value) {
  try { const bits = BigInt(value || 0); return (bits & 8n) === 8n || (bits & 32n) === 32n; } catch { return false; }
}
function interactionReply(content) { return { type: 4, data: { content, flags: 64 } }; }
function validPlan(plan) {
  const name = (value) => typeof value === 'string' && value.length >= 2 && value.length <= 80 && /^[A-Za-z0-9 _-]+$/.test(value) && !/^@everyone$/i.test(value);
  if (!Array.isArray(plan?.roles) || !plan.roles.length || plan.roles.length > 20 || !plan.roles.every((r) => name(r.name))) return false;
  if (!Array.isArray(plan?.categories) || !plan.categories.length || plan.categories.length > 10) return false;
  return plan.categories.every((c) => name(c.name) && Array.isArray(c.channels) && c.channels.length <= 25 && c.channels.every((ch) => name(ch.name)));
}

async function finishInteraction(env, interaction, keyRow, projectId) {
  const interactionId = interaction.id;
  try {
    const project = await one(env, `SELECT p.id,p.type,p.lead_id,p.guild_id,l.business_name,l.service_type,l.intake,d.content AS plan_json
      FROM projects p JOIN leads l ON l.id=p.lead_id
      LEFT JOIN deliverables d ON d.project_id=p.id AND d.path='discord-plan.json' WHERE p.id=?`, projectId);
    if (!project || project.type !== 'discord') fail(404, 'Paid Discord project was not found');
    let plan;
    try { plan = project.plan_json ? JSON.parse(project.plan_json) : discordPlan(parseLead(project)); } catch { fail(409, 'The approved Discord plan is not valid JSON'); }
    if (!validPlan(plan)) fail(409, 'The Discord plan contains invalid or excessive channel settings');
    const result = await provision(env, interaction.guild_id, plan);
    if (result.remaining > 0) {
      await env.DB.batch([
        q(env, "UPDATE discord_interactions SET status='partial',detail=?,updated_at=? WHERE interaction_id=?", 'created ' + result.created.length + ', remaining ' + result.remaining, now(), interactionId),
        q(env, 'UPDATE discord_order_keys SET reserved_interaction_id=NULL WHERE id=? AND reserved_interaction_id=?', keyRow.id, interactionId),
      ]);
      await runFollowup(env, interaction, 'Some channels were created. Run /foxsetup again with the same key to finish. Remaining: ' + result.remaining + '.');
      return;
    }
    await env.DB.batch([
      q(env, 'UPDATE discord_order_keys SET consumed_at=?,guild_id=?,used_by_user_id=?,reserved_interaction_id=NULL WHERE id=? AND reserved_interaction_id=? AND consumed_at IS NULL', now(), interaction.guild_id, interaction.member.user.id, keyRow.id, interactionId),
      q(env, 'UPDATE discord_interactions SET status=\'done\',detail=?,updated_at=? WHERE interaction_id=?', 'created ' + result.created.length + ' Discord items', now(), interactionId),
      q(env, 'UPDATE projects SET guild_id=?,updated_at=? WHERE id=?', interaction.guild_id, now(), projectId),
      auditStmt(env, 'discord', 'discord.order_provisioned', projectId + ' guild ' + interaction.guild_id),
    ]);
    await runFollowup(env, interaction, 'Fox Digital setup finished. Created ' + result.created.length + ' roles/channels. Review the server permissions and assign the Staff role.');
  } catch (error) {
    await env.DB.batch([
      q(env, "UPDATE discord_interactions SET status='failed',detail=?,updated_at=? WHERE interaction_id=?", String(error?.message || 'Setup failed').slice(0, 300), now(), interactionId),
      q(env, 'UPDATE discord_order_keys SET reserved_interaction_id=NULL WHERE id=? AND reserved_interaction_id=? AND consumed_at IS NULL', keyRow.id, interactionId),
      auditStmt(env, 'discord', 'discord.order_provision_failed', projectId),
    ]);
    await runFollowup(env, interaction, 'Setup could not finish. The order key remains usable; check the bot permissions and try again or contact Fox Digital.');
  }
}

async function runFollowup(env, interaction, content) {
  if (!env.DISCORD_APPLICATION_ID || !interaction.token) return;
  try {
    const fetcher = env.DISCORD_FETCH || fetch;
    const response = await fetcher(API + '/webhooks/' + encodeURIComponent(env.DISCORD_APPLICATION_ID) + '/' + encodeURIComponent(interaction.token) + '/messages/@original', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, flags: 64 }),
    });
    if (!response.ok) console.error('Discord interaction follow-up returned HTTP', response.status);
  } catch (error) { console.error('Discord interaction follow-up failed', error?.name || 'unknown'); }
}

async function processSetupInteraction(env, interaction, suppliedKey) {
  try {
    const hash = await hmacSha256(env.AUTH_PEPPER, 'discord-order-key:' + suppliedKey);
    const keyRow = await one(env, 'SELECT * FROM discord_order_keys WHERE key_hash=? AND expires_at>? AND consumed_at IS NULL AND revoked_at IS NULL', hash, now());
    if (!keyRow) { await runFollowup(env, interaction, 'The order key is invalid, expired, or already used.'); return; }
    if (keyRow.guild_id && keyRow.guild_id !== interaction.guild_id) {
      await runFollowup(env, interaction, 'This order key is already bound to a different server. Contact Fox Digital if you need help.');
      return;
    }
    const insert = await run(env, `INSERT OR IGNORE INTO discord_interactions (interaction_id,key_id,project_id,guild_id,user_id,status,created_at,updated_at)
      VALUES (?,?,?,?,?,'processing',?,?)`, interaction.id, keyRow.id, keyRow.project_id, interaction.guild_id, interaction.member.user?.id || 'unknown', now(), now());
    if (!insert.meta.changes) { await runFollowup(env, interaction, 'This command was already received. Check your server before trying again.'); return; }
    const reserved = await run(env, 'UPDATE discord_order_keys SET reserved_interaction_id=?,guild_id=COALESCE(guild_id,?) WHERE id=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>? AND (guild_id IS NULL OR guild_id=?) AND (reserved_interaction_id IS NULL OR reserved_interaction_id=?)', interaction.id, interaction.guild_id, keyRow.id, now(), interaction.guild_id, interaction.id);
    if (!reserved.meta.changes) {
      await run(env, "UPDATE discord_interactions SET status='rejected',detail='Order key already reserved or bound',updated_at=? WHERE interaction_id=?", now(), interaction.id);
      await runFollowup(env, interaction, 'This order key is already being used. Contact Fox Digital if the setup did not finish.');
      return;
    }
    await finishInteraction(env, interaction, keyRow, keyRow.project_id);
  } catch (error) {
    console.error('Discord setup validation failed', error?.name || 'unknown');
    await runFollowup(env, interaction, 'Fox Digital could not validate this setup request. The key remains usable; try again or contact Fox Digital.');
  }
}

export async function handleDiscordInteraction(request, env, executionContext) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 100_000) fail(413, 'Interaction is too large');
  const rawBody = await request.text();
  if (rawBody.length > 100_000) fail(413, 'Interaction is too large');
  const valid = await verifyDiscordSignature(rawBody, request.headers.get('x-signature-ed25519'), request.headers.get('x-signature-timestamp'), env.DISCORD_PUBLIC_KEY || '');
  if (!valid) fail(401, 'Invalid Discord signature');
  let interaction;
  try { interaction = JSON.parse(rawBody); } catch { fail(400, 'Invalid Discord interaction'); }
  if (interaction.type === 1) return { type: 1 };
  if (interaction.type !== 2 || interaction.data?.name !== 'foxsetup') return interactionReply('Unsupported Fox Digital command.');
  if (!interaction.guild_id || !/^\d{17,20}$/.test(interaction.guild_id) || !permissionAllowed(interaction.member?.permissions)) return interactionReply('Only a server owner or administrator can use a paid setup key.');
  if (!issueReady(env)) return interactionReply('Fox Digital Discord setup is not configured yet. Contact Fox Digital.');
  const suppliedKey = interaction.data.options?.find((option) => option.name === 'key')?.value;
  if (typeof suppliedKey !== 'string' || !/^[a-f0-9]{48}$/.test(suppliedKey)) return interactionReply('The order key is invalid or expired.');
  // Defer before D1 or Discord API work so slower service calls cannot miss the interaction deadline.
  const task = processSetupInteraction(env, interaction, suppliedKey);
  if (executionContext?.waitUntil) executionContext.waitUntil(task);
  else await task;
  return { type: 5, data: { flags: 64 } };
}

