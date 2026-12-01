// Adds or updates only Fox Digital's /foxsetup global command; other commands are preserved.
const applicationId = process.env.DISCORD_APPLICATION_ID || '';
const token = process.env.DISCORD_BOT_TOKEN || '';
if (!/^\d{17,20}$/.test(applicationId) || !token) {
  console.error('Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in this PowerShell session. Do not place them in a file.');
  process.exit(1);
}

const endpoint = `https://discord.com/api/v10/applications/${applicationId}/commands`;
const command = {
  name: 'foxsetup',
  description: 'Set up a server for a paid Fox Digital Discord order',
  type: 1,
  default_member_permissions: '32', // Manage Server
  integration_types: [0], // Guild install only
  contexts: [0], // Guild only
  options: [{ type: 3, name: 'key', description: 'One-time key from the paid order email', required: true, min_length: 48, max_length: 48 }],
};
async function call(url, method, body) {
  const response = await fetch(url, { method, headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    console.error(`Discord command registration failed (HTTP ${response.status}). Check the application ID, bot token, and command permissions.`);
    process.exit(1);
  }
  return response.json();
}
const existing = await fetch(endpoint, { headers: { Authorization: `Bot ${token}` } });
if (!existing.ok) {
  console.error(`Could not read current Discord commands (HTTP ${existing.status}).`);
  process.exit(1);
}
const commands = await existing.json();
const current = commands.find((item) => item.name === 'foxsetup' && item.type === 1);
const result = current
  ? await call(`${endpoint}/${encodeURIComponent(current.id)}`, 'PATCH', command)
  : await call(endpoint, 'POST', command);
console.log(`Registered /${result.name} for guild-installed servers. Global command propagation may take a little while.`);

