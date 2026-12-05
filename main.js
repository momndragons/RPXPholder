const dotenv = require("dotenv");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const {
    Client,
    Collection,
    GatewayIntentBits,
    Partials,
    EmbedBuilder,
    PermissionFlagsBits
} = require("discord.js");

dotenv.config();

const { guildService } = require("./xpholder/services/guild");
const { sqlLite3DatabaseService } = require("./xpholder/database/sqlite");

const {
    getActiveCharacterIndex,
    getXp,
    getRoleMultiplier,
    getLevelInfo,
    getTier,
    logCommand,
    logError
} = require("./xpholder/utils");

const {
    XPHOLDER_COLOUR,
    XPHOLDER_ICON_URL
} = require("./xpholder/config.json");

const guildDatabases = new Map();
const guildDatabaseDirectory = path.join(__dirname, "guilds");

function getGuildDatabase(guildId) {
    const cachedDatabase = guildDatabases.get(guildId);

    if (cachedDatabase && cachedDatabase.open) {
        return cachedDatabase;
    }

    fs.mkdirSync(guildDatabaseDirectory, { recursive: true });

    const database = new Database(
        path.join(guildDatabaseDirectory, `${guildId}.db`),
        { timeout: 5000 }
    );

    database.pragma("journal_mode = WAL");
    database.pragma("foreign_keys = ON");

    guildDatabases.set(guildId, database);

    return database;
}

function closeGuildDatabases() {
    for (const database of guildDatabases.values()) {
        if (database.open) {
            database.close();
        }
    }

    guildDatabases.clear();
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages
    ],
    partials: [Partials.Channel]
});

client.commands = new Collection();

for (const folder of ["everyone", "mod", "owner"]) {
    const commandsDirectory = path.join(
        __dirname,
        "xpholder",
        "commands",
        folder
    );

    const commandFiles = fs.readdirSync(commandsDirectory)
        .filter(file => file.endsWith(".js"));

    for (const file of commandFiles) {
        const command = require(path.join(commandsDirectory, file));

        if (client.commands.has(command.data.name)) {
            throw new Error(
                `Duplicate command name: ${command.data.name}`
            );
        }

        command.requiresAdministrator = folder === "owner";

        client.commands.set(command.data.name, command);
    }
}

client.once("ready", () => {
    console.log("ready");
    console.log(`Loaded ${client.commands.size} commands.`);
});

client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand() || !interaction.inGuild()) {
        return;
    }

    const command = client.commands.get(interaction.commandName);

    if (!command) {
        return;
    }

    try {
        const isPrivate = !interaction.options.getBoolean("public");

        await interaction.deferReply({
            ephemeral: isPrivate
        });

        const isServerOwner =
            interaction.user.id === interaction.guild.ownerId;

        const isAdministrator = interaction.memberPermissions?.has(
            PermissionFlagsBits.Administrator
        );

        if (
            command.requiresAdministrator &&
            !isServerOwner &&
            !isAdministrator
        ) {
            await interaction.editReply({
                content:
                    "Sorry, you need the Administrator permission " +
                    "to use this command."
            });
            return;
        }

        const gService = new guildService(
            new sqlLite3DatabaseService(
                getGuildDatabase(interaction.guildId)
            )
        );

        await gService.init();

        if (
            !await gService.isRegistered() &&
            interaction.commandName !== "register"
        ) {
            await interaction.editReply({
                content:
                    "Sorry, your server is not registered. " +
                    "Ask a server administrator to run `/register`."
            });
            return;
        }

        // Logging should not delay command execution.
        void logCommand(interaction).catch(console.error);

        await command.execute(gService, interaction);
    } catch (error) {
        console.error(error);

        try {
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply({
                    content:
                        "Sorry, something went wrong while running " +
                        "that command. Please check the bot console."
                });
            } else {
                await interaction.reply({
                    content:
                        "Sorry, something went wrong while running " +
                        "that command. Please check the bot console.",
                    ephemeral: true
                });
            }
        } catch (replyError) {
            console.error(replyError);
        }

        void logError(interaction, error).catch(console.error);
    }
});

// Keep exactly the tier roles represented by all current characters.
async function syncTierRoles(gService, guild, playerId) {
    const characters = await gService.getAllCharacters(playerId);

    if (!Array.isArray(characters)) {
        throw new Error(
            "Could not load characters while updating tier roles."
        );
    }

    const player = await guild.members.fetch({
        user: playerId,
        force: true
    });

    const configuredRoleIds = new Set();
    const requiredRoleIds = new Set();

    for (let tier = 1; tier <= 4; tier++) {
        const roleId = gService.config[`tier${tier}RoleId`];

        if (roleId && String(roleId) !== "0") {
            configuredRoleIds.add(String(roleId));
        }
    }

    for (const character of characters) {
        const levelInfo = getLevelInfo(
            gService.levels,
            Number(character.xp)
        );

        const tierInfo = getTier(Number(levelInfo.level));
        const roleId = gService.config[`tier${tierInfo.tier}RoleId`];

        if (!roleId || String(roleId) === "0") {
            throw new Error(
                `The Tier ${tierInfo.tier} role is not configured.`
            );
        }

        requiredRoleIds.add(String(roleId));
    }

    const missingRoles = [...requiredRoleIds].filter(
        roleId => !player.roles.cache.has(roleId)
    );

    const leftoverRoles = [...configuredRoleIds].filter(
        roleId =>
            player.roles.cache.has(roleId) &&
            !requiredRoleIds.has(roleId)
    );

    if (missingRoles.length > 0) {
        await player.roles.add(missingRoles);
    }

    if (leftoverRoles.length > 0) {
        await player.roles.remove(leftoverRoles);
    }
}

client.on("messageCreate", async message => {
    try {
        if (!message.inGuild() || message.author.bot) {
            return;
        }

        const messageCount = message.content.split(/\s+/).length;

        if (
            messageCount <= 10 &&
            !message.content.startsWith("!")
        ) {
            return;
        }

        const databasePath = path.join(
            guildDatabaseDirectory,
            `${message.guildId}.db`
        );

        if (!fs.existsSync(databasePath)) {
            return;
        }

        const gService = new guildService(
            new sqlLite3DatabaseService(
                getGuildDatabase(message.guildId)
            )
        );

        await gService.init();

        if (!await gService.isRegistered()) {
            return;
        }

        const guild = message.guild;
        const player = await guild.members.fetch(message.author.id);
        const playerRoleIds = [...player.roles.cache.keys()];

        const roleBonus = getRoleMultiplier(
            gService.config.roleBonus,
            gService.roles,
            playerRoleIds
        );

        const characterIndex = getActiveCharacterIndex(
            gService.config,
            playerRoleIds
        );

        const character = await gService.getCharacter(
            `${player.id}-${characterIndex}`
        );

        if (!character) {
            return;
        }

        let channel = await guild.channels.fetch(message.channelId);

        while (channel) {
            if (
                Object.prototype.hasOwnProperty.call(
                    gService.channels,
                    channel.id
                )
            ) {
                break;
            }

            if (!channel.parentId) {
                channel = null;
                break;
            }

            channel = await guild.channels.fetch(channel.parentId);
        }

        if (!channel) {
            return;
        }

        const channelXp = Number(gService.channels[channel.id]);

        if (channelXp === 0) {
            return;
        }

        const xp = getXp(
            messageCount,
            Number(roleBonus),
            channelXp,
            Number(gService.config.xpPerPostDivisor),
            gService.config.xpPerPostFormula
        );

        if (!Number.isFinite(xp)) {
            throw new Error(
                "The passive XP calculation produced an invalid value."
            );
        }

        if (player.roles.cache.has(gService.config.xpShareRoleId)) {
            const playerCharacters = await gService.getAllCharacters(
                player.id
            );

            if (!Array.isArray(playerCharacters)) {
                throw new Error(
                    "Could not load characters for XP sharing."
                );
            }

            if (playerCharacters.length === 0) {
                return;
            }

            const sharedXp = xp / playerCharacters.length;

            for (const subCharacter of playerCharacters) {
                await updateCharacterXpAndMessage(
                    guild,
                    gService,
                    subCharacter,
                    sharedXp,
                    player
                );
            }
        } else {
            await updateCharacterXpAndMessage(
                guild,
                gService,
                character,
                xp,
                player
            );
        }
    } catch (error) {
        console.error(error);
    }
});

async function updateCharacterXpAndMessage(
    guild,
    gService,
    character,
    xp,
    player
) {
    const oldXp = Number(character.xp);

    if (!Number.isFinite(oldXp) || !Number.isFinite(xp)) {
        throw new Error(
            `Invalid XP for character ${character.character_id}.`
        );
    }

    const response = await gService.updateCharacterXP(character, xp);

    if (response === false) {
        throw new Error(
            `Could not update XP for character ${character.character_id}.`
        );
    }

    const newXp = oldXp + xp;

    const oldLevelInfo = getLevelInfo(gService.levels, oldXp);
    const newLevelInfo = getLevelInfo(gService.levels, newXp);

    if (oldLevelInfo.level === newLevelInfo.level) {
        return;
    }

    const newTier = getTier(Number(newLevelInfo.level));

    try {
        await syncTierRoles(gService, guild, player.id);
    } catch (error) {
        console.error("Could not update tier roles:", error);
    }

    const awardChannel = await guild.channels.fetch(
        gService.config.levelUpChannelId
    );

    if (!awardChannel || !awardChannel.isTextBased()) {
        throw new Error("The level-up channel is unavailable.");
    }

    const levelUpEmbed = new EmbedBuilder()
        .setTitle(`${character.name} Leveled Up`)
        .setFields(
            {
                name: "Level Up!",
                value:
                    `${oldLevelInfo.level} --> ` +
                    `**${newLevelInfo.level}**`,
                inline: true
            },
            {
                name: "Total Character XP",
                value: `${Math.floor(newXp)}`,
                inline: true
            },
            {
                name: "Tier",
                value:
                    `<@&${gService.config[`tier${newTier.tier}RoleId`]}>`,
                inline: true
            }
        )
        .setThumbnail(
            character.picture_url &&
            character.picture_url !== "null"
                ? character.picture_url
                : XPHOLDER_ICON_URL
        )
        .setColor(XPHOLDER_COLOUR)
        .setFooter({
            text: "You can view your characters with /xp"
        });

    if (character.sheet_url && character.sheet_url !== "null") {
        levelUpEmbed.setURL(character.sheet_url);
    }

    await awardChannel.send({
        content: `${player}`,
        embeds: [levelUpEmbed]
    });
}

function shutdown() {
    client.destroy();
    closeGuildDatabases();
    process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

client.login(process.env.DISCORD_TOKEN).catch(console.error);