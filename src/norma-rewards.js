(() => {
  const positive = value => Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0);
  const factor = value => positive(value) || 1;
  const boost = value => 1 + Number((positive(value) / 100).toFixed(2));

  function multiplier(profile = {}, club = null) {
    const level = factor(club?.level_info?.bonuses?.coins_chance_multiplier);
    const regression = boost(club?.regression?.bonuses?.coins_boost);
    const perkRows = Array.isArray(club?.perks) ? club.perks : [];
    const perks = perkRows.map(perk => perk.bonuses).filter(Boolean);
    // Match the site's guild bonuses calculation: every purchased perk is a
    // separate factor, including the rows for earlier levels of the same perk.
    const perkFactor = perks.reduce((total, bonus) => total * boost(bonus.coins_boost), 1);
    const guild = level * regression * perkFactor;
    const sub = profile.is_premium ? 2 : 1;
    return { guild, sub, total: guild * sub, level, regression, perks: perkFactor,
      guildName: profile.main_club?.name || '', guildLevel: Math.max(0, ...perkRows.filter(p => positive(p.bonuses?.coins_boost)).map(p => positive(p.level))),
      isPremium: Boolean(profile.is_premium), ok: !profile.main_club?.dir || Boolean(club) };
  }

  function forecast({ today, day, multiplier = {}, commentsTarget = 10, readingEnabled = true, readingDone = false, balance = null } = {}) {
    const verified = Boolean(today?.ok && today.day === day);
    const ledger = verified ? today : {};
    const readingComplete = verified && readingDone && positive(ledger.readingEvents) > 0;
    const mult = factor(multiplier.total);
    const rate = (type, sum, events, fallback) => {
      const latest = (Array.isArray(ledger.credits) ? ledger.credits : []).find(row => Number(row.ty) === type && positive(row.am));
      return latest ? positive(latest.am) : positive(events) ? positive(sum) / positive(events) : fallback;
    };
    // Rates from billing already include buffs. These defaults are estimates
    // until actual credits arrive; the reading plateau remains server-verified.
    const readingRate = rate(27, ledger.readingSum, ledger.readingEvents, Math.ceil(3 * mult));
    const commentRate = rate(26, ledger.commentSum, ledger.commentEvents, Math.ceil(6 * mult));
    const readingEarned = positive(ledger.readingSum), commentEarned = positive(ledger.commentSum);
    const loginEarned = positive(ledger.giftByType?.['28']);
    const reading = readingEarned + (readingEnabled && !readingComplete ? Math.max(0, 20 - positive(ledger.readingEvents)) * readingRate : 0);
    const comments = commentEarned + Math.max(0, Math.min(10, positive(commentsTarget)) - positive(ledger.commentEvents)) * commentRate;
    const login = loginEarned || Math.floor(20 * mult);
    const total = Math.round(reading + comments + login);
    const earned = Math.round(readingEarned + commentEarned + loginEarned);
    const remaining = Math.max(0, total - earned);
    const complete = verified && (!readingEnabled || readingComplete) && positive(ledger.commentEvents) >= Math.min(10, positive(commentsTarget)) && loginEarned > 0;
    return { total, earned, remaining, reading: Math.round(reading), comments: Math.round(comments), login,
      balanceAfter: balance != null && Number.isFinite(Number(balance)) && verified ? Number(balance) + remaining : null,
      verified, complete, approximate: !complete, readingRate, commentRate };
  }

  globalThis.ReMangaNormaRewards = Object.freeze({ multiplier, forecast });
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ReMangaNormaRewards;
})();
