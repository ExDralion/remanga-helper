/* A charged chapter is never replaced by another purchase while BP credit is unknown. */
(() => {
  const STORE = 'rh-ticket-purchases-v1';
  const unwrap = value => value?.content ?? value;
  const rows = payload => Object.values(unwrap(payload) || {}).flatMap(value => Array.isArray(value) ? value : []);
  const credited = (task, progress) => task && (task.claimed === true || Number(task.progress) > Number(progress));
  function definitelyNotCharged(error) {
    // A status code alone (including 404) is not evidence of a rejected charge.
    return /уже бесплатн|стала бесплатной|already free|нельзя купить отдельно|выбранная глава уже открыта/i.test(String(error?.message || error));
  }
  function create({ storage, get, post, sleep, now = Date.now }) {
    const queue = new ReMangaRuntime.SerialQueue();
    return input => queue.run(async () => {
      const user = unwrap(await get('/api/v2/users/current/'));
      const account = Number(user?.id);
      if (!account || account !== Number(input.accountId)) throw Error('Аккаунт изменился — покупка отменена.');
      const current = unwrap(await get('/api/battlepass/current/'));
      const season = current?.battlepass?.battlepass;
      if (!season?.date_start || !season?.date_end) throw Error('Не подтверждён сезон Battlepass — покупка отменена.');
      const scope = `${account}:${season.date_start}:${season.date_end}`;
      const journal = (await storage.get(STORE))[STORE] || {};
      let tasks = rows(await get('/api/battlepass/tasks/'));
      let task = tasks.find(t => Number(t.id) === Number(input.taskId));
      if (!task || ![12, 14].includes(Number(task.event))) throw Error('Сайт не подтвердил задание на покупку главы.');
      const save = () => storage.set({ [STORE]: journal });
      for (const [key, receipt] of Object.entries(journal)) {
        if (receipt.scope !== scope) continue;
        // A local date change is not server confirmation. Task ids can be
        // reused on subsequent days; an uncertain charge must not expire.
        const observed = tasks.find(t => Number(t.id) === receipt.taskId);
        if (credited(observed, receipt.progress)) { delete journal[key]; continue; }
        await save();
        throw Error(`Покупка главы #${receipt.chapterId} уже отправлена, но зачёт «${receipt.name}» не подтверждён. Новые тикеты не тратятся; повторный запуск только проверит прогресс.`);
      }
      await save();
      if (credited(task, input.progress) || Number(task.progress) >= Number(task.goal)) {
        return { purchased: true, reconciled: true, task };
      }
      if (input.checkOnly) return { purchased: false, task };
      if (Number(user.ticket_balance || 0) < 1) throw Error('На аккаунте нет тикетов.');
      const chapterId = Number(input.chapterId);
      if (!Number.isSafeInteger(chapterId) || chapterId <= 0) throw Error('Не определена глава.');
      const owner = unwrap(await get('/api/v2/users/current/'));
      if (Number(owner?.id) !== account) throw Error('Аккаунт изменился — покупка отменена.');
      const key = `${scope}:${task.id}`;
      journal[key] = { scope, accountId: account, taskId: Number(task.id), name: task.name,
        progress: Number(task.progress || 0), chapterId, at: now() };
      // If persisting fails, do not send a charge. A worker restart retains this fence.
      await save();
      let response;
      try {
        const body = { chapter: chapterId, currency: 'tickets' };
        if (/^\d+$/.test(String(input.clientId || ''))) body.client_id = String(input.clientId);
        response = await post('/api/billing/buy-chapter/', body);
      } catch (error) {
        if (definitelyNotCharged(error)) { delete journal[key]; await save(); throw error; }
        throw Error(`Покупка за тикет не подтверждена; повторные покупки остановлены. ${error?.message || error}`);
      }
      for (let attempt = 0; attempt < 10; attempt++) {
        if (attempt) await sleep(1500);
        if (Number(unwrap(await get('/api/v2/users/current/'))?.id) !== account) {
          throw Error('Аккаунт изменился; результат покупки сохранён для проверки владельцем.');
        }
        tasks = rows(await get('/api/battlepass/tasks/'));
        task = tasks.find(t => Number(t.id) === Number(input.taskId));
        if (credited(task, journal[key].progress)) {
          delete journal[key]; await save();
          return { purchased: true, chapterId, response, task };
        }
      }
      throw Error('Глава открыта за тикет, но сайт пока не засчитал задание. Покупка сохранена; повторные списания заблокированы до подтверждения прогресса.');
    });
  }
  globalThis.ReMangaTicketPurchases = { create, definitelyNotCharged };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaTicketPurchases;
})();
