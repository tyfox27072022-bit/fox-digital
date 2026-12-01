# Discord setup bot (optional)

Without a token you still get a written plan and handover notes.

1. https://discord.com/developers/applications > New Application > Bot. Reset Token and copy it.
2. `npx wrangler secret put DISCORD_BOT_TOKEN` (never put it in a file or the dashboard).
3. OAuth2 > URL Generator: scope `bot`; permissions View Channels, Send Messages, Manage Roles, Manage Channels, Connect.
4. The server owner opens that URL and adds the bot. Discord > Settings > Advanced > Developer Mode, then right-click the server > Copy Server ID.
5. In the dashboard, open the accepted Discord project, enter the ID, confirm authorisation, run. If "remaining" is above 0, run again.
6. Afterwards, remove the bot.

Existing roles and channels with the same name are skipped, not changed, so review their permissions by hand. Private channels may need the bot to hold the Staff role or Administrator for a rerun to see them; check the result in Discord. If Discord refuses a permission setting, grant the bot that permission temporarily or set it by hand.

The bot creates the roles but assigns nobody. Assign Staff yourself. Never use a user token or self-bot.

## Paid self-service setup

The paid `/foxsetup key:<key>` flow is separate from owner provisioning above. A key is created only after a Discord project is delivered and every invoice, including its final invoice, is marked paid. The key is emailed once, stored as an HMAC only, expires after 30 days, and is bound to one server on successful completion. The command requires a server owner or administrator. Partial setup can be resumed with the same key; completed keys cannot be reused.

### Discord application setup

1. In the Discord Developer Portal, create/open the Fox Digital application and Bot. Copy the Application ID and Bot Token privately; copy the Public Key from General Information.
2. Configure these Cloudflare Worker secrets: `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`, and `DISCORD_PUBLIC_KEY`. Keep the existing long random `AUTH_PEPPER` secret; do not rotate it casually.
3. Set the Interactions Endpoint URL to `https://fox-digital.quinnlanfox20.workers.dev/api/discord/interactions`. Discord validates this endpoint with a signed PING; the Worker checks the Ed25519 signature on every request.
4. From PowerShell with Node installed, register the one command without replacing other commands:

   ```powershell
   $env:DISCORD_APPLICATION_ID = "your application ID"
   $env:DISCORD_BOT_TOKEN = "your bot token"
   npm run register:discord
   Remove-Item Env:DISCORD_BOT_TOKEN
   Remove-Item Env:DISCORD_APPLICATION_ID
   ```

   Keep the token out of terminal transcripts and shared scripts. The command script updates only `/foxsetup`; it preserves other registered commands.
5. Install the bot with the `bot` and `applications.commands` scopes and only View Channels, Send Messages, Manage Channels and Manage Roles. Use the invite link emailed with each eligible order.
6. Apply D1 migration `0007_discord_order_keys.sql` before deploying the matching Worker code. Configure Resend so a paid customer can receive the key. If email delivery fails, an owner can issue a replacement once from the accepted Discord project page; the prior unused key is revoked and the new key appears once in the owner dashboard.

The `/foxsetup` interaction returns an ephemeral acknowledgement within Discord's response window, then creates the approved plan through the official Bot API. A one-time key is reserved against duplicate or concurrent commands; it is consumed only after a complete run. A partial run can be resumed. The bot does not read messages, join voice, assign roles, or grant itself permissions. Do not grant Administrator.

This release has local mocked tests only. Configure the Discord application and secrets, install the bot in a test server you own, and verify permissions and interaction delivery before using it for client orders. No real Discord server was modified by the local tests.

