const { SlashCommandBuilder } = require('@discordjs/builders');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('purge_player')
        .setDescription('*WARNING* Deletes all data on a player [ADMIN]')
        .addUserOption(option => option
            .setName("player")
            .setDescription("The Player Is Getting Purged")
            .setRequired(true))
        .addBooleanOption(option => option
            .setName("public")
            .setDescription("Show This Command To Everyone?")
            .setRequired(false)),

    async execute(guildService, interaction) {
        const player = interaction.options.getUser("player");

        const playerCharacters = await guildService.getAllCharacters(
            player.id
        );

        for (const character of playerCharacters) {
            await guildService.deleteCharacter(character);
        }

        await interaction.editReply('Success!');
    }
};