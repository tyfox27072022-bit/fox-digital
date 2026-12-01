import { provision } from './discord.js';

const API = 'https://discord.com/api/v10';
const enc = new TextEncoder();
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const ephemeral = (content) => json({ type: 4, data: { content, flags: 64 } });
const hexBytes = (s) => new Uint8Array((s.match(/.{2}/g) || []).map((x) => parseInt(x, 16)));

async function verify(request, raw, publicKey) {
  const signature = request.headers.get('x-signature-ed25519') || '';
  const timestamp = request.headers.get('x-signature-timestamp') || '';
  if (!/^[a-f0-9]{128}$/i.test(signature) || !/^\d{1,20}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(publicKey || '')) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexBytes(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, hexBytes(signature), enc.encode(timestamp + raw));
  } catch { return false; }
}

async function keyHash(secret, key) {
  const cryptoKey = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(key.trim())));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function followup(appId, token, content) {
  const url = `${API}/webhooks/${appId}/${token}`;
  await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, flags: 64 }) });
}

async function provisionOrder(env, interaction, key, interactionToken) {
  const { id: interactionId, guild_id: guildId, member, data } = interaction;
  const userId = member?.user?.id || interaction.user?.id;
  const permissions = BigInt(member?.permissions || '0');
  if (!guildId || !/^\d{17,20}$/.test(guildId)) return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'Run this command inside the server you want configured.');
  if (!(permissions & 0x8n) && !(permissions & 0x20n)) return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'You need Administrator or Manage Server permission to use this order key.');
  if (!env.AUTH_PEPPER || !env.DISCORD_BOT_TOKEN) return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'Discord setup is temporarily unavailable. Please contact Fox Digital.');

  const hash = await keyHash(env.AUTH_PEPPER, key);
  const order = await env.DB.prepare(
    'SELECT k.id AS key_id, k.project_id, k.expires_at, k.consumed_at, k.reserved_interaction_id, k.guild_id, k.revoked_at, p.lead_id, p.status, p.customer_id, p.guild_id AS project_guild_id FROM discord_order_keys k JOIN projects p ON p.id=k.project_id WHERE k.key_hash=?'
  ).bind(hash).first();

  if (!order || order.revoked_at || order.consumed_at || order.expires_at <= new Date().toISOString()) {
    return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'That order key is invalid, expired, revoked, or already used. Check the key with Fox Digital.');
  }
  if (order.project_guild_id && order.project_guild_id !== guildId) {
    return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'This project is already linked to a different Discord server. Contact Fox Digital before continuing.');
  }
  const stopped = await env.DB.prepare("SELECT value FROM settings WHERE key='emergency_stop'").first();
  if (stopped?.value === '1') return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'Discord setup is temporarily paused by the owner. Please try again later.');

  if (order.status !== 'delivered' || !order.customer_id) {
    return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'This Discord order is not marked as delivered yet. Please contact Fox Digital.');
  }
  const invoices = await env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) AS paid FROM invoices WHERE project_id=?").bind(order.project_id).first();
  if (!invoices?.total || invoices.paid !== invoices.total) {
    return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'The order has an outstanding invoice and cannot be activated yet.');
  }
  if (order.guild_id && order.guild_id !== guildId) {
    return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'This order key has already been linked to a different Discord server.');
  }

  const reservation = await env.DB.prepare(
    'UPDATE discord_order_keys SET reserved_interaction_id=?, guild_id=?, used_by_user_id=? WHERE id=? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>? AND (reserved_interaction_id IS NULL OR reserved_interaction_id=?)'
  ).bind(interactionId, guildId, userId, order.key_id, new Date().toISOString(), interactionId).run();
  if (!reservation.meta.changes) return followup(env.DISCORD_APPLICATION_ID, interactionToken, 'This order key is already being used or has already been redeemed.');

  try {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO discord_interactions (interaction_id,key_id,project_id,guild_id,user_id,status,detail,created_at,updated_at) VALUES (?,?,?,?,?,'running','Discord setup started',?,?)"
    ).bind(interactionId, order.key_id, order.project_id, guildId, userId, new Date().toISOString(), new Date().toISOString()).run();

    const planFile = await env.DB.prepare("SELECT content FROM deliverables WHERE project_id=? AND path='discord-plan.json'").bind(order.project_id).first();
    if (!planFile?.content) throw new Error('The delivered project has no Discord plan.');
    const plan = JSON.parse(planFile.content);
    if (!Array.isArray(plan.roles) || !Array.isArray(plan.categories)) throw new Error('The Discord plan is invalid.');
    const result = await provision(env, guildId, plan);
    const stamp = new Date().toISOString();
    if (result.remaining === 0) {
      await env.DB.batch([
        env.DB.prepare('UPDATE discord_order_keys SET consumed_at=?, guild_id=?, used_by_user_id=? WHERE id=? AND reserved_interaction_id=?').bind(stamp, guildId, userId, order.key_id, interactionId),
        env.DB.prepare("UPDATE discord_interactions SET status='completed', detail=?, updated_at=? WHERE interaction_id=?").bind(`Created ${result.created.length} Discord items`, stamp, interactionId),
        env.DB.prepare('UPDATE projects SET guild_id=?, updated_at=? WHERE id=?').bind(guildId, stamp, order.project_id),
        env.DB.prepare("INSERT INTO audit_logs (id,actor,action,detail,created_at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(), 'discord', 'discord.order_key_redeemed', `project ${order.project_id}; guild ${guildId}; created ${result.created.length}`, stamp),
      ]);
      await followup(env.DISCORD_APPLICATION_ID, interactionToken, `Setup complete. Created ${result.created.length} roles/channels. Review permissions and assign the Staff role before inviting members.`);
    } else {
      await env.DB.batch([
        env.DB.prepare('UPDATE discord_order_keys SET reserved_interaction_id=NULL WHERE id=? AND reserved_interaction_id=? AND consumed_at IS NULL').bind(order.key_id, interactionId),
        env.DB.prepare("UPDATE discord_interactions SET status='partial', detail=?, updated_at=? WHERE interaction_id=?").bind(`Created ${result.created.length}; ${result.remaining} remaining. Run /foxsetup again with the same key.`, stamp, interactionId),
      ]);
      await followup(env.DISCORD_APPLICATION_ID, interactionToken, `Partially complete: created ${result.created.length} items; ${result.remaining} remain. Run /foxsetup again with the same key to continue.`);
    }
  } catch (error) {
    const stamp = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare('UPDATE discord_order_keys SET reserved_interaction_id=NULL WHERE id=? AND consumed_at IS NULL AND reserved_interaction_id=?').bind(order.key_id, interactionId),
      env.DB.prepare("UPDATE discord_interactions SET status='failed', detail=?, updated_at=? WHERE interaction_id=?").bind(String(error?.message || 'Provisioning failed').slice(0, 300), stamp, interactionId),
    ]);
    await followup(env.DISCORD_APPLICATION_ID, interactionToken, 'Discord setup could not finish. The reservation is released, but this key remains bound to this server for safety. Check that the bot has Manage Roles and Manage Channels, then retry /foxsetup in the same server.');
  }
}

export async function handleDiscordInteraction(request, env, ctx) {
  if (!env.DISCORD_PUBLIC_KEY || !env.DISCORD_APPLICATION_ID) return json({ error: 'Discord interaction configuration is missing' }, 503);
  const raw = await request.text();
  if (raw.length > 100_000) return json({ error: 'Request too large' }, 413);
  if (!(await verify(request, raw, env.DISCORD_PUBLIC_KEY))) return json({ error: 'Invalid request signature' }, 401);

  let interaction;
  try { interaction = JSON.parse(raw); } catch { return json({ error: 'Invalid JSON' }, 400); }
  if (interaction.type === 1) return json({ type: 1 });
  if (interaction.type !== 2 || interaction.data?.name !== 'foxsetup') return ephemeral('Unknown command.');
  const option = interaction.data.options?.find((x) => x.name === 'key' && x.type === 3);
  const key = String(option?.value || '').trim();
  if (!/^FOX-[A-Z0-9-]{12,80}$/i.test(key)) return ephemeral('Enter the order key supplied by Fox Digital.');
  if (!interaction.token || !interaction.id) return ephemeral('Invalid interaction.');

  // Acknowledge within Discord's three-second deadline; provisioning continues in the background.
  ctx.waitUntil(provisionOrder(env, interaction, key, interaction.token));
  return json({ type: 5, data: { flags: 64 } });
}
