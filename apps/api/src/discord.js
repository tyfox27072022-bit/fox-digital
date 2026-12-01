// Live provisioning through the OFFICIAL Discord Bot API only. Never user tokens, never self-bots.
// Idempotent: existing roles/channels (matched by name) are skipped. Run again if "remaining" > 0.
import { fail } from './lib.js';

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
