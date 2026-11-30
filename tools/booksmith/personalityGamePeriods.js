function playedAt(tags) {
    const date = (tags.UTCDate || tags.Date || '').match(/^(\d{4})\.(\d{2})\.(\d{2})$/);
    if(!date) return null;
    const time = (tags.UTCTime || tags.StartTime || '').match(/^\d{2}:\d{2}:\d{2}$/)?.[0];
    const stamp = Date.parse(`${date[1]}-${date[2]}-${date[3]}T${time || '12:00:00'}Z`);
    return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === `${date[1]}-${date[2]}-${date[3]}`
        ? stamp : null;
}

const gameStamp = game => playedAt(game.tags || {});

export function gameYears(games, player) {
    const target = player.toLowerCase();
    return [...new Set(games.filter(game => [game.white, game.black].some(name => name.toLowerCase() === target))
        .map(gameStamp).filter(stamp => stamp !== null).map(stamp => new Date(stamp).getUTCFullYear()))].sort((a, b) => b - a);
}

export function periodGames(games, { period = 'all', from = '', to = '', player } = {}) {
    if(period === 'all') return games;
    if(['recent', 'recent-6', 'recent-3', 'recent-1'].includes(period)) {
        const dated = games.filter(game => !player || [game.white, game.black].some(name => name.toLowerCase() === player.toLowerCase()))
            .map(gameStamp).filter(stamp => stamp !== null);
        if(!dated.length) return [];
        const latest = dated.reduce((latest, stamp) => Math.max(latest, stamp), -Infinity), start = new Date(latest);
        if(period === 'recent') start.setUTCFullYear(start.getUTCFullYear() - 1);
        else {
            const day = start.getUTCDate();
            start.setUTCDate(1);
            start.setUTCMonth(start.getUTCMonth() - Number(period.slice(7)));
            const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
            start.setUTCDate(Math.min(day, lastDay));
        }
        return games.filter(game => { const stamp = gameStamp(game); return stamp !== null && stamp >= start.getTime() && stamp <= latest; });
    }
    const start = period === 'custom' ? (from ? Date.parse(`${from}T00:00:00Z`) : -Infinity)
        : Date.UTC(Number(period), 0, 1);
    const end = period === 'custom' ? (to ? Date.parse(`${to}T23:59:59.999Z`) : Infinity)
        : Date.UTC(Number(period) + 1, 0, 1) - 1;
    if(Number.isNaN(start) || Number.isNaN(end) || start > end)
        throw new Error('Choose a valid date range.');
    return games.filter(game => { const stamp = gameStamp(game); return stamp !== null && stamp >= start && stamp <= end; });
}
