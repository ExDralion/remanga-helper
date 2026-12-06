(() => {
  if (globalThis.ReMangaBillingLedger) return;

  const ENDPOINT = '/api/v2/billing/lightning-payments/';
  const READING_TYPE = 27;
  const COMMENTS_TYPE = 26;
  const DEBIT_TYPES = new Set(['2', 'debit', 'out', 'outgoing', 'withdrawal', 'expense']);

  function amountDelta(row) {
    const amount = Number(row?.amount || 0);
    if (!Number.isFinite(amount) || amount === 0) return 0;
    if (amount < 0) return amount;
    return DEBIT_TYPES.has(String(row?.transaction_type || '').toLowerCase()) ? -amount : amount;
  }

  function normDay(iso, dayKey) {
    const value = String(iso || '');
    if (!value) return '';
    // Billing timestamps without an explicit zone are UTC too. Route every
    // timestamp through dayKey so the 00:00 MSK norm boundary is consistent.
    const hasTimezone = /[zZ]$|[+-]\d\d:?\d\d$/.test(value);
    const parsed = Date.parse(hasTimezone ? value : `${value}Z`);
    if (Number.isNaN(parsed)) return value.slice(0, 10);
    return dayKey(parsed);
  }

  function unwrap(payload) {
    const content = payload?.content ?? payload;
    const hasRows = Array.isArray(content) || Array.isArray(content?.results)
      || Array.isArray(content?.data) || Array.isArray(content?.items);
    const rows = Array.isArray(content) ? content
      : Array.isArray(content?.results) ? content.results
        : Array.isArray(content?.data) ? content.data
          : Array.isArray(content?.items) ? content.items : [];
    return { content, rows, malformed: !hasRows };
  }

  function rowId(row, page, index) {
    const explicit = row?.id ?? row?.uuid ?? row?.transaction_id;
    return explicit == null || explicit === '' ? `page:${page}:row:${index}` : `id:${explicit}`;
  }

  function addCategory(out, row, amount, category) {
    const type = String(row?.type ?? 'unknown');
    const events = `${category}Events`;
    const sum = `${category}Sum`;
    const byType = `${category}ByType`;
    out[events] += 1;
    out[sum] += amount;
    out[byType][type] = Number(out[byType][type] || 0) + amount;
  }

  async function readToday({ apiGet, day, dayKey, maxPages = 40, pageSize = 50, state }) {
    const out = {
      day,
      readingEvents: 0, readingSum: 0,
      commentEvents: 0, commentSum: 0,
      giftEvents: 0, giftSum: 0, giftByType: {},
      debitEvents: 0, debitSum: 0, debitByType: {},
      creditedTotal: 0, total: 0,
      credits: [],
      ok: false,
      truncated: false,
      source: {
        endpoint: ENDPOINT,
        boundary: '00:00 MSK',
        latestReadingDay: '',
        latestReadingAmount: 0,
        pages: 0,
        rows: 0,
        uniqueRows: 0,
        fetchedAt: new Date().toISOString()
      }
    };
    const seen = new Set();
    let stoppedAtOlder = false;
    let malformed = false;
    for (let page = 1; page <= maxPages; page += 1) {
      let payload;
      try {
        payload = await apiGet(`${ENDPOINT}?page=${page}&count=${pageSize}&ordering=-created_at`, state);
      } catch (error) {
        out.error = String(error?.message || error).slice(0, 240);
        break;
      }
      const { content, rows, malformed: invalidShape } = unwrap(payload);
      out.source.pages = page;
      if (invalidShape) {
        malformed = true;
        out.error = 'billing response has no rows array';
        break;
      }
      if (!rows.length) break;
      let pageHasOlder = false;
      rows.forEach((row, index) => {
        out.source.rows += 1;
        const id = rowId(row, page, index);
        if (seen.has(id)) return;
        seen.add(id);
        const transactionDay = normDay(row?.created_at ?? row?.date ?? row?.created, dayKey);
        const amount = amountDelta(row);
        if (amount > 0 && Number(row?.type) === READING_TYPE && !out.source.latestReadingDay) {
          out.source.latestReadingDay = transactionDay;
          out.source.latestReadingAmount = amount;
        }
        if (transactionDay > day) return;
        if (transactionDay < day) {
          pageHasOlder = true;
          return;
        }
        out.total += amount;
        // Per-row today log for the UI «Лог прихода молний» (rows arrive newest-first).
        if (amount > 0 && out.credits.length < 30) out.credits.push({ t: String(row?.created_at ?? row?.date ?? row?.created ?? ''), ty: Number(row?.type ?? 0), am: amount });
        if (amount > 0 && Number(row?.type) === READING_TYPE) {
          out.readingEvents += 1;
          out.readingSum += amount;
          out.creditedTotal += amount;
        } else if (amount > 0 && Number(row?.type) === COMMENTS_TYPE) {
          out.commentEvents += 1;
          out.commentSum += amount;
          out.creditedTotal += amount;
        } else if (amount < 0) {
          addCategory(out, row, amount, 'debit');
        } else if (amount > 0) {
          addCategory(out, row, amount, 'gift');
          out.creditedTotal += amount;
        }
      });
      if (pageHasOlder) {
        stoppedAtOlder = true;
        break;
      }
      if (rows.length < pageSize && !content?.next) break;
      if (page === maxPages) out.truncated = true;
    }
    out.source.uniqueRows = seen.size;
    out.source.complete = !out.truncated && !malformed && !out.error;
    out.source.stopReason = out.truncated ? 'page-limit' : malformed ? 'malformed-response'
      : out.error ? 'request-error' : stoppedAtOlder ? 'older-than-norm-day' : 'end-of-results';
    out.ok = out.source.complete;
    return out;
  }

  globalThis.ReMangaBillingLedger = Object.freeze({
    ENDPOINT,
    READING_TYPE,
    COMMENTS_TYPE,
    amountDelta,
    readToday
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ReMangaBillingLedger;
})();
