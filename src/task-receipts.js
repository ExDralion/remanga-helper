/* Durable cross-tab task ownership and a grace period for delayed server credit. */
(() => {
  const STORE = 'rh-task-receipts-v1';
  function create(storage, now = Date.now) {
    const queue = new ReMangaRuntime.SerialQueue();
    return (action, accountId, taskId, token) => queue.run(async () => {
      if (!accountId || !taskId) throw new Error('Не определён аккаунт или задание');
      const data = (await storage.get(STORE))[STORE] || {};
      const key = `${accountId}:${taskId}`;
      const row = data[key];
      const time = now();
      if (action === 'begin') {
        if (row?.until > time) {
          const error = new Error(row.status === 'running'
            ? 'Задание уже выполняется в другой вкладке.'
            : 'Жду серверный зачёт предыдущего запуска. Недостающее выполнение будет доступно после сверки.');
          error.code = row.status === 'running' ? 'TASK_LEASE_ACTIVE' : 'TASK_CREDIT_PENDING';
          error.retryAt = row.until;
          throw error;
        }
        data[key] = { token, status: 'running', at: time, until: time + 300000 };
      } else if (row?.token === token) {
        if (action === 'heartbeat' && row.status === 'running') row.until = time + 300000;
        else if (action === 'finish') Object.assign(row, { status: 'awaiting', at: time, until: time + 120000 });
        else if (action === 'confirmed') delete data[key];
      }
      for (const [id, item] of Object.entries(data)) if (time - item.at > 7 * 86400000) delete data[id];
      await storage.set({ [STORE]: data });
      return data[key] || null;
    });
  }
  globalThis.ReMangaTaskReceipts = { create };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaTaskReceipts;
})();
