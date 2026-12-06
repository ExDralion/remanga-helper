(() => {
  if (globalThis.ReMangaApi) return;

  const API_ORIGIN = 'https://api.remanga.org';
  const PRIMARY_SITE_ORIGIN = 'https://remanga.org';
  const MIRROR_SITE_ORIGIN = 'https://xn--80aaig9ahr.xn--c1avg';
  const SITE_HOSTS = new Set([
    'remanga.org',
    'www.remanga.org',
    'xn--80aaig9ahr.xn--c1avg',
    `www.xn--80aaig9ahr.xn--c1avg`
  ]);
  const TOKEN_COOKIE_NAMES = ['auth:token', 'auth:server-token'];
  const pendingReads=new Map();let readRevision=0;

  function normalizeToken(value) {
    let token = String(value || '').trim();
    if (!token) return '';
    try { token = decodeURIComponent(token); } catch (_error) {}
    token = token.trim().replace(/^Bearer\s+/i, '');
    if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
      token = token.slice(1, -1).trim();
    }
    return token;
  }

  function tokenFromCookieString(cookieString) {
    const cookies = new Map();
    String(cookieString || '').split(/;\s*/).forEach(part => {
      const separator = part.indexOf('=');
      if (separator <= 0) return;
      cookies.set(part.slice(0, separator), part.slice(separator + 1));
    });
    for (const name of TOKEN_COOKIE_NAMES) {
      const token = normalizeToken(cookies.get(name));
      if (token) return token;
    }
    return '';
  }

  function documentToken(doc = globalThis.document) {
    try { return tokenFromCookieString(doc?.cookie || ''); } catch (_error) { return ''; }
  }

  function cookieGet(details) {
    return new Promise(resolve => {
      if (!globalThis.chrome?.cookies?.get) {
        resolve(null);
        return;
      }
      chrome.cookies.get(details, cookie => {
        if (chrome.runtime?.lastError) {
          resolve(null);
          return;
        }
        resolve(cookie || null);
      });
    });
  }

  function normalizeSiteOrigin(value) {
    try {
      const url = new URL(String(value || PRIMARY_SITE_ORIGIN));
      if (SITE_HOSTS.has(url.hostname.toLowerCase())) return url.origin;
    } catch (_error) {}
    return PRIMARY_SITE_ORIGIN;
  }

  async function extensionToken(siteOrigin = PRIMARY_SITE_ORIGIN) {
    const origins = [...new Set([
      normalizeSiteOrigin(siteOrigin),
      PRIMARY_SITE_ORIGIN,
      MIRROR_SITE_ORIGIN
    ])];
    const tasks = [];
    for (const origin of origins) {
      for (const name of TOKEN_COOKIE_NAMES) {
        tasks.push(cookieGet({ url: `${origin}/`, name }).then(cookie => normalizeToken(cookie?.value)));
      }
    }
    const results = await Promise.all(tasks);
    for (const token of results) {
      if (token) return token;
    }
    return '';
  }

  function isApiUrl(input, siteOrigin = PRIMARY_SITE_ORIGIN) {
    try {
      const url = new URL(String(input || ''), normalizeSiteOrigin(siteOrigin));
      return url.protocol === 'https:' && (url.hostname.toLowerCase() === 'api.remanga.org'
        || (SITE_HOSTS.has(url.hostname.toLowerCase()) && url.pathname.startsWith('/api/')));
    } catch (_error) {
      return false;
    }
  }

  function resolveUrl(input, siteOrigin = PRIMARY_SITE_ORIGIN) {
    const origin = normalizeSiteOrigin(siteOrigin);
    const url = new URL(String(input || ''), origin);
    if (url.hostname.toLowerCase() === 'api.remanga.org') return url.toString();
    if (url.pathname.startsWith('/api/') && SITE_HOSTS.has(url.hostname.toLowerCase())) {
      return new URL(`${url.pathname}${url.search}${url.hash}`, API_ORIGIN).toString();
    }
    return url.toString();
  }

  async function currentToken(siteOrigin, force = false) {
    const fromPage = documentToken();
    if (fromPage) return fromPage;
    return extensionToken(siteOrigin);
  }

  function withToken(headersInit, token) {
    const headers = new Headers(headersInit || {});
    if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  }

  async function fetchApi(input, init = {}, context = {}) {
    const siteOrigin = normalizeSiteOrigin(context.siteOrigin || globalThis.location?.origin);
    const apiRequest = isApiUrl(input, siteOrigin);
    const url = apiRequest ? resolveUrl(input, siteOrigin) : new URL(String(input || ''), siteOrigin).toString();
    const method = String(init.method || 'GET').toUpperCase();
    if(!['GET','HEAD','OPTIONS'].includes(method)){readRevision++;pendingReads.clear();}
    if (apiRequest && globalThis.document && globalThis.chrome?.runtime?.sendMessage && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const headers = new Headers(init.headers || {});
      headers.delete('Authorization');
      if (init.signal?.aborted) throw new Error('Действие отменено до отправки');
      const reply = await ReMangaRuntime.withDeadline(chrome.runtime.sendMessage({ action: 'rh_transport', url, method,
        headers: Object.fromEntries(headers), body: init.body }), 30000, 'Фоновый запрос не ответил; результат требует сверки');
      if (!reply?.ok) throw new Error(reply?.error || 'Фоновое действие не завершено');
      readRevision++;pendingReads.clear();
      return new Response([204, 205, 304].includes(reply.data.status) ? null : reply.data.body,
        { status: reply.data.status, headers: reply.data.headers });
    }
    let token = apiRequest ? await currentToken(siteOrigin) : '';
    const options = {
      ...init,
      credentials: init.credentials || 'include',
      headers: withToken(init.headers, token)
    };
    const send = () => globalThis.ReMangaRuntime
      ? ReMangaRuntime.boundedFetch(url, options, Number(context.timeoutMs || 20000))
      : fetch(url, options);
    const perform=()=>globalThis.ReMangaMutationGuard&&apiRequest?ReMangaMutationGuard.run(url,options,token,send):send();
    let response;
    if(apiRequest&&method==='GET'&&!init.signal){
      const key=JSON.stringify([readRevision,url,token,[...options.headers.entries()]]);
      if(!pendingReads.has(key)){
        const job=Promise.resolve().then(perform).finally(()=>{if(pendingReads.get(key)===job)pendingReads.delete(key);});pendingReads.set(key,job);
      }
      response=(await pendingReads.get(key)).clone();
    }else{try{response=await perform();}finally{if(!['GET','HEAD','OPTIONS'].includes(method)){readRevision++;pendingReads.clear();}}}

    // ReManga rotates auth cookies. Re-read the cookie and retry a safe request
    // once when the token changed between preparing and sending the request.
    if (apiRequest && response.status === 401 && String(init.method || 'GET').toUpperCase() === 'GET') {
      const refreshedToken = await currentToken(siteOrigin, true);
      if (refreshedToken && refreshedToken !== token) {
        token = refreshedToken;
        options.headers = withToken(init.headers, token);
        response = await send();
      }
    }
    return response;
  }

  globalThis.ReMangaApi = Object.freeze({
    API_ORIGIN,
    PRIMARY_SITE_ORIGIN,
    normalizeToken,
    tokenFromCookieString,
    documentToken,
    extensionToken,
    normalizeSiteOrigin,
    isApiUrl,
    resolveUrl,
    fetch: fetchApi
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ReMangaApi;
})();
