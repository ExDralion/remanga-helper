/* Shared Murim skill analysis and squad planner.
 *
 * The priority curve is based on the live card-battle API descriptions and
 * replay logs. Card power remains the safety anchor: skill value may improve a
 * close choice, but the planner will not trade away more than 5% raw power.
 */
(() => {
  'use strict';

  const SKILL_TABLE = Object.freeze([
    { rank: 1, code: 'heavenly_tiger_grip', name: 'Хватка Небесного Тигра', role: 'Контроль', scores: [82, 86, 90, 95, 100], placement: 'early', note: 'Оглушение на ход и срез защиты: лишает врага действия и усиливает фокус.' },
    { rank: 2, code: 'ancestral_guardian_spirit', name: 'Дух Предка-Защитника', role: 'Выживание', scores: [74, 81, 87, 93, 98], placement: 'front', note: 'Один раз переживает смертельный урон; особенно ценен на передней линии.' },
    { rank: 3, code: 'restoration_breath', name: 'Дыхание Восстановления', role: 'Лечение', scores: [64, 75, 84, 92, 98], placement: 'rear', note: 'Возвращает бойцу с минимальным здоровьем до 20–90% максимального HP.' },
    { rank: 4, code: 'life_qi_theft', name: 'Похищение Жизненной Ци', role: 'Урон/лечение', scores: [64, 72, 80, 89, 98], placement: 'front', note: 'Сильный одиночный удар с самоисцелением; хорош для живучего фронта.' },
    { rank: 5, code: 'jade_spirit_barrier', name: 'Барьер Нефритового Духа', role: 'Щит', scores: [60, 68, 77, 87, 95], placement: 'rear', note: 'Щит союзнику с минимальным HP; высокая звезда заметно продлевает бой.' },
    { rank: 6, code: 'crimson_beast_fury', name: 'Ярость Багрового Зверя', role: 'Усиление', scores: [62, 69, 77, 87, 96], placement: 'early', note: 'Усиливает самого атакующего союзника; лучше запускать как можно раньше.' },
    { rank: 7, code: 'rotting_lotus_mist', name: 'Туман Гниющего Лотоса', role: 'Урон со временем', scores: [62, 70, 79, 88, 96], placement: 'early', note: 'Яд игнорирует обычный размен атакой и продолжает наносить урон по ходам.' },
    { rank: 8, code: 'meridian_strike', name: 'Удар Ломающего Меридиана', role: 'Одиночный урон', scores: [66, 73, 80, 88, 96], placement: 'early', note: 'Надёжный фокус-урон; на высоких звёздах быстро убирает переднюю карту.' },
    { rank: 9, code: 'weakening_seal', name: 'Печать Ослабления', role: 'Ослабление', scores: [60, 67, 75, 84, 94], placement: 'early', note: 'Снижает атаку текущей цели; полезнее до того, как она успела походить.' },
    { rank: 10, code: 'thousand_needles', name: 'Тысяча Летящих Игл', role: 'Массовый урон', scores: [54, 67, 76, 85, 94], placement: 'early', note: 'Бьёт всех живых врагов, но ★1–2 часто частично или полностью гасятся защитой.' },
    { rank: 11, code: 'crimson_hawk_eye', name: 'Глаз Багрового Ястреба', role: 'Критический шанс', scores: [55, 62, 69, 78, 88], placement: 'early', note: 'Самоусиление критов: полезно, но менее стабильно, чем гарантированный урон или контроль.' },
    { rank: 12, code: 'steel_qi_robe', name: 'Облачение Стальной Ци', role: 'Защита', scores: [54, 61, 70, 80, 92], placement: 'rear', note: 'Поднимает защиту самому уязвимому союзнику; ценность растёт в долгих боях.' }
  ]);

  const BY_CODE = new Map(SKILL_TABLE.map(item => [item.code, item]));
  const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, number(value, min)));

  function cardPower(card) {
    return number(card?.power ?? card?.final_power);
  }

  function skillCode(card) {
    return String(card?.skill?.code ?? card?.skill_code ?? card?.skill?.effect_type ?? card?.skill?.kind ?? card?.skill?.type ?? '').toLowerCase();
  }

  function skillStar(card) {
    return Math.round(clamp(card?.skill_star ?? card?.skill_stars ?? card?.skill?.star ?? card?.skill?.stars ?? 1, 1, 5));
  }

  function skillDefinition(cardOrCode) {
    const code = typeof cardOrCode === 'string' ? cardOrCode : skillCode(cardOrCode);
    return BY_CODE.get(String(code || '').toLowerCase()) || null;
  }

  function skillPriority(card) {
    const definition = skillDefinition(card);
    return definition ? definition.scores[skillStar(card) - 1] : 50;
  }

  function skillTier(score) {
    const value = number(score);
    if (value >= 90) return 'S';
    if (value >= 80) return 'A';
    if (value >= 70) return 'B';
    if (value >= 60) return 'C';
    return 'D';
  }

  function cardTankScore(card) {
    const health = number(card?.health_effective ?? card?.hp_effective ?? card?.effective_hp ?? card?.health ?? card?.hp);
    const defense = number(card?.defense_effective ?? card?.def_effective ?? card?.effective_def ?? card?.defense ?? card?.def);
    return health > 0 || defense > 0 ? health + defense * 5 : cardPower(card);
  }

  function validCards(cards) {
    return (cards || [])
      .filter(card => card?.is_awakened && !card?.is_broken && card?.skill)
      .sort((a, b) => cardPower(b) - cardPower(a) || number(a?.id) - number(b?.id));
  }

  function adjustedPower(card) {
    // Skills may add 10–20% to a close candidate. They cannot compensate for a
    // badly underpowered card because the complete squad also has a 95% floor.
    return cardPower(card) * (1 + skillPriority(card) / 500);
  }

  function teamScore(cards, rawBestPower) {
    let score = cards.reduce((sum, card) => sum + adjustedPower(card), 0);
    const definitions = cards.map(skillDefinition).filter(Boolean);
    const codes = cards.map(skillCode).filter(Boolean);
    const roles = new Set(definitions.map(item => item.role));
    const sustain = roles.has('Лечение') || roles.has('Щит') || roles.has('Урон/лечение') || roles.has('Выживание');
    const control = roles.has('Контроль') || roles.has('Ослабление') || roles.has('Защита');
    const boost = roles.has('Усиление');
    if (sustain) score += rawBestPower * 0.012;
    if (control) score += rawBestPower * 0.008;
    if (boost) score += rawBestPower * 0.006;
    const duplicates = codes.length - new Set(codes).size;
    score -= duplicates * rawBestPower * 0.007;
    return score;
  }

  function selectSquad(cards, options = {}) {
    const valid = validCards(cards);
    if (valid.length <= 5) return valid;
    const rawBest = valid.slice(0, 5);
    const rawBestPower = rawBest.reduce((sum, card) => sum + cardPower(card), 0);
    const minRatio = clamp(options.minPowerRatio ?? 0.95, 0.8, 1);
    const pool = [...valid]
      .sort((a, b) => adjustedPower(b) - adjustedPower(a) || cardPower(b) - cardPower(a))
      .slice(0, Math.min(18, valid.length));
    for (const card of rawBest) if (!pool.some(item => String(item.id) === String(card.id))) pool.push(card);

    let best = rawBest;
    let bestScore = teamScore(rawBest, rawBestPower);
    const chosen = [];
    const walk = start => {
      if (chosen.length === 5) {
        const rawPower = chosen.reduce((sum, card) => sum + cardPower(card), 0);
        if (rawPower + 1e-9 < rawBestPower * minRatio) return;
        const score = teamScore(chosen, rawBestPower);
        if (score > bestScore + 1e-9) {
          best = [...chosen];
          bestScore = score;
        }
        return;
      }
      for (let index = start; index <= pool.length - (5 - chosen.length); index += 1) {
        chosen.push(pool[index]);
        walk(index + 1);
        chosen.pop();
      }
    };
    walk(0);
    return best.sort((a, b) => cardPower(b) - cardPower(a));
  }

  function earlyPriority(card) {
    const definition = skillDefinition(card);
    if (!definition) return 0;
    let value = skillPriority(card);
    if (definition.placement === 'early') value += 12;
    if (definition.placement === 'rear') value += 4;
    return value;
  }

  function arrangeSquad(cards, options = {}) {
    const selected = selectSquad(cards, options);
    if (selected.length < 2) return selected;
    const frontline = [...selected]
      .sort((a, b) => {
        const aFront = skillDefinition(a)?.placement === 'front' ? cardPower(a) * 0.25 : 0;
        const bFront = skillDefinition(b)?.placement === 'front' ? cardPower(b) * 0.25 : 0;
        return (cardTankScore(b) + bFront) - (cardTankScore(a) + aFront) || cardPower(b) - cardPower(a);
      })
      .slice(0, 2);
    frontline.sort((a, b) => earlyPriority(b) - earlyPriority(a) || cardTankScore(b) - cardTankScore(a));
    const frontIds = new Set(frontline.map(card => String(card.id)));
    const backline = selected.filter(card => !frontIds.has(String(card.id)));
    if (!backline.some(card => skillDefinition(card))) {
      backline.sort((a, b) => cardPower(b) - cardPower(a));
      return [...frontline, ...backline];
    }
    backline.sort((a, b) => earlyPriority(b) - earlyPriority(a) || cardPower(b) - cardPower(a));
    // Slots 3, 4 and 2 activate on turns 0, 1 and 2 respectively. Keep fragile
    // support behind the front while allowing its strongest effect to fire first.
    return [frontline[0], frontline[1], backline[2], backline[0], backline[1]].filter(Boolean);
  }

  function explainCard(card) {
    const definition = skillDefinition(card);
    const priority = skillPriority(card);
    return {
      code: skillCode(card),
      name: definition?.name || card?.skill?.name || 'Неизвестный навык',
      role: definition?.role || 'Неизвестно',
      star: skillStar(card),
      priority,
      tier: skillTier(priority),
      power: cardPower(card),
      adjustedPower: Math.round(adjustedPower(card) * 10) / 10,
      note: definition?.note || 'Навык ещё не внесён в справочник; используется нейтральный вес.'
    };
  }

  const exported = Object.freeze({
    SKILL_TABLE, cardPower, skillCode, skillStar, skillDefinition, skillPriority,
    skillTier, cardTankScore, validCards, adjustedPower, teamScore, selectSquad,
    arrangeSquad, explainCard
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  globalThis.SailorMurimSkills = exported;
})();
