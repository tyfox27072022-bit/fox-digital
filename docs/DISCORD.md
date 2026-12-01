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
