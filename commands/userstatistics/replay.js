const {
    SlashCommandBuilder,
    MessageFlags,
    ContainerBuilder,
    TextDisplayBuilder,
    InteractionContextType,
    ApplicationIntegrationType,
    SeparatorBuilder,
} = require("discord.js");

const {
    formatNumber,
    countryCodeToEmoji,
    formatPreciseTime,
    getModCombos,
    formatISOString,
    formatUsername,
    buildPageSelectRow,
    addStatComparisonField,
} = require("../../helpers/formatters");const { getEmoji } = require('../../helpers/emojis');
const { getUser } = require('../../helpers/getuser');
const { fetchCached } = require('../../helpers/fetch');


module.exports = {
    data: new SlashCommandBuilder()
        .setName('analyzereplay')
        .setContexts(InteractionContextType.BotDM, InteractionContextType.Guild, InteractionContextType.PrivateChannel)
        .setIntegrationTypes(ApplicationIntegrationType.UserInstall)
        .setDescription('Analyzes a TETR.IO replay file uploaded by the user.')
        .addAttachmentOption(option =>
            option.setName('file')
                .setDescription('A replay file to analyze (.ttr format).')
                .setRequired(false))
        .addStringOption(option =>
            option.setName('link')
                .setDescription('A link to a replay.')
                .setRequired(false)),

    async execute(interaction) {
        // show "Bot is thinking..." to avoid interaction timeout
        await interaction.deferReply();

        const replayAttachment = interaction.options.getAttachment('file');
        const replayLink = interaction.options.getString('link');

        if (!replayAttachment && !replayLink) {
            return interaction.editReply({ content: 'Please provide a replay file or a link.' });
        }

        if (replayAttachment && replayLink) {
            return interaction.editReply({ content: 'Please provide either a replay file or a link, not both.' });
        }

        let replay;
        let isLeague = false;

        if (replayLink) {

            const replayLinkRegex = /^https:\/\/tetr\.io\/#R:[A-Za-z0-9]+$/i;

            if (!replayLinkRegex.test(replayLink)) {
                return interaction.editReply({ content: 'Please provide a valid TETR.IO replay link.' });
            }

            const user = await getUser('me', interaction);

            if (user === 'no such user') {
                return interaction.editReply({
                    content: 'Your Discord account is not linked to a TETR.IO account.'
                });
            }

            if (user === 'server error') {
                return interaction.editReply({
                    content: 'I had an issue accessing the TETR.IO servers. Please try again later.'
                });
            }

            const replayModes = ['zenith', 'zenithex', '40l', 'blitz', 'league'];
            const replayRecords = {};

            for (const mode of replayModes) {
                const response = await fetchCached(
                    `https://ch.tetr.io/api/users/${user._id}/records/${mode}/recent?limit=100`
                );

                if (!response.success) {
                    return interaction.editReply({
                        content: 'I had an issue loading connecting to the API! Please try again later.'
                    });
                }

                replayRecords[mode] = response.data?.entries ?? [];
            }

            
            const replayId = replayLink.match(/^https:\/\/tetr\.io\/#R:([A-Za-z0-9]+)$/i)?.[1];

            const match = Object.entries(replayRecords)
                .flatMap(([mode, records]) => records.map(record => ({ mode, record })))
                .find(({ record }) => record.replayid === replayId);

            if (!match) {
                return interaction.editReply({
                    content: 'I couldn\'t find this replay! It either expired or doesn\'t exist.'
                });
            }

            replay = match.record;
        } else if (replayAttachment) {
            if (replayAttachment.name.toLowerCase().endsWith('.ttrm')) {
                isLeague = true;
            } else if (!replayAttachment.name.toLowerCase().endsWith('.ttr')) {
                return interaction.editReply({ content: 'Please upload a valid .ttr or .ttrm replay file.' });
            }

            const response = await fetch(replayAttachment.url);
            if (!response.ok) {
                throw new Error(`Failed to fetch replay file: ${response.statusText}`);
            }

            const arrayBuffer = await response.arrayBuffer();
            const replayDataBuffer = Buffer.from(arrayBuffer);

            // Parse the file as JSON.
            try {
                replay = JSON.parse(replayDataBuffer.toString());
            } catch {
                return interaction.editReply({ content: 'The uploaded replay file is not valid JSON.' });
            }
        }

        if (replayLink) {
            const stats = replay.results?.stats ?? {};
            const aggregateStats = replay.results?.aggregatestats ?? {};
            const formatStat = (value, decimals = 0) =>
                Number.isFinite(value) ? formatNumber(value, decimals) : 'N/A';
            let summaryLines = [];

            if (replay.gamemode === 'league') {
                const players = replay.results?.leaderboard ?? [];
                summaryLines = players.map(player =>
                    `**${player.username}**: ${formatStat(player.stats?.pps, 2)} PPS | ${formatStat(player.stats?.apm, 2)} APM | ${formatStat(player.stats?.vsscore, 2)} VS`
                );
                if (players.length === 2) {
                    summaryLines.unshift(`**Score:** ${players[0].wins}-${players[1].wins}`);
                }
            } else if (replay.gamemode === '40l') {
                summaryLines = [
                    `**Time:** ${Number.isFinite(stats.finaltime) ? formatPreciseTime(stats.finaltime) : 'N/A'}`,
                    `**PPS:** ${formatStat(aggregateStats.pps, 2)}`,
                    `**Finesse faults:** ${formatStat(stats.finesse?.faults)}`,
                ];
            } else if (replay.gamemode === 'blitz') {
                summaryLines = [
                    `**Score:** ${formatStat(stats.score)}`,
                    `**PPS:** ${formatStat(aggregateStats.pps, 2)}`,
                    `**Finesse faults:** ${formatStat(stats.finesse?.faults)}`,
                ];
            } else if (replay.gamemode === 'zenith' || replay.gamemode === 'zenithex') {
                summaryLines = [
                    `**Altitude:** ${formatStat(stats.zenith?.altitude, 1)}m`,
                    `**PPS:** ${formatStat(aggregateStats.pps, 2)}`,
                    `**APM:** ${formatStat(aggregateStats.apm, 2)}`,
                    `**VS Score:** ${formatStat(aggregateStats.vsscore, 2)}`,
                ];
            }

            const title = `[Replay ${replay.replayid} (${replay.gamemode})](https://tetr.io/#R:${replay.replayid})`;
            return interaction.editReply({
                content: `### ${title} -> Record Summary\n${summaryLines.join('\n')}\n\nSubmitted ${formatISOString(replay.ts)}`,
            });
        }

        const hasCommonStructure = replay && Array.isArray(replay.users) && replay.replay; //this is stupid
        const hasValidMode = isLeague || replay?.gamemode;

        if (!hasCommonStructure || !hasValidMode) {
            return interaction.editReply({
                content: 'The uploaded file does not appear to be a valid TETR.IO replay.'
            });
        }

        const replayData = replay.replay;

        let replayid = replay.id;
        if (replayid === null) {
            replayid = "";
        }


        //i hate league why did you have to do a different format :aysm:
        //i mean fair because there's different rounds but still :(
        if (isLeague) {
            const leaderboard = replayData.leaderboard;
            const rounds = replayData.rounds;

            if (!Array.isArray(leaderboard) || !Array.isArray(rounds) || leaderboard.length !== 2 || rounds.length === 0) {
                return interaction.editReply({
                    content: "This League replay has an unsupported structure."
                });
            }

            const formattedDate = formatISOString(replay.ts);

            //overview stuff

            const [player1, player2] = leaderboard;

            let scoreString = `**🏆 ${player1.username.toUpperCase()} ${player1.wins}**-${player2.wins} ${player2.username.toUpperCase()}`

            if (player1.wins < player2.wins) {
                scoreString = `${player1.username.toUpperCase()} ${player1.wins}-**${player2.wins} ${player2.username.toUpperCase()}** 🏆`
            }

            const userSuffix =
            `${formatUsername(player1.username)} vs ${formatUsername(player2.username)} | ${formattedDate}`;

            let title = `[Replay ${replayid} (League)](https://tetr.io/#R:${replayid})`

            if (replayid === "") {
                title = `Replay (League)`;
            }

            const leagueOverviewContainer = new ContainerBuilder()
                .setAccentColor(0x80ffc4)
                .addTextDisplayComponents(
                    new TextDisplayBuilder()
                        .setContent(`### __${title} -> Overview__
${scoreString}

**${player1.username.toUpperCase()}**
- ${formatNumber(player1.stats.pps, 2)} PPS | ${formatNumber(player1.stats.apm, 2)} APM | ${formatNumber(player1.stats.vsscore, 2)} VS Score
- Sent ${formatNumber(player1.stats.garbagesent)} | Received ${formatNumber(player1.stats.garbagereceived)}

**${player2.username.toUpperCase()}**
- ${formatNumber(player2.stats.pps, 2)} PPS | ${formatNumber(player2.stats.apm, 2)} APM | ${formatNumber(player2.stats.vsscore, 2)} VS Score
- Sent ${formatNumber(player2.stats.garbagesent)} | Received ${formatNumber(player2.stats.garbagereceived)}

${userSuffix}`)
                );

            //rounds
            const roundLines = rounds.map((round, index) => {
                const roundPlayer1 = round.find(player => player.id === player1.id);
                const roundPlayer2 = round.find(player => player.id === player2.id);

                if (!roundPlayer1 || !roundPlayer2) {
                    return `**Round ${index + 1}**\n- Round data unavailable`;
                }

                const roundWinner = roundPlayer1.alive
                    ? roundPlayer1
                    : roundPlayer2.alive
                        ? roundPlayer2
                        : null;

                const duration = Math.max(
                    roundPlayer1.lifetime,
                    roundPlayer2.lifetime
                );

                const winnerText = roundWinner
                    ? `${roundWinner.username.toUpperCase()} won`
                    : "No winner";

                return `**Round ${index + 1} — ${winnerText} in ${formatPreciseTime(duration)}**
            - **${player1.username.toUpperCase()}:** ${formatNumber(roundPlayer1.stats.pps, 2)} PPS | ${formatNumber(roundPlayer1.stats.apm, 2)} APM | ${formatNumber(roundPlayer1.stats.vsscore, 2)} VS | ${formatNumber(roundPlayer1.stats.garbagesent)} sent
            - **${player2.username.toUpperCase()}:** ${formatNumber(roundPlayer2.stats.pps, 2)} PPS | ${formatNumber(roundPlayer2.stats.apm, 2)} APM | ${formatNumber(roundPlayer2.stats.vsscore, 2)} VS | ${formatNumber(roundPlayer2.stats.garbagesent)} sent`;
            }).join("\n\n");

            const leagueRoundsContainer = new ContainerBuilder()
                .setAccentColor(0xffb980)
                .addTextDisplayComponents(
                    new TextDisplayBuilder()
                        .setContent(`### __${title} -> Rounds__
${roundLines}

${userSuffix}`)
                );

            const player1PerformanceContainer = new ContainerBuilder()
                .setAccentColor(0x80ffc4)
                .addTextDisplayComponents(
                    new TextDisplayBuilder()
                        .setContent(`### __${title} -> Performance -> ${formatUsername(player1.username)}__s\n\n`)
                );

            await addStatComparisonField(
                player1PerformanceContainer,
                'league/pps',
                'Pieces Per Second',
                player1.stats.pps,
                null,
                { decimals: 3 }
            );

            await addStatComparisonField(
                player1PerformanceContainer,
                'league/apm',
                'Attack Per Minute',
                player1.stats.apm,
                null,
                { decimals: 2 }
            );

            await addStatComparisonField(
                player1PerformanceContainer,
                'league/vs',
                'VS Score',
                player1.stats.vsscore,
                null,
                { decimals: 2 }
            );

            player1PerformanceContainer.addTextDisplayComponents(
                new TextDisplayBuilder().setContent(userSuffix)
            );


            const player2PerformanceContainer = new ContainerBuilder()
                .setAccentColor(0x80ffc4)
                .addTextDisplayComponents(
                    new TextDisplayBuilder()
                        .setContent(`### __${title} -> Performance -> ${formatUsername(player2.username)}__\n\n`)
                );

            await addStatComparisonField(
                player2PerformanceContainer,
                'league/pps',
                'Pieces Per Second',
                player2.stats.pps,
                null,
                { decimals: 3 }
            );

            await addStatComparisonField(
                player2PerformanceContainer,
                'league/apm',
                'Attack Per Minute',
                player2.stats.apm,
                null,
                { decimals: 2 }
            );

            await addStatComparisonField(
                player2PerformanceContainer,
                'league/vs',
                'VS Score',
                player2.stats.vsscore,
                null,
                { decimals: 2 }
            );

            player2PerformanceContainer.addTextDisplayComponents(
                new TextDisplayBuilder().setContent(userSuffix)
            );
            

            //pages
            const pages = [
                leagueOverviewContainer,
                leagueRoundsContainer,
                player1PerformanceContainer,
                player2PerformanceContainer,
            ];

            const labels = [
                "Overview",
                "Rounds",
                `${player1.username.toUpperCase()} - Performance`,
                `${player2.username.toUpperCase()} - Performance`,
            ];

            const key = interaction.id;
            const commandName = "analyzereplay";

            pages.forEach((container, pageIndex) => {
                container
                    .addSeparatorComponents(
                        new SeparatorBuilder(),
                    )
                    .addActionRowComponents(
                        buildPageSelectRow({
                            commandName,
                            key,
                            labels,
                            activeIndex: pageIndex,
                        }),
                    );
            });

            interaction.client.pageData.set(key, {
                commandName,
                ownerId: interaction.user.id,
                pages,
                labels,
                currentPage: 0,
                ttlMs: 10 * 60 * 1000,
                expiresAt: Date.now() + 10 * 60 * 1000,
                useComponentsV2: true,
            });

            await interaction.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [pages[0]],
            });
            
        } else {
            const replayStats = replayData.results.stats;

            //initially define list of pages 
            let pages;

            //check the gamemode
            let gamemode = "Unknown";
            if (replay.gamemode === 'zenith') gamemode = "Quick Play";
            if (replay.gamemode === 'zenithex') gamemode = "Quick Play EX";
            if (replay.gamemode === '40l') gamemode = "40 Lines";
            if (replay.gamemode === 'blitz') gamemode = "Blitz";

            // common stats

            // first check if replay is expired
            // there might be a easier way to do this?
            let replayLinkFormat = `[Replay ${replayid} (${gamemode})](https://tetr.io/#R:${replayid})`;

            // 1792972800000 - 1792368000000
            // = 604800000
            // time between resets 

            // reset starts 259200000 after 0

            const currentTime = Date.now();

            let timeOfReplay = new Date(replay.ts);
            timeOfReplay = timeOfReplay.getTime();

            if (currentTime - timeOfReplay > 604800000) {
                replayLinkFormat = `Replay ${replayid} (${gamemode})`
            }

            /*
            if (expired?) {
                replayLinkFormat = `Replay ${replayid} (${gamemode})`
            }*/


            const formattedDate = formatISOString(replay.ts);
            const finesse = replayStats.finesse ? (replayStats.finesse.perfectpieces / replayStats.piecesplaced) : -1;

            const inputCounts = {};
            for (const h of ["hardDrop", "softDrop", "hold", "moveLeft", "moveRight", "rotateCW", "rotateCCW", "rotate180"]) inputCounts[h] = 0;
            for (const frameEvent of replayData.events) {
                if (frameEvent.type === 'keydown') {
                    inputCounts[frameEvent.data.key]++;
                }
            }
            const handling = replayData.options.handling;
            const inputCountComponents = [
                new TextDisplayBuilder().setContent(`${getEmoji("top")}**Placed ${formatNumber(replayStats.piecesplaced)} pieces**
${getEmoji("mid")}Held ${formatNumber(replayStats.holds)} pieces
${getEmoji("mid")}Pressed ${formatNumber(replayStats.inputs)} inputs
${getEmoji("mid")}⇊ ${formatNumber(inputCounts.hardDrop)} | ⇃ ${formatNumber(inputCounts.softDrop)} | ⇄ ${formatNumber(inputCounts.hold)}
${getEmoji("mid")}← ${formatNumber(inputCounts.moveLeft)} | → ${formatNumber(inputCounts.moveRight)}
${getEmoji("mid")}↶ ${formatNumber(inputCounts.rotateCCW)} | ↷ ${formatNumber(inputCounts.rotateCW)} | ⟳ ${formatNumber(inputCounts.rotate180)}
${getEmoji("mid")}${handling.arr}F ARR | ${handling.das}F DAS | ${handling.sdf === 41 ? "∞" : handling.sdf}x SDF`),

                new TextDisplayBuilder().setContent(`${getEmoji("top")}**Cleared ${formatNumber(replayStats.lines)} lines**
${getEmoji("mid")}${replayStats.clears.singles} singles (${(replayStats.clears.tspinsingles ?? 0) + (replayStats.clears.minitspinsingles ?? 0)} spins) 
${getEmoji("mid")}${replayStats.clears.doubles} doubles (${(replayStats.clears.tspindoubles ?? 0) + (replayStats.clears.minitspindoubles ?? 0)} spins) 
${getEmoji("mid")}${replayStats.clears.triples} triples (${(replayStats.clears.tspintriples?? 0) + (replayStats.clears.minitspintriples ?? 0)} spins)
${getEmoji("mid")}${replayStats.clears.quads} quads`)]
            if (finesse !== -1) {
                inputCountComponents.push(
                    new TextDisplayBuilder().setContent(`
${getEmoji("top")}**Had ${formatNumber(finesse * 100, 2)}% finesse**
${getEmoji("mid")}Reached a ${replayStats.finesse.combo} chain
${getEmoji("mid")}Made ${replayStats.finesse.faults} faults
${getEmoji("mid")}Placed ${replayStats.finesse.perfectpieces} pieces perfectly`)
                )
            }

            let performanceDisclaimer = "";
            // skips the "compared to rank" line for performance tab
            // TODO maybe add an API call here to get an actual rank
            const effectiveRank = null;

            const userSuffix = `\n${formatUsername(replay.users[0].username)} ${countryCodeToEmoji(replay.users[0].country)} | ${formattedDate}`;

            const performanceEmbed = new ContainerBuilder()
                .setAccentColor(0x80ffc4)
                .addTextDisplayComponents(
                    new TextDisplayBuilder()
                        .setContent(`### __${replayLinkFormat} -> Performance__${performanceDisclaimer}\n${userSuffix}`)
                )


            //=== For each gamemode, create a list of pages ===
            // Zenith gamemode :3
            // expert and normal are together because their stats are extremely similar
            if (replay.gamemode === "zenith" || replay.gamemode === "zenithex") {     
                const combos = getModCombos(replayData.options.zenith_mods)

                const emojis = combos.emojis || "";
                const flavour = combos.flavour || "";
                const foundEntry = combos.name || "";
                const mods = combos.mods || [];

                let modString = `${emojis} **${foundEntry}**\n-# *${flavour}*`

                if (mods.length === 0) {
                    modString = ``
                }

                // human-friendly mod names
                const modNames = {
                    nohold: 'No Hold',
                    doublehole: 'Double Hole',
                    messy: 'Messy',
                    allspin: 'All-Spin',
                    gravity: 'Gravity',
                    invisible: 'Invisible',
                    expert: 'Expert',
                    volatile: 'Volatile'
                }

                const modNamesList = mods.slice().reverse().map(m => modNames[m] || m).join(', ');


                if (mods.length > 0 && !foundEntry) {
                    modString = `${emojis}\n-# ${modNamesList}`
                }

                const zenithStats = replayStats.zenith;

                // silly performance stuff idk
                const height = zenithStats.altitude;
                const pps = replayData.results.aggregatestats.pps;
                const apm = replayData.results.aggregatestats.apm;
                const climbSpeed = zenithStats.rank;
                const btb = replayStats.topbtb - 1;
                const app = replayStats.garbage.attack / replayStats.piecesplaced;

                //check if zenith expert
                const zenithMods = Array.isArray(replayData.options?.zenith_mods) ? replayData.options.zenith_mods : [];
                const isExpertMod = mods.includes('expert');

                // time for performance strings yay!
                const zenithVer = isExpertMod ? 'zenithEx' : 'zenith';
                await addStatComparisonField(performanceEmbed, `${zenithVer}/height`, 'Meters', height, effectiveRank, { decimals: 1 });
                await addStatComparisonField(performanceEmbed, `${zenithVer}/pps`, 'Pieces Per Second', pps, effectiveRank, { decimals: 3 });
                await addStatComparisonField(performanceEmbed, `${zenithVer}/apm`, 'Attack Per Minute', apm, effectiveRank, { decimals: 2 });

                if (!zenithMods.includes('expert_reversed')) {
                    await addStatComparisonField(performanceEmbed, `${zenithVer}/climbSpeed`, 'Average Climb Speed', climbSpeed, effectiveRank, { decimals: 3 });
                }

                await addStatComparisonField(performanceEmbed, `${zenithVer}/btb`, 'Highest Back-to-Back', btb, effectiveRank, { decimals: 0 });
                await addStatComparisonField(performanceEmbed, `${zenithVer}/app`, 'Attack Per Piece', app, effectiveRank, { decimals: 3 });
                await addStatComparisonField(performanceEmbed, `${zenithVer}/finesse`, 'Finesse', finesse, effectiveRank, { isPercentage: true });

                // don't show a warning if the only mod is "expert"
                if (mods.length > 0 && !(mods.length === 1 && isExpertMod)) {
                    if (isExpertMod) {
                        performanceDisclaimer = `\n-# ${getEmoji("windup_4")} These stats are based off of Expert Quick Play runs without other mods! Be wary when comparing.`;
                    } else {
                        performanceDisclaimer = `\n-# ${getEmoji("windup_4")} These stats are based off of Quick Play runs without mods! Be wary when comparing.`;
                    }
                }

                //full page
                const stats = replayStats;
                const garbageStats = replayStats.garbage;


                pages = [
                    new ContainerBuilder()
                        .setAccentColor(0x80ff80)
                        .addTextDisplayComponents(
                            new TextDisplayBuilder()
                                .setContent(`### __${replayLinkFormat} -> Overview__
${modString}
${getEmoji("top")}**Finished in ${framesToTime(replayData.frames)}**
${getEmoji("mid")}${formatNumber(pps,2)} PPS
${getEmoji("mid")}${formatNumber(apm,2)} APM
${getEmoji("mid")}${formatNumber(replayData.results.aggregatestats.vsscore,2)} VS Score
${getEmoji("mid")}${formatNumber(finesse * 100, 2)}% Finesse | ${replayStats.finesse.faults} Faults`),
                            new TextDisplayBuilder()
                                .setContent(`${getEmoji("top")}**Climbed ${formatNumber(height, 1)}m (Floor ${zenithStats.floor})**
${getEmoji("mid")}Reached ${formatNumber(zenithStats.peakrank, 2)} climb speed, averaged ${formatNumber(zenithStats.rank, 2)}
${getEmoji("mid")}Reached ${(replayStats.topbtb) - 1} B2B`),
                            new TextDisplayBuilder()
                                .setContent(`${getEmoji("top")}**KO'd ${replayStats.kills} players**
${getEmoji("mid")}Sent ${formatNumber(garbageStats.sent)} lines 
${getEmoji("mid")}Received ${formatNumber(garbageStats.received)} lines
${userSuffix}`)
                        ),

                    new ContainerBuilder()
                        .setAccentColor(0xffb980)
                        .addTextDisplayComponents(
                            new TextDisplayBuilder()
                                .setContent(`### __${replayLinkFormat} -> Full__`),
                            ...inputCountComponents,
                            new TextDisplayBuilder()
                                .setContent(`${getEmoji("top")}**Sent ${formatNumber(garbageStats.sent)} garbage lines**
${getEmoji("mid")}Recieved ${formatNumber(garbageStats.received)}
${getEmoji("mid")}Cleared ${formatNumber(garbageStats.cleared)}
${getEmoji("mid")}Generated ${formatNumber(garbageStats.attack)} total attack
${getEmoji("mid")}Sent a ${formatNumber(garbageStats.maxspike)} spike`),
                            new TextDisplayBuilder()
                                .setContent(`${getEmoji("top")}**Scored ${formatNumber(stats.score)} points**
${getEmoji("mid")}Reached a ${stats.topcombo} combo
${getEmoji("mid")}Reached a ${(stats.topbtb) - 1} Back-to-Back chain
${userSuffix}`)
                        ),
                    new ContainerBuilder()
                        .setAccentColor(0xff80d9)
                        .addTextDisplayComponents(
                            new TextDisplayBuilder()
                                .setContent(`### __${replayLinkFormat} -> Splits__
${splitFormat(zenithStats.splits)}
    ${userSuffix}`)
                        ),
                ]
            } else if (replay.gamemode === '40l') {

                // silly performance stuff idk
                const time = replayStats.finaltime;
                const pps = replayData.results.aggregatestats.pps;
                const kpp = replayStats.inputs / replayStats.piecesplaced;
                const kps = replayStats.inputs / (time / 1000);

                await addStatComparisonField(performanceEmbed, 'sprint/time', 'Time', time, effectiveRank, { lowerIsBetter: true, isTime: true });
                await addStatComparisonField(performanceEmbed, 'sprint/pps', 'Pieces Per Second', pps, effectiveRank, { decimals: 3 });
                await addStatComparisonField(performanceEmbed, 'sprint/kpp', 'Keys Per Piece', kpp, effectiveRank, { decimals: 3, lowerIsBetter: true });
                await addStatComparisonField(performanceEmbed, 'sprint/kps', 'Keys Per Second', kps, effectiveRank, { decimals: 3 });
                await addStatComparisonField(performanceEmbed, 'sprint/finesse', 'Finesse', finesse, effectiveRank, { isPercentage: true });

                pages = [
                    new ContainerBuilder()
                        .setAccentColor(0x80ff80)
                        .addTextDisplayComponents(
                            new TextDisplayBuilder()
                                .setContent(`### __${replayLinkFormat} -> Overview__
${getEmoji("top")}**Finished in ${formatPreciseTime(time)}**
${getEmoji("mid")}${formatNumber(pps, 2)} PPS
${getEmoji("mid")}${formatNumber(kpp, 2)} Keys Per Piece
${getEmoji("mid")}${formatNumber(kps, 2)} Keys Per Second
${getEmoji("mid")}${formatNumber(finesse * 100, 2)}% Finesse | ${replayStats.finesse.faults} Faults
${userSuffix}
    `)
                        ),
                    new ContainerBuilder()
                        .setAccentColor(0xffb980)
                        .addTextDisplayComponents(
                            new TextDisplayBuilder()
                                .setContent(`### __${replayLinkFormat} -> Full__`),
                            ...inputCountComponents,
                            new TextDisplayBuilder()
                                .setContent(`${userSuffix}`)
                        ),
                ]
            } else if (replay.gamemode === 'blitz') {
                const score = replayStats.score;
                const pps = replayData.results.aggregatestats.pps;
                const spp = score / replayStats.piecesplaced;

                await addStatComparisonField(performanceEmbed, 'blitz/score', 'Score', score, effectiveRank, { decimals: 0 });
                await addStatComparisonField(performanceEmbed, 'blitz/pps', 'Pieces Per Second', pps, effectiveRank, { decimals: 3 });
                await addStatComparisonField(performanceEmbed, 'blitz/spp', 'Score Per Piece', spp, effectiveRank, { decimals: 2 });
                await addStatComparisonField(performanceEmbed,"blitz/finesse", "Finesse", finesse, effectiveRank, { isPercentage: true });

                pages = [
                    new ContainerBuilder()
                        .setAccentColor(0x80ff80)
                        .addTextDisplayComponents(
                            new TextDisplayBuilder()
                                .setContent(`### __${replayLinkFormat} -> Overview__
${getEmoji("top")}**Scored ${formatNumber(score)} points**
${getEmoji("mid")}${formatNumber(pps, 2)} PPS
${getEmoji("mid")}${formatNumber(spp, 2)} Points Per Piece
${getEmoji("mid")}${formatNumber(finesse * 100, 2)}% Finesse | ${replayStats.finesse.faults} Faults
${userSuffix}
    `)
                        ),

                    new ContainerBuilder()
                        .setAccentColor(0xffb980)
                        .addTextDisplayComponents(
                            new TextDisplayBuilder()
                                .setContent(`### __${replayLinkFormat} -> Full__`),
                            ...inputCountComponents,
                            new TextDisplayBuilder()
                                .setContent(`${userSuffix}`)
                        ),
                ]              
            
            } else {
                return interaction.editReply({content: 'This type of replay file has not been accounted for yet, please contact the developers if you believe this is a mistake.'})
            }
            
            if (performanceDisclaimer) {
                performanceEmbed.addTextDisplayComponents(
                    new TextDisplayBuilder()
                        .setContent(performanceDisclaimer),
                );
            }

            pages.push(performanceEmbed);

            const key = interaction.id;
            const commandName = "analyzereplay";

            const labels =
                pages.length === 4
                    ? ["Overview", "Full", "Splits", "Performance"]
                    : ["Overview", "Full", "Performance"];

            // Add the page dropdown to every container.
            pages.forEach((container, pageIndex) => {
                container
                    .addSeparatorComponents(
                        new SeparatorBuilder(),
                    )
                    .addActionRowComponents(
                        buildPageSelectRow({
                            commandName,
                            key,
                            labels,
                            activeIndex: pageIndex,
                        }),
                    );
            });

            interaction.client.pageData.set(key, {
                commandName,
                ownerId: interaction.user.id,
                pages,
                labels,
                currentPage: 0,
                ttlMs: 10 * 60 * 1000,
                expiresAt: Date.now() + 10 * 60 * 1000,
                useComponentsV2: true,
            });

            await interaction.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [pages[0]],
            });
        }
    }
};

function framesToTime(frames) {
    const fps = 60; // frames per second (wow really genius)
    const totalSeconds = frames / fps;

    const minutes = Math.floor(totalSeconds / 60);
    const seconds = Math.floor(totalSeconds % 60);
    const milliseconds = Math.floor((totalSeconds % 1) * 1000);

    // Format as MM:SS.MSMS
    const formattedTime = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
    return formattedTime;
}

function splitFormat(splits) {
    if (!Array.isArray(splits) || splits.length === 0) return 'No splits available';

    const fmt = (ms) => {
        if (typeof ms !== 'number' || ms <= 0) return '0:00.000';
        const totalMs = Math.max(0, Math.floor(ms));
        const hours = Math.floor(totalMs / 3600000);
        const minutes = Math.floor((totalMs % 3600000) / 60000);
        const seconds = Math.floor((totalMs % 60000) / 1000);
        const milliseconds = totalMs % 1000;
        if (hours > 0) {
            return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
        }
        return `${minutes}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
    };

    const floors = [
        "`Floor 1: Hall of Beginnings` `-----`",
        "`Floor 2: The Hotel` `--------------`",
        "`Floor 3: The Casino` `-------------`",
        "`Floor 4: The Arena` `--------------`",
        "`Floor 5: The Museum` `-------------`",
        "`Floor 6: Abandoned Offices` `------`",
        "`Floor 7: The Laboratory` `---------`",
        "`Floor 8: The Core` `---------------`",
        "`Floor 9: Corruption` `-------------`",
        "`Floor 10: Platform of the Gods` `--`"
    ];

    const lines = [];
    for (let idx = 0; idx < splits.length; idx++) {
        const totalMs = splits[idx];
        if (!totalMs || typeof totalMs !== 'number' || totalMs <= 0) {
            lines.push(`${floors[idx]} \`x:xx:xxx\``);
            break;
        }
        const prevTime = idx === 0 ? 0 : (splits[idx - 1] || 0);
        const delta = totalMs - prevTime;
        lines.push(`${floors[idx]} \`${fmt(delta)}\` \`${fmt(totalMs)}\``);
    }

    return lines.join('\n');
}