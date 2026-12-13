# ER:LC Discord bot

Server status, players, queue, vehicle and plate lookup, join/leave and kill logs, SSU voting, tickets, Discord stats and a password-protected dashboard. Node.js 20+, PostgreSQL.

## 1. Create the Discord bot
1. https://discord.com/developers/applications > New Application > Bot > Reset Token. Save the token. No privileged intents are needed.
2. Invite it (replace YOUR_APP_ID with the Application ID):
   `https://discord.com/oauth2/authorize?client_id=YOUR_APP_ID&scope=bot%20applications.commands&permissions=216080`
3. In Discord, enable Developer Mode, then right-click your server > Copy Server ID.

## 2. Get your ER:LC server key
In your private server: Server Settings > ER:LC API. Your server needs the ER:LC API pack. Treat the key like a password.

## 3. Upload to GitHub
Unzip, create a **private** repository, then upload the contents of the folder (`package.json` must be at the top level). Never upload a `.env` file.

    git init && git add . && git commit -m "ER:LC bot"
    git branch -M main
    git remote add origin https://github.com/YOU/YOUR-REPO.git
    git push -u origin main

## 4. Deploy on Railway
1. New Project > Deploy from GitHub repo > pick the repository.
2. In the project: New > Database > PostgreSQL.
3. Open the bot service > Variables and add:

| Variable | Value |
|---|---|
| DISCORD_TOKEN | bot token |
| GUILD_ID | Discord server ID |
| ERLC_SERVER_KEY | ER:LC server key |
| DATABASE_URL | `${{Postgres.DATABASE_URL}}` |
| DASHBOARD_PASSWORD | a long random password |

Optional: STAFF_ROLE_ID, TICKET_CATEGORY_ID, JOIN_LOG_CHANNEL_ID, KILL_LOG_CHANNEL_ID, SSU_PING_ROLE_ID.

4. Deploy. The logs should show `Logged in as ...` and `Slash commands registered`.
5. Service > Settings > Networking > Generate Domain to open the dashboard.

Run only one instance, or logs will be posted by both.

## Commands
| Command | Who |
|---|---|
| /status /players /queue /vehicles /plate /discord | everyone |
| /joinlogs /killlogs /ssu /ticketpanel | staff (Manage Server or STAFF_ROLE_ID) |

## Notes
- Vehicle and plate lookup only covers vehicles currently spawned in the server.
- Logs are polled every 30 seconds. Tables are created automatically.
- Ticket channels are deleted on close; the reason stays in the database, chat transcripts are not saved.

## Run locally
    npm install
    node --env-file=.env src/index.js
