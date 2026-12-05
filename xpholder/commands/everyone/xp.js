const { SlashCommandBuilder } = require('@discordjs/builders');
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require('discord.js');

const {
    XPHOLDER_RETIRE_COLOUR,
    XPHOLDER_APPROVE_COLOUR,
    XPHOLDER_LEVEL_UP_COLOUR
} = require("../../config.json");

const {
    buildCharacterEmbed,
    getActiveCharacterIndex,
    getTier,
    getLevelInfo
} = require("../../utils");

module.exports = {
    data: new SlashCommandBuilder()
        .setName('xp')
        .setDescription('Shows Player Character XP')
        .addUserOption(option => option
            .setName("player")
            .setDescription("The Player Who's XP Sheet You Want To View")
            .setRequired(false))
        .addBooleanOption(option => option
            .setName("public")
            .setDescription("Show This Command To Everyone?")
            .setRequired(false)),

    async execute(guildService, interaction) {
        const guild = interaction.guild;
        const isPublic = interaction.options.getBoolean("public");
        const user = interaction.options.getUser("player") || interaction.user;
        const player = await guild.members.fetch(user.id);

        const activeCharacterIndex = getActiveCharacterIndex(
            guildService.config,
            [...player.roles.cache.keys()]
        );

        const playerCharacters = await guildService.getAllCharacters(player.id);

        if (!Array.isArray(playerCharacters)) {
            throw new Error("Could not load the player's characters.");
        }

        if (playerCharacters.length === 0) {
            await interaction.editReply(
                `Sorry, ${player} has no active characters.`
            );
            return;
        }

        const characterEmbeds = [];
        let embedCharacterIndex = 0;

        for (const [index, character] of playerCharacters.entries()) {
            if (!character.picture_url) {
                character.picture_url = player.user.displayAvatarURL();
            }

            if (Number(character.character_index) === Number(activeCharacterIndex)) {
                embedCharacterIndex = index;
            }

            characterEmbeds.push(
                buildCharacterEmbed(guildService, player, character, index)
            );
        }

        const canManage = player.id === interaction.user.id && !isPublic;

        const characterButtons = new ActionRowBuilder()
            .addComponents(
                new ButtonBuilder()
                    .setCustomId('xp_previous')
                    .setLabel('<')
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId('xp_next')
                    .setLabel('>')
                    .setStyle(ButtonStyle.Secondary)
            );

        if (canManage) {
            characterButtons.addComponents(
                new ButtonBuilder()
                    .setCustomId('xp_set')
                    .setLabel('Set')
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId('xp_retire')
                    .setLabel('Retire')
                    .setStyle(ButtonStyle.Danger)
            );
        }

        const replyMessage = await interaction.editReply({
            embeds: [characterEmbeds[embedCharacterIndex]],
            components: [characterButtons]
        });

        createButtonEvents(
            guildService,
            interaction,
            player,
            replyMessage,
            playerCharacters,
            characterEmbeds,
            embedCharacterIndex,
            canManage
        );
    }
};

// Keep exactly the tier roles represented by the player's current characters.
async function syncTierRoles(guildService, player, characters) {
    const requiredRoleIds = new Set();
    const configuredRoleIds = new Set();

    for (let tier = 1; tier <= 4; tier++) {
        const roleId = guildService.config[`tier${tier}RoleId`];

        if (roleId && String(roleId) !== "0") {
            configuredRoleIds.add(String(roleId));
        }
    }

    for (const character of characters) {
        const levelInfo = getLevelInfo(
            guildService.levels,
            Number(character.xp)
        );
        const tierInfo = getTier(Number(levelInfo.level));
        const roleId = guildService.config[`tier${tierInfo.tier}RoleId`];

        if (!roleId || String(roleId) === "0") {
            throw new Error(`The Tier ${tierInfo.tier} role is not configured.`);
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

function createButtonEvents(
    guildService,
    interaction,
    player,
    replyMessage,
    playerCharacters,
    characterEmbeds,
    embedCharacterIndex,
    canManage
) {
    const guild = interaction.guild;
    let pageIndex = embedCharacterIndex;
    let retire = false;
    let busy = false;

    const filter = btnInteraction => (
        ['xp_previous', 'xp_next', 'xp_set', 'xp_freeze', 'xp_retire']
            .includes(btnInteraction.customId) &&
        replyMessage.id === btnInteraction.message.id
    );

    if (!interaction.channel) {
        return;
    }

    const collector = interaction.channel.createMessageComponentCollector({
        filter,
        time: 60_000
    });

    collector.on('collect', async btnInteraction => {
        let handling = false;

        try {
            if (btnInteraction.user.id !== interaction.user.id) {
                await btnInteraction.reply({
                    content: "These buttons belong to the person who ran /xp.",
                    ephemeral: true
                });
                return;
            }

            const managing = ['xp_set', 'xp_freeze', 'xp_retire']
                .includes(btnInteraction.customId);

            if (managing && !canManage) {
                await btnInteraction.reply({
                    content: "You can only manage your own characters in a private /xp reply.",
                    ephemeral: true
                });
                return;
            }

            await btnInteraction.deferUpdate();

            if (busy) {
                return;
            }

            busy = true;
            handling = true;

            switch (btnInteraction.customId) {
                case "xp_previous": {
                    retire = false;
                    pageIndex = Math.max(0, pageIndex - 1);

                    await btnInteraction.editReply({
                        embeds: [characterEmbeds[pageIndex]]
                    });
                    break;
                }

                case "xp_next": {
                    retire = false;
                    pageIndex = Math.min(
                        characterEmbeds.length - 1,
                        pageIndex + 1
                    );

                    await btnInteraction.editReply({
                        embeds: [characterEmbeds[pageIndex]]
                    });
                    break;
                }

                case "xp_set": {
                    retire = false;

                    const currentCharacters = await guildService
                        .getAllCharacters(player.id);

                    if (!Array.isArray(currentCharacters)) {
                        throw new Error("Could not load the player's characters.");
                    }

                    const selectedCharacter = currentCharacters.find(
                        character =>
                            character.character_id ===
                            playerCharacters[pageIndex].character_id
                    );

                    if (!selectedCharacter) {
                        throw new Error("This character no longer exists. Run /xp again.");
                    }

                    const currentPlayer = await guild.members.fetch({
                        user: player.id,
                        force: true
                    });

                    const selectedRoleId = String(
                        guildService.config[
                            `character${selectedCharacter.character_index}RoleId`
                        ] || ""
                    );

                    if (!selectedRoleId || selectedRoleId === "0") {
                        throw new Error("The selected character role is not configured.");
                    }

                    const selectedRole = await guild.roles.fetch(selectedRoleId);

                    if (!selectedRole) {
                        throw new Error("The selected character role no longer exists.");
                    }

                    const removeRoles = [];

                    for (
                        let charIndex = 1;
                        charIndex <= Number(guildService.config.characterCount);
                        charIndex++
                    ) {
                        const roleId = String(
                            guildService.config[`character${charIndex}RoleId`] || ""
                        );

                        if (
                            roleId &&
                            roleId !== "0" &&
                            roleId !== selectedRoleId &&
                            currentPlayer.roles.cache.has(roleId)
                        ) {
                            removeRoles.push(roleId);
                        }
                    }

                    if (!currentPlayer.roles.cache.has(selectedRoleId)) {
                        await currentPlayer.roles.add(selectedRoleId);
                    }

                    if (removeRoles.length > 0) {
                        await currentPlayer.roles.remove(removeRoles);
                    }

                    await syncTierRoles(
                        guildService,
                        currentPlayer,
                        currentCharacters
                    );

                    const updatedEmbed = EmbedBuilder.from(
                        characterEmbeds[pageIndex]
                    )
                        .setDescription(
                            "**SUCCESS:** Active character set and tier roles updated."
                        )
                        .setColor(XPHOLDER_APPROVE_COLOUR);

                    await btnInteraction.editReply({
                        embeds: [updatedEmbed]
                    });
                    break;
                }

                case "xp_freeze": {
                    retire = false;

                    const currentPlayer = await guild.members.fetch({
                        user: player.id,
                        force: true
                    });

                    const roleId = guildService.config.xpFreezeRoleId;
                    const role = await guild.roles.fetch(roleId);

                    if (!role) {
                        throw new Error("The XP Freeze role could not be found.");
                    }

                    let freezeMessage;

                    if (currentPlayer.roles.cache.has(role.id)) {
                        await currentPlayer.roles.remove(role);
                        freezeMessage = "Removed";
                    } else {
                        await currentPlayer.roles.add(role);
                        freezeMessage = "Added";
                    }

                    const updatedEmbed = EmbedBuilder.from(
                        characterEmbeds[pageIndex]
                    )
                        .setDescription(
                            `**SUCCESS:** XP Freeze Role ${freezeMessage}`
                        )
                        .setColor(XPHOLDER_LEVEL_UP_COLOUR);

                    await btnInteraction.editReply({
                        embeds: [updatedEmbed]
                    });
                    break;
                }

                case "xp_retire": {
                    if (!retire) {
                        retire = true;

                        const warningEmbed = EmbedBuilder.from(
                            characterEmbeds[pageIndex]
                        )
                            .setDescription(
                                "**WARNING:** Are you sure you want to retire?\n\n" +
                                "Click `Retire` again to retire. Otherwise, " +
                                "click another button to cancel."
                            )
                            .setColor(XPHOLDER_RETIRE_COLOUR);

                        await btnInteraction.editReply({
                            embeds: [warningEmbed]
                        });
                        break;
                    }

                    const awardChannel = await guild.channels.fetch(
                        guildService.config.levelUpChannelId
                    );

                    if (!awardChannel || !awardChannel.isTextBased()) {
                        throw new Error(
                            "The level-up channel could not be found. " +
                            "Ask the server owner to configure it with /edit_config."
                        );
                    }

                    const deleted = await guildService.deleteCharacter(
                        playerCharacters[pageIndex]
                    );

                    if (deleted === false) {
                        throw new Error("Could not retire this character.");
                    }

                    const remainingCharacters = await guildService
                        .getAllCharacters(player.id);

                    if (!Array.isArray(remainingCharacters)) {
                        throw new Error("Could not load the remaining characters.");
                    }

                    const currentPlayer = await guild.members.fetch({
                        user: player.id,
                        force: true
                    });

                    const retiredRoleId = String(
                        guildService.config[
                            `character${playerCharacters[pageIndex].character_index}RoleId`
                        ] || ""
                    );

                    if (
                        retiredRoleId &&
                        retiredRoleId !== "0" &&
                        currentPlayer.roles.cache.has(retiredRoleId)
                    ) {
                        await currentPlayer.roles.remove(retiredRoleId);
                    }

                    await syncTierRoles(
                        guildService,
                        currentPlayer,
                        remainingCharacters
                    );

                    const retiredEmbed = EmbedBuilder.from(
                        characterEmbeds[pageIndex]
                    )
                        .setDescription("**RETIRED**")
                        .setColor(XPHOLDER_RETIRE_COLOUR);

                    await awardChannel.send({
                        content: `${player} <@&${guildService.config.moderationRoleId}>`,
                        embeds: [retiredEmbed]
                    });

                    await btnInteraction.editReply({
                        embeds: [retiredEmbed],
                        components: []
                    });

                    collector.stop("retired");
                    break;
                }
            }
        } catch (error) {
            console.error(error);

            if (btnInteraction.deferred || btnInteraction.replied) {
                await btnInteraction.followUp({
                    content: "The action could not be completed. Please check the bot console.",
                    ephemeral: true
                }).catch(console.error);
            }
        } finally {
            if (handling) {
                busy = false;
            }
        }
    });

    collector.on('end', async () => {
        try {
            await interaction.editReply({ components: [] });
        } catch (error) {
            console.error(error);
        }
    });
}