# RPXP Bot Setup and Deployment

RPXP is a Discord bot that tracks character XP. This guide covers installing the bot on a new server, updating an existing installation, and packaging the source for a release.

## 1. Prepare the host

Use a host that can keep a Node.js process running and retain files between restarts. Start with Node.js 24 and npm. Open a terminal in the folder containing `main.js`, `deploy-commands.js`, `package.json`, and the `xpholder/` directory. On a container host this may be `/home/container`.

For an upgrade, stop the old bot and back up its code, configuration, and entire `guilds/` directory before replacing any files. Keep the live `guilds/` directory on persistent storage. The bot stores each Discord server's data in `guilds/<server-id>.db`.

## 2. Set up the Discord application

1. Create a Discord application for a new installation or select the existing application for an upgrade. Copy its **Application ID** from **General Information**. Use the token already saved on your host for an upgrade. For a new application, generate a token under **Bot**. [Discord Developer Portal](https://discord.com/developers/applications)
2. Under **Bot → Privileged Gateway Intents**, enable **Message Content Intent** for passive XP from RP posts. [Discord Gateway intents](https://docs.discord.com/developers/events/gateway#privileged-intents)
3. Under **Installation**, choose **Discord Provided Link** and configure **Guild Install** with the `bot` and `applications.commands` scopes. Open the link and choose **Add to server**. [Discord bot installation](https://docs.discord.com/developers/quick-start/getting-started)
4. Give the bot **Manage Roles** and put its highest role above the character, tier, XP Freeze, and XP Share roles it manages. In channels it uses, allow it to view the channel, send messages, and embed links. Allow **Attach Files** where you use CSV exports. [Discord permissions and role hierarchy](https://docs.discord.com/developers/topics/permissions#permission-hierarchy)

## 3. Configure the bot

Set `DISCORD_TOKEN` in the host's secret settings or in a private `.env` file next to `main.js`:

```dotenv
DISCORD_TOKEN=replace_with_your_bot_token
```

Edit the existing `xpholder/config.json`. Keep its other settings and use quoted strings for Discord IDs.

| Key | Value |
| --- | --- |
| `CLIENT_ID` | Application ID for the same Discord app as the bot token |
| `TESTING_SERVER_ID` | ID of the server that contains the bot's logging channels and that the bot has joined |
| `LOGING_CHANNEL_ID` | ID of the activity log channel. Keep this spelling |
| `ERROR_CHANNEL_ID` | ID of the error log channel |

To copy a server or channel ID, enable **User Settings → Advanced → Developer Mode** in Discord, then right-click the server or channel and choose **Copy ID**. Give the bot access to both log channels.

## 4. Install and check the release

Run these commands one at a time from the bot's root directory. Stop if any command reports an error.

```sh
node --version
npm ci
node --check deploy-commands.js
node --check main.js
find xpholder -type f -name '*.js' -exec sh -c '
  for file do
    node --check "$file" || exit 1
  done
' sh {} +
node -e 'const Database = require("better-sqlite3"); const db = new Database(":memory:"); db.close();'
```

`npm ci` installs the versions pinned in `package-lock.json`. Run it on the host so the native SQLite module matches the host's Node.js version and operating system. The last command should exit quietly after opening an in-memory database. Continue once all checks pass. [npm clean install](https://docs.npmjs.com/cli/commands/npm-ci/)

## 5. Publish Discord commands and start the bot

1. On a new installation, or whenever slash command names, descriptions, or options change, run `node deploy-commands.js`. Look for the success message in the output. The script may print an API error even if the process exits normally.
2. The deployment script uses global registration when it calls `Routes.applicationCommands(CLIENT_ID)`. That call replaces the application's full global command list, so keep every command you intend to publish in `xpholder/commands/` and keep old copies outside that directory. For an isolated test, use a separate Discord application and test server. [Discord bulk overwrite of global commands](https://docs.discord.com/developers/interactions/application-commands#bulk-overwrite-global-application-commands)
3. Set the host's normal startup command to `node main.js`. If the panel wraps the startup file with Node.js, set its startup file to `main.js`. Start the service and look for the bot's ready message in the log.

## 6. Register the server and verify XP

1. On a **new server**, someone with Discord's **Administrator** permission runs `/register`, selects the `moderation_role`, and sets `number_of_characters` from 1 to 10. Run it in the channel you want to use initially for level-up messages. On a previously registered server, keep the existing database and skip registration.
2. Run `/ping` and confirm the bot replies. On a test server, verify that an Administrator who does not own the server can use an admin command such as `/edit_config` and that a regular member is denied.
3. Use `/edit_channels` to configure an RP channel with a positive `xp_per_post`. Approve a test character with `/approve_player`, select it via **Set** in `/xp`, and make a qualifying RP post. Check the result with `/xp`.
4. For a release check, switch between two characters at different tiers and verify that **Set** preserves both earned tier roles. With XP Share enabled, verify that RP post XP is split across the player's characters and that a manual `/award_xp` award goes to its intended character. Check that one CXP awards 25% of the XP needed for the character's current level-to-next-level step at each tier.

## 7. Package the source release

1. Put this README in the release root alongside `main.js`, `deploy-commands.js`, `package.json`, `package-lock.json`, and the full `xpholder/` source tree.
2. In the release copy of `xpholder/config.json`, keep the keys and defaults and replace installation-specific values with placeholders. Exclude credentials, private `.env` files, `node_modules/`, live databases, and player exports.
3. Create an archive named for the release version. Open the archive and check its contents before uploading it to your release page.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `Used disallowed intents` | Enable **Message Content Intent** for the app that owns the configured token, then restart. |
| `APPLICATION_COMMANDS_DUPLICATE_NAME` | Look for two command files with the same slash command name, including old copies left in command folders. |
| `Unknown Guild` in logging | Check `TESTING_SERVER_ID`, bot membership in that server, and the configured log channel IDs. |
| A role update returns `Missing Permissions` | Check **Manage Roles** and move the bot's highest role above the role it needs to update. |
| The bot starts but players' data appear missing after an update | Check that the host mounted the original `guilds/` directory and that it contains the database for this Discord server ID. |
