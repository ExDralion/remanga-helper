/* Presentation of the current account's inventory; no network or mutations. */
(() => {
  const ranks = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'RE', 'EV'];
  const upgradeRanks = ranks.slice(0, 5);
  const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  const matches = (value, query) => normalize(query).split(' ').every(word => normalize(value).includes(word));
  const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
  const compare = (a, b) => collator.compare(String(a || ''), String(b || ''));
  const titleKey = card => card.titleId ? 'id:' + card.titleId : 'name:' + normalize(card.title || card.titleDir);
  const weight = rank => ranks.indexOf(String(rank || '').toUpperCase());
  const fullyAwakened = card => Number(card.awakened) > 0 && !(card.itemIds || []).length;
  function titles(cards) {
    const items = new Map();
    for (const card of cards || []) {
      if (!(Number(card.count) > 0) || !(card.title || card.titleId || card.titleDir)) continue;
      const id = titleKey(card);
      if (!items.has(id)) items.set(id, { id, label: card.title || card.titleDir || '#' + card.titleId });
    }
    return [...items.values()].sort((a, b) => compare(a.label, b.label) || compare(a.id, b.id));
  }
  function filterCards(cards, options = {}) {
    const list = (cards || []).filter(card => Number(card.count) > 0
      && (!options.rank || options.rank === 'all' || card.rank === options.rank)
      && (!options.title || options.title === 'all' || titleKey(card) === options.title)
      && matches([card.name, card.title].filter(Boolean).join(' '), options.query)
      && (!options.hideAwakened || !fullyAwakened(card))
      && (!options.hideEV || card.rank !== 'EV') && (!options.hideRE || card.rank !== 'RE'));
    const tie = (a, b) => compare(a.title, b.title) || compare(a.name, b.name) || Number(a.cardId) - Number(b.cardId);
    return list.sort((a, b) => {
      if (options.sort === 'title') return compare(a.title, b.title) || weight(b.rank) - weight(a.rank) || tie(a, b);
      if (options.sort === 'name') return compare(a.name, b.name) || tie(a, b);
      if (options.sort === 'dups') return Number(b.count) - Number(a.count) || tie(a, b);
      if (options.sort === 'score') return Number(b.score || 0) - Number(a.score || 0) || tie(a, b);
      return (options.sort === 'rank-asc' ? weight(a.rank) - weight(b.rank) : weight(b.rank) - weight(a.rank)) || tie(a, b);
    });
  }
  function upgradeGroups(cards, rank, query = '', title = 'all') {
    if (!upgradeRanks.includes(rank)) return [];
    const groups = new Map(), seen = new Set();
    for (const card of cards || []) {
      if (card.rank !== rank || !card.isUpgradable || card.favorite || !card.titleId || !(Number(card.count) > 0)) continue;
      const key = titleKey(card);
      if (title !== 'all' && key !== title) continue;
      if (!matches(card.title || '#' + card.titleId, query)) continue;
      if (!groups.has(key)) groups.set(key, { titleId: card.titleId, title: card.title || '#' + card.titleId, rank, nextRank: ranks[weight(rank) + 1], entries: [] });
      for (const raw of card.itemIds || []) {
        const id = Number(raw);
        if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
        seen.add(id);
        groups.get(key).entries.push({ id, cardId: card.cardId, name: card.name, title: card.title, image: card.image });
      }
    }
    return [...groups.values()].filter(group => group.entries.length >= 2).map(group => {
      const pairs = [];
      for (let i = 0; i + 1 < group.entries.length; i += 2) pairs.push({ a: group.entries[i], b: group.entries[i + 1] });
      return { ...group, pairs, leftover: group.entries.length % 2 ? group.entries.at(-1) : null };
    }).sort((a, b) => compare(a.title, b.title) || b.pairs.length - a.pairs.length);
  }
  function upgradeTitles(cards, rank = 'all') {
    return titles((rank === 'all' ? upgradeRanks : [rank]).flatMap(r => upgradeGroups(cards, r).map(g => ({ titleId: g.titleId, title: g.title, count: 1 }))));
  }
  const api = { ranks, normalize, matches, titleKey, titles, fullyAwakened, filterCards, upgradeGroups, upgradeTitles };
  globalThis.ReMangaInventoryView = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
