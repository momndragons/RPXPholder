const { SlashCommandBuilder } = require('@discordjs/builders');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('edit_levels')
        .setDescription('Changes XP Needed To Level Up In Server Database! [ ADMIN ]')

        .addIntegerOption(option => option
            .setName("level")
            .setDescription("A Level To Be Edited")
            .setMinValue(1)
            .setMaxValue(20)
            .setRequired(true))

        .addIntegerOption(option => option
            .setName("xp_to_next")
            .setDescription("Amount Of XP Required To Level Up")
            .setMinValue(0)
            .setRequired(true))

        .addBooleanOption(option => option
            .setName("public")
            .setDescription("Show This Command To Everyone?")
            .setRequired(false)),

    async execute(guildService, interaction) {
        const level = interaction.options.getInteger("level");
        const xpToNext = interaction.options.getInteger("xp_to_next");

        await guildService.updateLevel(level, xpToNext);

        await interaction.editReply("Success!");
    }
};