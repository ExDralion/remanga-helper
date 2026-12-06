globalThis.ReMangaInterfaceStyles = `
  .shell .workspace-head,.shell .brand,.launcher { touch-action:none; }
  .shell.rh-moving,.launcher.rh-moving { cursor:grabbing!important;user-select:none!important;transition:none!important; }
  .shell.rh-moving .main-scroll { pointer-events:none; }
  /* One composited viewport, rather than repainting the panel/site on every wheel tick. */
  .shell .main-scroll { contain:layout paint;will-change:transform;background:var(--ui-bg); }
  .shell .inv-card-cover { content-visibility:auto; }
  /* Sticky blur re-rasterizes the moving list beneath an otherwise flat UI. */
  .shell .section-tabs { backdrop-filter:none;background:var(--ui-bg)!important; }
  .shell .sidebar-scroll { overscroll-behavior:contain; }
  .shell { --sidebar-w:232px; font-family:"Segoe UI",Inter,system-ui,sans-serif; font-size:14px; line-height:1.5; width:min(1440px,calc(100vw - 36px));height:min(940px,calc(100vh - 36px));grid-template-columns:var(--sidebar-w) minmax(0,1fr);border:1px solid var(--ui-line);border-radius:22px;box-shadow:0 30px 100px #0005;background:var(--ui-bg);color:var(--ui-text); }
  .shell.theme-midnight,.cardx-overlay.theme-midnight { --ui-bg:#11151e;--ui-surface:#1b2130;--ui-surface-2:#252d3e;--ui-sidebar:#151a25;--ui-text:#e9edf6;--ui-muted:#96a1b7;--ui-line:#8999b21f;--ui-accent:#a0aaff;--ui-accent-2:#bba7f2;--ui-soft:#a0aaff15; }
  .shell.theme-light,.cardx-overlay.theme-light { --ui-bg:#fcfcfd;--ui-surface:#fff;--ui-surface-2:#f0f2f7;--ui-sidebar:#f5f6f9;--ui-text:#202738;--ui-muted:#69758b;--ui-line:#2734511c;--ui-accent:#5a55db;--ui-accent-2:#8863d7;--ui-soft:#6057d812; }
  .shell.theme-black,.cardx-overlay.theme-black { --ui-bg:#101010;--ui-surface:#1a1a1a;--ui-surface-2:#252525;--ui-sidebar:#151515;--ui-text:#ededed;--ui-muted:#a0a0a0;--ui-line:#ffffff17;--ui-accent:#dedede;--ui-accent-2:#adadad;--ui-soft:#ffffff0d; }
  .shell.theme-aurora,.cardx-overlay.theme-aurora { --ui-bg:#0e1921;--ui-surface:#162630;--ui-surface-2:#203440;--ui-sidebar:#111f28;--ui-text:#e4f4f7;--ui-muted:#93b1bc;--ui-line:#a4d5df20;--ui-accent:#76d9df;--ui-accent-2:#afa3ed;--ui-soft:#76d9df12;background:var(--ui-bg); }
  .shell.theme-forest,.cardx-overlay.theme-forest { --ui-bg:#101c18;--ui-surface:#1b2c25;--ui-surface-2:#283c32;--ui-sidebar:#14231c;--ui-text:#e6efe4;--ui-muted:#9eb1a4;--ui-line:#bdd6bb20;--ui-accent:#a6d49c;--ui-accent-2:#d5c194;--ui-soft:#a6d49c13; }
  .shell .sidebar { padding:18px 12px 12px;background:var(--ui-sidebar);border-color:var(--ui-line);grid-template-rows:auto minmax(0,1fr) auto;gap:12px;overflow:hidden; }
  .shell .brand { display:flex;align-items:center;gap:10px;padding:2px 6px 18px;border:0;margin:0; }
  .shell .brand-mark { width:35px;height:35px;flex:0 0 35px;background:none;box-shadow:none;border:0;border-radius:0; }
  .shell .brand-mark svg { width:35px;height:35px; }
  .shell .brand-copy { min-width:0;flex:1; }.shell .brand-copy b { font-size:15px;letter-spacing:-.4px;color:var(--ui-text); }.shell .brand-copy span { font-size:10px;letter-spacing:1.6px;text-transform:uppercase;color:var(--ui-muted); }
  .shell .brand .close { flex:0 0 25px;width:25px;height:25px;min-height:0;padding:0;font-size:19px;border:0;background:transparent;color:var(--ui-muted); }
  .shell .sidebar-scroll { padding:0 2px;scrollbar-width:thin;scrollbar-color:var(--ui-line) transparent; }
  .shell .side-group { margin:0;width:100%; }.shell .side-label { display:block;padding:0 10px;margin:0 0 10px;font-size:10px;font-weight:600;letter-spacing:1.6px;color:var(--ui-muted);text-transform:uppercase; }
  .shell .sub-status { padding:7px 10px;margin:0 0 16px;font-size:11px;border:0;background:none;color:var(--ui-muted); }
  .shell .side-nav-list { display:grid;gap:6px; }.shell .side-nav-group { display:block;width:100%;margin:0;padding:0;border:0;background:none; }
  .shell .side-nav-row,.shell .side-subrow { position:relative;display:flex;align-items:center;min-width:0; }
  .shell .side-tab { display:flex;align-items:center;gap:10px;width:100%;margin:0;min-height:43px;padding:10px;border:0!important;border-radius:9px;color:var(--ui-muted)!important;background:transparent!important;box-shadow:none!important;text-align:left;transition:background .15s,color .15s; }
  .shell .side-tab:hover { background:var(--ui-soft)!important;color:var(--ui-text)!important; }
  .shell .side-nav-group.active > .side-nav-row > .side-tab { background:var(--ui-soft)!important;color:var(--ui-accent)!important; }
  .shell .side-tab::before,.shell .side-tab::after { display:none!important; }
  .shell .side-tab .nav-icon { display:grid;place-items:center;width:21px;height:21px;flex:0 0 21px;padding:0;border:0!important;border-radius:0;background:none!important;box-shadow:none!important;color:inherit!important; }
  .shell .nav-icon-svg { width:20px;height:20px; }.shell .nav-copy { flex:1;min-width:0; }.shell .nav-copy b { color:inherit!important;font-size:13px;font-weight:600;letter-spacing:0; }.shell .nav-copy small { display:none; }
  .shell .nav-chevron { font-style:normal;font-size:18px;color:var(--ui-muted);transform:rotate(0);transition:transform .15s; }.shell .expanded .nav-chevron { transform:rotate(90deg); }
  .shell .side-subnav { display:grid;gap:2px;position:static;min-width:0;margin:5px 0 8px 19px;padding:0 0 0 12px;border:0;border-left:1px solid var(--ui-line);background:none;box-shadow:none;border-radius:0; }
  .shell .side-subtab { display:flex;align-items:center;gap:9px;position:relative;min-height:36px;width:100%;padding:7px 10px;margin:0;border:0!important;border-radius:7px;color:var(--ui-muted)!important;background:none!important;box-shadow:none!important;text-align:left;font-size:12px;font-weight:500; }
  .shell .side-subtab .nav-icon-svg { width:16px;height:16px;flex:0 0 16px;opacity:.8; }.shell .side-subtab.active { color:var(--ui-text)!important;background:var(--ui-soft)!important;font-weight:650; }.shell .side-subtab:hover { color:var(--ui-text)!important;background:var(--ui-soft)!important; }.shell .side-subtab::before { display:none!important; }
  .shell .sidebar-foot { display:flex;align-items:center;gap:5px;border-top:1px solid var(--ui-line);padding:12px 4px 0; }
  .shell .sidebar-foot button { display:flex;align-items:center;justify-content:center;gap:7px;min-height:33px;padding:6px 8px;border:0;background:none;color:var(--ui-muted);font-size:11px;border-radius:7px; }.shell .sidebar-foot button:hover { color:var(--ui-text);background:var(--ui-soft); }.shell .sidebar-foot .collapse { margin-left:auto;width:31px;font-size:18px; }.shell .sidebar-foot .ui-nav-reset { padding:6px; }
  .shell.collapsed { --sidebar-w:66px; }.shell .sidebar.collapsed { padding:16px 7px 10px;gap:10px; }
  .shell .sidebar.collapsed .brand { display:flex;justify-content:center;padding:0 0 12px; }.shell .sidebar.collapsed .brand-mark { display:grid;width:32px;height:32px;flex-basis:32px; }.shell .sidebar.collapsed .brand-copy,.shell .sidebar.collapsed .brand .close,.shell .sidebar.collapsed .side-label,.shell .sidebar.collapsed .sub-status,.shell .sidebar.collapsed .nav-copy,.shell .sidebar.collapsed .nav-chevron { display:none; }
  .shell .sidebar.collapsed .side-nav-group { display:block;width:100%;margin:0; }.shell .sidebar.collapsed .side-tab { width:44px;height:43px;min-height:43px;padding:0;justify-content:center;border-radius:9px; }
  .shell .sidebar.collapsed .side-tab .nav-icon { width:21px;height:21px;flex-basis:21px; }
  .shell .sidebar.collapsed .side-subnav { display:grid;margin:5px 0 8px;padding:4px 0;gap:2px;border:0;border-top:1px solid var(--ui-line);border-bottom:1px solid var(--ui-line); }
  .shell .sidebar.collapsed .side-subtab { width:44px;min-height:34px;justify-content:center;padding:5px; }.shell .sidebar.collapsed .side-subtab .nav-icon-svg { width:17px;height:17px; }.shell .sidebar.collapsed .nav-sub-label { display:none; }
  .shell .sidebar.collapsed .sidebar-foot { display:grid;justify-content:center;padding:9px 0 0;gap:3px; }.shell .sidebar.collapsed .sidebar-foot button { width:40px;min-height:32px;margin:0; }.shell .sidebar.collapsed .sidebar-foot .ui-foot-label { display:none; }
  .ui-reorder { display:none;align-items:center;gap:1px;margin-left:2px;flex:0 0 auto; }.shell.ui-editing .ui-reorder { display:flex; }
  .shell .ui-reorder button { padding:0;width:20px;height:24px;min-height:0;border:0;border-radius:4px;font-size:12px;background:var(--ui-soft);color:var(--ui-muted); }.shell .ui-reorder button:hover { color:var(--ui-accent); }.shell.ui-editing [data-ui-sort-item] { cursor:grab; }.shell.ui-editing .side-nav-row > .side-tab { padding-right:4px; }
  .shell.ui-editing .side-nav-list { gap:10px; }.shell.ui-editing .side-nav-group { outline:1px dashed var(--ui-line);outline-offset:2px;border-radius:8px; }.shell.ui-editing .sidebar.collapsed .ui-reorder { display:none; }
  .ui-dragging { opacity:.35!important; }.ui-drop-target { outline:2px solid var(--ui-accent)!important;outline-offset:2px; }
  .ui-tab-grip { display:none;opacity:.5;font-size:14px; }.shell.ui-editing .ui-tab-grip { display:inline; }
  .ui-inner-tools { display:none;margin-left:auto; }.shell.ui-editing .ui-inner-tools { display:inline-flex; }.shell .ui-inner-tools .ui-reorder { display:flex; }.shell .ui-inner-tools .ui-reorder button { width:25px;min-height:27px; }
  .shell .workspace { min-width:0;min-height:0;background:transparent;border:0;border-radius:0; }
  .shell .workspace-head { display:flex;align-items:center;justify-content:space-between;gap:18px;padding:27px 34px 23px;background:none;border-bottom:1px solid var(--ui-line);min-height:105px; }
  .shell .ui-eyebrow { display:block;color:var(--ui-muted);font-size:10px;font-weight:600;letter-spacing:1.7px;text-transform:uppercase;margin-bottom:7px; }
  .shell .ui-page-title { display:flex;align-items:center;gap:10px; }.shell .workspace-head h2 { margin:0;color:var(--ui-text);font-size:27px;font-weight:650;letter-spacing:-.8px;line-height:1.2; }
  .shell .ui-head-actions { display:flex;align-items:center;gap:10px; }.shell .ui-version { color:var(--ui-muted);font-size:10px;font-variant-numeric:tabular-nums; }.shell .ui-theme-shortcut { display:flex;align-items:center;gap:7px;padding:7px 10px;border:1px solid var(--ui-line);border-radius:8px;font-size:11px;background:none;color:var(--ui-muted); }
  .shell .ui-theme-dot { width:7px;height:7px;border-radius:50%;background:var(--ui-accent); }
  .shell .ui-head-actions .ui-data-health { display:inline-flex;align-items:center;justify-content:center;flex:0 0 18px;width:18px;height:24px;min-height:0;padding:0;border:0!important;border-radius:6px;background:transparent!important;box-shadow:none!important;cursor:help; }
  .shell .ui-head-actions .ui-data-health[hidden] { display:none!important; }
  .shell .ui-data-health i { width:8px;height:8px;border-radius:50%;background:#81929f;box-shadow:0 0 0 3px #81929f14; }
  .shell .ui-data-health[data-state=ok] i { background:#49d495;box-shadow:0 0 0 3px #49d49514; }
  .shell .ui-data-health[data-state=error] i { background:#f16f7d;box-shadow:0 0 0 3px #f16f7d14; }
  .shell .ui-data-health[data-state=warning] i { background:#e7b75f;box-shadow:0 0 0 3px #e7b75f14; }
  .shell .ui-data-health:focus-visible { outline:2px solid var(--ui-accent);outline-offset:2px; }
  .shell .main-scroll { padding:7px 34px 32px;min-width:0;scrollbar-width:thin;scrollbar-color:var(--ui-line) transparent; }
  .shell .main-scroll :is(.panel-card,.stat-box,.cc-box,.mstat,.pack-stat,.smbp-overview-panel,.smbp-overview-card,.smbp-overview-metric,.smbp-overview-tile,.smbp-settings-card,.smbp-daily-exp,.smbp-overview-badge) { background:transparent!important;border:0!important;border-radius:0!important;box-shadow:none!important;color:var(--ui-text)!important; }
  .shell .main-scroll :is(.panel-card,.cc-box,.smbp-settings-card,.smbp-overview-panel) { padding:25px 0!important;margin:0;border-bottom:1px solid var(--ui-line)!important; }
  .shell .main-scroll .panel-card:last-child,.shell .cc-box:last-child { border-bottom:0!important; }
  .shell .overview { display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;margin:0 0 6px;padding:25px 0;border-bottom:1px solid var(--ui-line); }
  .shell .stat-box { padding:3px 24px!important;gap:5px;min-height:95px; }.shell .stat-box:first-child { padding-left:0!important; }.shell .stat-box + .stat-box { border-left:1px solid var(--ui-line)!important; }
  .shell .stat-box > span { font-size:12px;color:var(--ui-muted);font-weight:500; }.shell .stat-box > b { font-size:31px;line-height:1.5;letter-spacing:-1px;color:var(--ui-text)!important;font-weight:650; }.shell .stat-box small { font-size:11px;line-height:1.6;color:var(--ui-muted)!important; }
  .shell .stat-bar { height:3px;margin-top:8px;background:var(--ui-line);border-radius:2px; }.shell .stat-bar i { height:3px;background:var(--ui-accent);box-shadow:none; }
  .shell .section-head { gap:12px;margin-bottom:17px; }.shell .section-head h3 { margin:0;display:flex;align-items:center;gap:7px;font-size:16px;font-weight:650;letter-spacing:-.25px;color:var(--ui-text)!important; }.shell .section-head p { font-size:12px;margin-top:5px;color:var(--ui-muted);line-height:1.6; }
  .shell [data-ui-description=true] { display:none!important; }.ui-help { display:inline-flex!important;flex:0 0 17px!important;align-items:center!important;justify-content:center!important;width:17px!important;height:17px!important;min-height:0!important;padding:0!important;margin-left:5px;border:1px solid var(--ui-line)!important;border-radius:50%!important;background:transparent!important;color:var(--ui-muted)!important;box-shadow:none!important;font:600 10px/1 "Segoe UI",sans-serif!important;cursor:help!important;vertical-align:middle; }
  .ui-help:hover,.ui-help:focus-visible { color:var(--ui-accent)!important;border-color:var(--ui-accent)!important;outline:2px solid var(--ui-soft);outline-offset:2px; }
  .shell .now { padding:15px 0 18px;margin:14px 0 0;background:none!important;border:0!important;border-bottom:1px solid var(--ui-line)!important;border-radius:0!important;box-shadow:none!important;min-width:0;overflow:visible; }.shell .now::before,.shell .now::after { content:none!important;display:none!important; }.shell .now-head { flex-wrap:wrap;min-width:0; }.shell .now-head b { font-size:12px;line-height:1.5;overflow-wrap:anywhere;min-width:0; }.shell .now-cur { font-size:11px;color:var(--ui-muted);white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere; }.shell .now-bar { height:3px;background:var(--ui-line); }.shell .now-bar i { background:var(--ui-accent); }
  .shell .norma-mult { margin:12px 0;padding:8px 0;background:none;border:0;border-radius:0;color:var(--ui-muted);font-size:11px; }.shell .norma-mult b { color:var(--ui-accent); }.shell .norma-badge { font-size:11px;box-shadow:none; }
  .shell .norma-lock { padding:10px 13px;background:var(--ui-soft);border:0;border-left:2px solid var(--ui-accent);border-radius:0;font-size:12px; }
  .shell .norma-server-card { display:flex;align-items:center;gap:16px;justify-content:space-between; }.shell .norma-server-copy { gap:4px; }.shell .norma-server-copy strong { font-size:12px; }.shell .norma-server-copy span { font-size:11px;line-height:1.6;color:var(--ui-muted); }
  .shell :is(.section-tabs,.settings-tabs,.sub-tabs,.inv-cards-tabs,.cc-nav) { display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:12px 0;margin:0;background:none!important;border:0;border-bottom:1px solid var(--ui-line);border-radius:0!important;box-shadow:none!important; }
  .shell :is(.section-tab,.settings-sub,.sub-tab,.inv-cards-tab,.cc-nav button) { display:inline-flex;align-items:center;gap:6px;position:relative;min-height:35px;padding:8px 12px;font-size:12px;font-weight:550;color:var(--ui-muted)!important;background:none!important;border:0!important;border-radius:7px!important;box-shadow:none!important;margin:0; }
  .shell :is(.section-tab.active,.settings-sub.active,.sub-tab.active,.inv-cards-tab.active,.cc-nav button.on) { color:var(--ui-text)!important;background:var(--ui-soft)!important; }.shell :is(.section-tab,.settings-sub,.sub-tab,.inv-cards-tab,.cc-nav button):hover { color:var(--ui-text)!important;background:var(--ui-soft)!important; }
  .shell button { font-family:inherit;transition:background .15s,border-color .15s,color .15s; }.shell .main-scroll button:not(.primary):not(.danger):not(.ui-option):not(.ui-help):not(.ui-select-trigger):not(.inv-card):not(.pack-tile):not(.theme-choice) { box-shadow:none; }
  .shell .primary,.shell .cc button.cc-primary,.shell .bp-host .smbp-btn-primary { color:var(--ui-bg)!important;background:var(--ui-accent)!important;border:1px solid transparent!important;border-radius:8px;box-shadow:none!important;font-weight:650; }
  .shell.theme-light .primary,.shell.theme-light .cc button.cc-primary,.shell.theme-light .bp-host .smbp-btn-primary { color:#fff!important; }
  .shell .primary:hover { filter:brightness(1.08); }.shell .primary:disabled { opacity:.4!important;filter:none; }
  .shell .action-row { gap:8px; }.shell .action-row button { min-height:38px;padding:9px 14px;border-radius:8px;font-size:12px; }
  .shell .check { display:flex;align-items:center;gap:9px;margin:13px 0;font-size:12px;font-weight:500;color:var(--ui-text)!important; }.shell .check > .ui-help { margin-left:0; }
  .shell input:not([type=checkbox]):not([type=range]),.shell textarea { background:var(--ui-surface)!important;border:1px solid var(--ui-line)!important;color:var(--ui-text)!important;border-radius:8px;box-shadow:none;font:inherit; }.shell input:focus-visible,.shell textarea:focus-visible { outline:2px solid var(--ui-soft);border-color:var(--ui-accent)!important; }
  .shell .field > span { color:var(--ui-muted);font-size:11px;font-weight:550; }.shell .field { gap:7px; }.shell .grid.two { gap:18px 25px; }.shell .hint,.shell .muted { color:var(--ui-muted); }
  .shell .pack-tile { border:0!important;background:none!important;box-shadow:none!important;border-radius:0; }.shell .pack-tile:hover { background:var(--ui-soft)!important;border-radius:12px; }.shell .pack-tile-copy b { color:var(--ui-text); }.shell .pack-tile-copy span { color:var(--ui-muted); }
  .shell .shop-pack-grid { grid-template-columns:repeat(auto-fill,minmax(min(100%,190px),1fr));gap:24px 18px;align-items:start; }
  .shell .shop-pack-grid .shop-pack { width:100%;max-width:230px;min-width:0;justify-self:start;align-content:start;gap:10px;padding:12px 6px; }
  .shell .shop-pack-grid .pack-cover { width:100%;max-width:200px;height:auto;aspect-ratio:1;justify-self:center; }
  .shell .shop-pack-grid .pack-tile-copy b { font-size:13px;line-height:1.4; }
  .shell .shop-pack-grid .pack-tile-copy span { font-size:11px; }
  .shell .shop-pack-grid .pack-open-btn { width:100%;min-height:32px;padding:7px 9px;font-size:11px; }
  .shell :is(.inv-toolbar,.inv-same-group,.inv-method-block,.like-hist-row,.promo-hist-row,.people-hit,.mrow,.worn-row,.smbp-item,.smbp-current,.smbp-log,.smbp-history,.smbp-queue) { color:var(--ui-text)!important;background:transparent!important;border:0!important;border-bottom:1px solid var(--ui-line)!important;border-radius:0!important;box-shadow:none!important; }
  .shell .bp-host { color:var(--ui-text)!important; }.shell .bp-host :is(h2,h3,h4,strong,.smbp-overview-name,.smbp-item-head strong,.smbp-bp-line,.smbp-overview-metric b,.smbp-overview-avatar) { color:var(--ui-text)!important; }
  .shell .bp-host :is(p,small,.smbp-muted,.smbp-subtitle,.smbp-item-description,.smbp-overview-name small,.smbp-overview-metric small,.smbp-settings-field label,.smbp-log-entry) { color:var(--ui-muted)!important; }.shell .bp-host .smbp-overview-avatar { background:var(--ui-soft)!important;border:0!important;box-shadow:none!important; }
  .shell .bp-host :is(.smbp-item-summary,.smbp-statusbar,.smbp-section,.smbp-season-card) { background:transparent!important;border-color:var(--ui-line)!important;box-shadow:none!important; }.shell .bp-host .smbp-season-card { border-radius:10px!important;background:var(--ui-soft)!important; }
  .shell .workspace .main-scroll .bp-host :is(.smbp-overview-panel,.smbp-overview-card,.smbp-overview-metric,.smbp-overview-tile,.smbp-settings-card,.smbp-daily-exp,.smbp-overview-badge,.smbp-overview-metric,.smbp-current,.smbp-log,.smbp-item,.smbp-history,.smbp-queue) { background:transparent!important;border:0!important;border-bottom:1px solid var(--ui-line)!important;border-radius:0!important;box-shadow:none!important; }
  .shell .cc { gap:0;color:var(--ui-text); }.shell .cc-grid { gap:0 24px; }.shell .cc h3 { font-size:17px;font-weight:650; }.shell .cc small,.shell .cc-muted { color:var(--ui-muted);opacity:1; }.shell .cc-stat b { margin-top:4px;font-size:28px;font-weight:600; }.shell .cc-alert { margin:12px 0;padding:11px 13px;background:var(--ui-soft);border:0;border-left:2px solid var(--ui-accent);border-radius:0; }
  .shell .cc .cc-squad-action { display:inline-flex;align-items:center;justify-content:center;min-width:158px; }
  .shell .cc .cc-toolbar { padding:15px 0;background:transparent;border:0;border-bottom:1px solid var(--ui-line);border-radius:0; }
  .shell .cc .cc-navigation { border:0;border-radius:0;background:transparent;overflow:visible; }.shell .cc .cc-groups,.shell .cc .cc-subnav { display:flex;gap:5px;padding:11px 0;flex-wrap:wrap;border:0;border-bottom:1px solid var(--ui-line);background:none; }
  .shell .cc .cc-groups button,.shell .cc .cc-subnav button { flex:0 0 auto;display:inline-flex;align-items:center;justify-content:flex-start;gap:7px;min-height:34px;padding:8px 12px;border:0;background:transparent;color:var(--ui-muted);border-radius:7px;opacity:1;box-shadow:none; }.shell .cc .cc-groups button.on,.shell .cc .cc-subnav button.on { color:var(--ui-text);background:var(--ui-soft); }.shell .cc .cc-groups button:hover,.shell .cc .cc-subnav button:hover { color:var(--ui-text);background:var(--ui-soft); }
  .shell .cc .cc-navigation .ui-reorder button { justify-content:center;width:25px;min-height:27px;padding:0; }
  .shell .workspace .main-scroll .bp-host :is(.smbp-overview-panel,.smbp-overview-card,.smbp-overview-badge)::before,.shell .workspace .main-scroll .bp-host :is(.smbp-overview-panel,.smbp-overview-card,.smbp-overview-badge)::after { content:none!important;display:none!important; }
  .shell .workspace .main-scroll .bp-host :is(.smbp-bp-line,.smbp-season-card) { background:transparent!important;border:0!important;border-radius:0!important;box-shadow:none!important; }
  .shell .theme-preview { border:0;border-radius:10px;background:var(--ui-soft);box-shadow:none;padding:22px; }.shell .theme-actions { display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px; }.shell .theme-choice { display:flex;align-items:center;gap:10px;justify-content:flex-start;min-height:48px;background:transparent;border:1px solid var(--ui-line);border-radius:9px;color:var(--ui-text);box-shadow:none; }.shell .theme-choice.active { background:var(--ui-soft)!important;color:var(--ui-accent)!important;border-color:var(--ui-accent)!important;box-shadow:none; }.theme-dot.forest { background:linear-gradient(135deg,#a6d49c,#314d39); }
  .ui-select { display:inline-flex;position:relative;vertical-align:middle;max-width:100%;min-width:100px; }.field > .ui-select,.cc label > .ui-select,.smbp-settings-field > .ui-select { width:100%; }
  .ui-select > select[data-ui-enhanced] { position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:0!important;opacity:0!important;overflow:hidden!important;pointer-events:none!important;clip-path:inset(50%)!important; }
  .shell button.ui-select-trigger { display:flex!important;align-items:center;justify-content:space-between;gap:18px;min-height:39px;width:100%;max-width:100%;padding:9px 12px!important;margin:0;border:1px solid var(--ui-line)!important;border-radius:8px!important;background:var(--ui-surface)!important;color:var(--ui-text)!important;box-shadow:none!important;text-align:left;font-size:12px;font-weight:500;cursor:pointer; }
  .ui-select-label { min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:inherit!important; }.ui-select-trigger svg { width:17px;height:17px;flex:0 0 17px;color:var(--ui-muted);transition:transform .15s; }.ui-select-trigger[aria-expanded=true] svg { transform:rotate(180deg); }.shell .ui-select-trigger[aria-expanded=true],.shell .ui-select-trigger:focus-visible { border-color:var(--ui-accent)!important;outline:2px solid var(--ui-soft);outline-offset:2px; }.ui-select-trigger:disabled { opacity:.45;cursor:not-allowed!important; }
  .ui-popover,.ui-tooltip { position:fixed;z-index:2147483647;box-sizing:border-box;border:1px solid var(--ui-line);border-radius:12px;background:var(--ui-surface);color:var(--ui-text);font:13px/1.5 "Segoe UI",system-ui,sans-serif;box-shadow:0 15px 55px #0004;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ui-line) transparent; }
  .ui-popover { padding:6px; }.ui-options { display:grid;gap:2px; }.ui-popover .ui-option { display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 11px;min-height:38px;width:100%;margin:0;border:0;border-radius:6px;background:transparent;color:var(--ui-text);box-shadow:none;text-align:left;font:inherit;cursor:pointer; }.ui-option:hover,.ui-option:focus-visible { background:var(--ui-soft);outline:0; }.ui-option[aria-selected=true] { background:var(--ui-soft);color:var(--ui-accent); }.ui-option:disabled { opacity:.35;cursor:not-allowed; }.ui-option-check { color:var(--ui-accent); }.ui-popover .ui-option-search { position:sticky;top:0;width:100%;min-height:37px;margin:0 0 5px;padding:8px 10px;border:0;border-bottom:1px solid var(--ui-line);border-radius:5px 5px 0 0;background:var(--ui-surface);color:var(--ui-text);font:inherit;outline:0; }.ui-option-search::placeholder { color:var(--ui-muted); }.ui-option-group,.ui-option-empty { padding:10px;font-size:11px;color:var(--ui-muted); }
  .ui-tooltip { padding:12px 14px;font-size:12px;color:var(--ui-muted);pointer-events:none;line-height:1.6;white-space:normal;overflow-wrap:anywhere; }
  .shell .inv-navigation { display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--ui-line); }
  .shell .inv-navigation .inv-cards-tabs { border-bottom:0;flex:1; }
  .shell .inv-refresh { flex:none;min-height:34px;padding:7px 11px;background:none;border:1px solid var(--ui-line);color:var(--ui-muted);font-size:11px;border-radius:7px; }
  .shell .inv-refresh:hover { color:var(--ui-text);border-color:var(--ui-accent); }
  .shell .inv-browser-controls { display:grid;gap:16px;padding:23px 0 18px;border-bottom:1px solid var(--ui-line); }
  .shell :is(.inv-search,.inv-filter-field) { display:flex;flex-direction:column;gap:7px;min-width:0;margin:0; }
  .shell :is(.inv-search,.inv-filter-field)>span { display:flex;align-items:center;gap:5px;color:var(--ui-muted);font-size:11px;font-weight:550; }
  .shell .inv-search input { min-width:0;width:100%;height:44px;padding:10px 13px;font-size:13px!important; }
  .shell .inv-search input::placeholder { color:var(--ui-muted);opacity:.8; }
  .shell .inv-filter-row { display:grid;grid-template-columns:minmax(0,2fr) minmax(110px,.65fr) minmax(180px,1fr);gap:12px; }
  .shell .inv-filter-field .ui-select-trigger { width:100%;min-width:0;max-width:100%;min-height:40px; }
  .shell .inv-filter-bottom { display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap; }
  .shell .inv-toggles { display:flex;flex-wrap:wrap;gap:12px 20px; }
  .shell .inv-toggle { display:inline-flex;align-items:center;gap:7px;margin:0;color:var(--ui-muted);font-size:12px;cursor:pointer; }
  .shell .inv-toggle input { accent-color:var(--ui-accent);cursor:pointer; }
  .shell .inv-reset { min-height:30px;padding:5px 0;background:none;border:0;color:var(--ui-muted);font-size:11px; }
  .shell .inv-reset:hover { color:var(--ui-accent); }
  .shell .inv-results-line { padding:17px 0 4px;font-size:11px;color:var(--ui-muted); }
  .shell .inv-results-line b { color:var(--ui-text);font-weight:600; }
  .shell [data-inv-overview-results] .inv-card-grid { margin-top:10px;grid-template-columns:repeat(auto-fill,minmax(155px,1fr));gap:22px 16px; }
  .shell [data-inv-overview-results] .inv-card { padding:0 0 8px;border:0;border-radius:0;background:none;box-shadow:none; }
  .shell [data-inv-overview-results] .inv-card:hover { transform:translateY(-2px);background:none; }
  .shell [data-inv-overview-results] .inv-card b { color:var(--ui-text); }
  .shell .inv-card-cover video { display:block;width:100%;height:100%;object-fit:cover; }
  .shell [data-inv-overview-results] .inv-card>span { color:var(--ui-muted); }
  .shell [data-inv-overview-results] .empty { grid-column:1/-1; }
  .shell .inv-more { display:block;margin:24px auto 5px;min-height:38px;min-width:180px;border:1px solid var(--ui-line);border-radius:8px;background:var(--ui-soft);color:var(--ui-text);font-size:12px; }
  .shell .inv-same-controls { grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);align-items:end; }
  @media(max-width:720px) { .shell .inv-filter-row { grid-template-columns:1fr 1fr; }.shell .inv-filter-row>.inv-filter-field:first-child { grid-column:1/-1; }.shell .inv-same-controls { grid-template-columns:1fr; }.shell .inv-navigation { align-items:flex-start; }.shell .inv-navigation .inv-cards-tabs { gap:3px; }.shell .inv-refresh { margin-top:12px; }.shell [data-inv-overview-results] .inv-card-grid { grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 10px; } }
  /* Sniper: compact canvas rows, without the old giant countdown/card panels. */
  .shell .sniper-head::before,.shell .sniper-card::before { content:none!important;display:none!important; }
  .shell .sniper-head .section-head h3 { display:flex;align-items:center;gap:6px; }
  .shell .sniper-head-actions { display:flex;gap:7px;flex-wrap:wrap; }
  .shell .sniper-head-actions button,.shell .sniper-attention button { padding:7px 11px;min-height:32px;border-radius:7px;font-size:11px;background:none;border:1px solid var(--ui-line);color:var(--ui-text); }
  .shell .sniper-control-row { display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:15px;margin-top:18px; }
  .shell .sniper-control-row .mswitch { display:inline-flex;position:relative;align-items:center;gap:10px;min-height:26px;padding:0;border:0;background:none;font-size:12px;color:var(--ui-text);cursor:pointer; }
  .shell .sniper-control-row .mswitch input { position:absolute!important;opacity:0!important;width:1px!important;height:1px!important;min-height:0!important;margin:0!important;padding:0!important; }
  .shell .sniper-control-row .mswitch-track { display:block;position:relative;width:38px;height:22px;flex:none;border-radius:99px;background:var(--ui-surface-2); }
  .shell .sniper-control-row .mswitch-track::after { content:'';position:absolute;inset:3px auto auto 3px;width:16px;height:16px;border-radius:50%;background:var(--ui-muted);transition:transform .15s; }
  .shell .sniper-control-row .on .mswitch-track { background:var(--ui-accent); }.shell .sniper-control-row .on .mswitch-track::after { transform:translateX(16px);background:var(--ui-bg); }
  .shell .sniper-control-row input:focus-visible+.mswitch-track { outline:2px solid var(--ui-accent);outline-offset:3px; }
  .shell .sniper-metrics { display:flex;gap:20px;flex-wrap:wrap;color:var(--ui-muted);font-size:11px; }.shell .sniper-metrics b { color:var(--ui-text);font-weight:650; }
  .shell .sniper-view-tabs { padding:12px 0;margin:0;border:0;border-bottom:1px solid var(--ui-line);border-radius:0;background:none;box-shadow:none; }
  .shell .sniper-view-tabs button { color:var(--ui-muted);font-size:12px;font-weight:550; }.shell .sniper-view-tabs button.active { color:var(--ui-text);background:var(--ui-soft);border-color:transparent;box-shadow:none; }.shell .sniper-view-tabs button span { background:transparent;color:inherit; }
  .shell .sniper-grid { display:grid;grid-template-columns:1fr;gap:0; }
  .shell .sniper-card,.shell .sniper-card.is-armed,.shell .sniper-card.is-history { display:grid;grid-template-columns:76px minmax(0,1fr) 220px;align-items:center;gap:20px;padding:22px 0;border:0;border-bottom:1px solid var(--ui-line);border-radius:0;background:none;box-shadow:none;overflow:visible; }
  .shell .sniper-card.is-history { grid-template-columns:64px minmax(0,1fr); }
  .shell .sniper-card .sniper-cover,.shell .sniper-card.is-history .sniper-cover { display:grid;place-items:center;position:relative;overflow:hidden;width:76px;height:100px;min-height:0;max-height:none;aspect-ratio:auto;border:0;border-radius:9px;background:var(--ui-soft);color:var(--ui-muted); }
  .shell .sniper-card.is-history .sniper-cover { width:64px;height:80px; }
  .shell .sniper-cover img { width:100%;height:100%;object-fit:contain; }.shell .sniper-cover em { position:absolute;inset:auto 0 0;padding:3px 0;border-radius:0;background:var(--ui-accent);color:var(--ui-bg);font-size:8px;font-style:normal;text-align:center;box-shadow:none; }
  .shell .sniper-placeholder { display:grid;place-content:center;font-size:30px;background:none; }.shell .sniper-placeholder::before { content:none; }
  .shell .sniper-copy { display:grid;gap:7px;min-width:0; }.shell .sniper-title { display:flex;gap:12px;align-items:center;flex-wrap:wrap; }.shell .sniper-title b,.shell .sniper-card.is-history .sniper-title b { font-size:14px;font-weight:650;color:var(--ui-text);overflow-wrap:anywhere; }
  .shell .sniper-title>span { padding:0;color:var(--ui-muted);background:none;border:0;font-size:10px;white-space:nowrap; }.shell .is-armed .sniper-title>span { color:var(--ui-accent); }
  .shell .sniper-facts { display:flex;gap:15px;align-items:center;margin:0;padding:0;border:0;font-size:11px; }.shell .sniper-facts>b { color:var(--ui-text);font-weight:600; }.shell .sniper-facts>span { min-width:0;padding:0;background:none;border:0;color:var(--ui-muted); }
  .shell .sniper-card .sniper-countdown { font-size:12px;font-weight:600;line-height:1.5;color:var(--ui-accent);letter-spacing:.3px;margin:0; }.shell .sniper-release,.shell .sniper-card.is-history .sniper-release { font-size:10px;line-height:1.5;color:var(--ui-muted);margin:0; }
  .shell .sniper-purchase { display:grid;gap:8px;padding:0;border:0;margin:0; }.shell .sniper-quantity-row { display:grid;grid-template-columns:27px 44px 27px minmax(0,1fr);gap:4px;align-items:center;justify-content:stretch; }
  .shell .sniper-quantity-row button { width:27px;height:27px;min-height:0;padding:0;border:1px solid var(--ui-line);background:none;color:var(--ui-text);border-radius:6px; }.shell .sniper-quantity-row input { width:44px;min-height:27px;height:27px;padding:0;text-align:center;font-size:12px; }.shell .sniper-quantity-row output { text-align:right;color:var(--ui-muted);font-size:11px;white-space:nowrap; }
  .shell .sniper-quick { display:flex;gap:4px;margin:0; }.shell .sniper-quick button { flex:1;min-height:23px;padding:3px 5px;background:none;border:0;border-radius:5px;font-size:10px;color:var(--ui-muted); }.shell .sniper-quick button.active { background:var(--ui-soft);color:var(--ui-accent);box-shadow:none; }
  .shell .sniper-card-actions { display:flex;gap:6px; }.shell .sniper-card-actions button { flex:1;min-height:31px;padding:6px 10px;border-radius:7px;font-size:11px; }.shell .sniper-card-actions button:not(.primary) { flex:0 0 auto;color:var(--ui-muted);background:none;border:1px solid var(--ui-line); }
  .shell .sniper-history-state { font-size:11px;font-weight:550;color:var(--ui-accent);margin:0; }.shell .sniper-empty { padding:40px 10px;border:0;background:none; }.shell .sniper-empty b { font-weight:500;font-size:13px;color:var(--ui-muted); }
  .shell .sniper-log,.shell .sniper-attention { margin-top:16px;padding:0;border:0;border-bottom:1px solid var(--ui-line);border-radius:0;background:none;color:var(--ui-muted);font-size:11px; }.shell .sniper-log summary,.shell .sniper-attention summary { padding:12px 0;cursor:pointer; }.shell .sniper-log p { display:flex;gap:15px;line-height:1.6;margin:0;padding:8px 0;border:0;overflow-wrap:anywhere; }.shell .sniper-log time { flex:0 0 45px; }.shell .sniper-attention>div { display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:10px 0; }.shell .sniper-attention span { flex:1;color:var(--ui-muted); }.shell .sniper-message { margin:12px 0 0;padding:8px 0;border:0;background:none;color:#dd8e8e;font-size:12px; }
  @media(max-width:800px) { .shell .sniper-card,.shell .sniper-card.is-armed { grid-template-columns:64px minmax(0,1fr);gap:12px; }.shell .sniper-card .sniper-cover { width:64px;height:84px; }.shell .sniper-purchase { grid-column:1/-1;grid-template-columns:minmax(115px,1fr) minmax(100px,1fr);gap:8px 12px; }.shell .sniper-quick { grid-row:2; }.shell .sniper-card-actions { grid-column:2;grid-row:1/3;align-self:center; }.shell .sniper-quantity-row { grid-template-columns:24px 37px 24px minmax(0,1fr); }.shell .sniper-quantity-row input { width:37px; }.shell .sniper-head .section-head { align-items:flex-start;flex-wrap:wrap; }.shell .sniper-metrics { gap:12px; } }
  @media(max-width:420px) { .shell .sniper-purchase { grid-template-columns:1fr; }.shell .sniper-card-actions { grid-column:1;grid-row:3; }.shell .sniper-head-actions { width:100%; }.shell .sniper-head-actions button { flex:1; } }
  /* Battlepass workspaces use the same canvas as the rest of Helper. */
  .shell .bp-identity-error { padding:30px 0;display:grid;gap:12px;justify-items:start;color:var(--ui-text); }
  .shell .bp-identity-error strong { font-size:15px; }.shell .bp-identity-error p { margin:0;color:var(--ui-muted);font-size:12px;line-height:1.6; }
  .shell .bp-identity-error button { background:var(--ui-soft);border:1px solid var(--ui-line);color:var(--ui-text);border-radius:7px;padding:9px 13px;font-size:12px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas[hidden] { display:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas { height:auto!important;max-height:none!important;padding:0!important;gap:0!important;overflow:visible!important;color:var(--ui-text)!important;background:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-session,.smbp-meta,.smbp-chip,.smbp-status,.smbp-statusbar,.smbp-daily-exp,.smbp-section,.smbp-section-content,.smbp-section-accordion,.smbp-utility-accordion,.smbp-item) { background:none!important;box-shadow:none!important;border-radius:0!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session { display:grid!important;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:18px 35px;padding:24px 0 0!important;margin:0!important;border:0!important;min-width:0;overflow:visible!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session::before,.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session::after { display:none!important;content:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-meta { display:flex;gap:26px;margin:0;min-width:0;flex-wrap:wrap; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-chip { display:flex;align-items:baseline;gap:7px;padding:0;min-height:0;border:0!important;line-height:1.4; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-chip strong { font-size:25px;line-height:1.25;font-weight:650;letter-spacing:-.8px;color:var(--ui-text)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-chip span { font-size:11px;color:var(--ui-muted)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-status { display:block!important;min-width:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-statusbar { display:flex;align-items:baseline;justify-content:flex-end;gap:9px;flex-wrap:wrap;padding:0!important;border:0!important;min-height:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-statusbar strong { color:var(--ui-accent)!important;font-size:10px;font-weight:600; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-statusbar span { font-size:11px;color:var(--ui-muted)!important;line-height:1.6;overflow-wrap:anywhere; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-statusbar--error :is(strong,span) { color:#e26673!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session-details { grid-column:1/-1;margin:0;border-bottom:1px solid var(--ui-line); }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session-details>summary { display:flex;justify-content:space-between;gap:12px;padding:10px 0 13px;list-style:none;cursor:pointer;color:var(--ui-muted);font-size:11px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session-details>summary::-webkit-details-marker { display:none; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session-details[open]>summary { color:var(--ui-text); }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session-content { display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:24px;padding:0 0 16px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-current,.smbp-log) { display:flex!important;flex-direction:column;gap:7px;padding:0!important;border:0!important;min-height:0;min-width:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-current,.smbp-log)>strong,.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-head>strong { font-size:10px;font-weight:600;color:var(--ui-muted)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-head { display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:20px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-toggle { flex:0 0 auto;border:0;background:transparent;color:var(--ui-muted);padding:2px 0;font:inherit;font-size:10px;cursor:pointer; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-toggle:hover { color:var(--ui-text); }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-toggle[hidden] { display:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-current>span,.smbp-log-empty,.smbp-log-entry,.smbp-log-group-title) { color:var(--ui-muted)!important;font-size:11px;line-height:1.6; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-list { max-height:144px!important;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--ui-line) transparent;scrollbar-gutter:stable;overscroll-behavior:contain;padding:2px 8px 4px 0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-list[data-expanded=true] { max-height:min(240px,30vh)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-list[data-expanded=false] .smbp-log-entry { white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:20px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-group { border:0;background:none;padding:0;min-width:0;flex-shrink:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-log-group-title { white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-log-entry,.smbp-current>span) { overflow-wrap:anywhere;min-width:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-buttons { display:flex!important;flex-wrap:wrap;gap:8px;padding:17px 0;margin:0;border-bottom:1px solid var(--ui-line); }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-btn { flex:0 1 auto;min-height:36px;padding:8px 13px;border-radius:7px!important;font-family:inherit;font-size:11px;font-weight:600;line-height:1.5;box-shadow:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-btn-secondary { color:var(--ui-text)!important;background:none!important;border:1px solid var(--ui-line)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-btn-secondary,.smbp-link):hover { background:var(--ui-soft)!important;border-color:var(--ui-accent)!important;transform:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(button,[role=button],summary):focus-visible { outline:2px solid var(--ui-accent)!important;outline-offset:3px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-daily-exp { display:flex;gap:15px;align-items:center;justify-content:space-between;padding:12px 0!important;border:0!important;border-bottom:1px solid var(--ui-line)!important;margin:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-daily-exp>div:first-child { display:flex;gap:10px;align-items:baseline; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-daily-exp :is(strong,span,.smbp-daily-exp-value) { color:var(--ui-muted)!important;font-size:11px;font-weight:500;background:none!important;border:0!important;padding:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-daily-exp-value { color:var(--ui-accent)!important;font-weight:600!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-list { display:flex!important;flex-direction:column;gap:0;padding:0;margin:0;overflow:visible!important;flex:initial; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-item { min-height:0!important;margin:0!important;transform:none!important;border:0!important;border-bottom:1px solid var(--ui-line)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-item::before { display:none!important;content:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section-accordion { gap:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-item-summary { padding:19px 0 14px!important;min-height:0!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-item-summary strong { font-size:14px!important;font-weight:600; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-item-summary .smbp-progress { color:var(--ui-muted)!important;background:none!important;border:0!important;padding:0!important;font-size:11px!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section-content { gap:0;padding:0!important;border:0!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-row { display:grid;grid-template-columns:minmax(180px,1fr) 100px 80px minmax(130px,auto);align-items:center;gap:18px;padding:19px 0!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-copy { min-width:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-copy .smbp-item-head { display:flex;align-items:center;justify-content:flex-start;gap:4px;margin:0 0 8px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-copy strong { flex:0 1 auto;font-size:13px!important;line-height:1.5!important;font-weight:600!important;overflow-wrap:anywhere; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-item-meta { display:flex;flex-wrap:wrap;gap:6px 12px;margin:0!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-badge { padding:0!important;background:none!important;border:0!important;color:var(--ui-muted)!important;font-size:10px!important;font-weight:500;box-shadow:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-badge-state--ready,.smbp-badge-state--running) { color:var(--ui-accent)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-badge-state--error { color:#e26673!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-item-note { color:var(--ui-muted)!important;font-size:11px;line-height:1.6;padding:0;margin-top:7px;background:none;border:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-meter { display:grid;gap:8px;min-width:0; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-meter .smbp-progress { font-size:12px!important;font-weight:500;padding:0!important;color:var(--ui-text)!important;background:none!important;border:0!important;font-variant-numeric:tabular-nums; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-track { height:3px;background:var(--ui-line);border-radius:2px;overflow:hidden; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-track i { display:block;height:100%;background:var(--ui-accent);transition:width .2s; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-exp { color:var(--ui-accent);font-size:11px;font-weight:600;white-space:nowrap; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-action-row { display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:7px;margin:0!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-link { display:inline-flex;align-items:center;justify-content:center;min-height:32px;padding:7px 10px;border-radius:7px;border:1px solid var(--ui-line);background:none!important;color:var(--ui-text)!important;font-family:inherit;font-size:10px;font-weight:600;cursor:pointer;text-decoration:none;line-height:1.5; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-plan-link { color:var(--ui-muted)!important;border-color:transparent; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas button:disabled { opacity:.4!important;cursor:default!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-history,.smbp-queue) { margin:0;padding:0!important;border:0!important;border-bottom:1px solid var(--ui-line)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-history-head,.smbp-queue-head) { min-height:38px;padding:12px 0;font-size:10px;color:var(--ui-muted)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas :is(.smbp-history-entry,.smbp-queue-item) { padding:8px 0;background:none;border-color:var(--ui-line);color:var(--ui-muted);font-size:11px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section { display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:5px;padding:23px 0 12px!important;border:0!important;border-bottom:1px solid var(--ui-line)!important;margin:0!important;min-width:0;min-height:0;overflow:visible; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section::before,.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section::after { content:none!important;display:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section strong { color:var(--ui-text)!important;font-size:14px;font-weight:600;text-transform:none;letter-spacing:0;line-height:1.5;max-width:100%;overflow-wrap:anywhere; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section>span { color:var(--ui-muted)!important;font-size:11px;margin:0;line-height:1.5;max-width:100%;overflow-wrap:anywhere; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-row { display:grid;grid-template-columns:54px 84px minmax(0,1fr) minmax(90px,120px) auto;align-items:center;gap:22px;padding:20px 0!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-step { display:flex;flex-direction:column;gap:5px;align-items:flex-start; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-step span { font-size:9px;letter-spacing:.3px;color:var(--ui-muted); }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-step strong { font-size:26px;font-weight:550;letter-spacing:-1px;color:var(--ui-text)!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-art { width:84px;height:84px;display:flex;align-items:center;justify-content:center;color:var(--ui-accent);font-size:32px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-img { width:100%!important;height:100%!important;max-width:none!important;object-fit:contain!important;border:0!important;border-radius:8px;background:none!important;box-shadow:none!important; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-copy { min-width:0;display:grid;gap:9px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-tier { font-size:10px;font-weight:600;color:var(--ui-muted);letter-spacing:.4px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-contents { display:flex;flex-wrap:wrap;gap:10px 25px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-content { display:flex;align-items:baseline;gap:8px;flex-wrap:wrap; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-content>span { flex-basis:100%;color:var(--ui-muted);font-size:9px; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-contents strong { color:var(--ui-text)!important;font-size:13px;font-weight:600;line-height:1.6;overflow-wrap:anywhere; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-content>b { color:var(--ui-accent);font-size:12px;font-weight:600;white-space:nowrap; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-status { font-size:11px;color:var(--ui-muted);line-height:1.5; }
  .shell .workspace .main-scroll .bp-host.smbp-canvas [data-reward-state=ready] .smbp-reward-status { color:var(--ui-accent); }
  .shell .workspace .main-scroll .bp-host.smbp-canvas [data-reward-state=claimed] .smbp-reward-step strong { color:var(--ui-muted)!important; }
  @media(max-width:1000px) { .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-row { grid-template-columns:minmax(0,1fr) auto;gap:12px 20px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-copy { grid-column:1;grid-row:1; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-exp { grid-column:2;grid-row:1;justify-self:end; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-task-meter { grid-column:1;grid-row:2;max-width:150px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-action-row { grid-column:2;grid-row:2; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-row { grid-template-columns:40px 70px minmax(0,1fr);gap:12px 18px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-art { width:70px;height:70px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-status { grid-column:3; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-claim-reward { grid-column:3;justify-self:start; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session { grid-template-columns:1fr;gap:15px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-statusbar { justify-content:flex-start; } }
  @media(max-width:720px) { .shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-session-content { grid-template-columns:1fr;gap:14px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-row { gap:12px;grid-template-columns:35px 60px minmax(0,1fr); }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-art { width:60px;height:70px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-reward-step strong { font-size:23px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-daily-exp>div:first-child { flex-wrap:wrap;gap:4px 8px; }.shell .workspace .main-scroll .bp-host.smbp-canvas .smbp-section { flex-wrap:wrap; } }
  @media(prefers-reduced-motion:reduce) { .shell,.shell * { transition:none!important;animation:none!important; } }
  @media(max-width:900px) { .shell { grid-template-rows:minmax(0,1fr)!important; }.shell .sidebar { border-right:1px solid var(--ui-line);border-bottom:0; }.shell .sidebar-scroll { max-height:none; }.shell .workspace-head { padding:23px 24px; }.shell .main-scroll { padding:6px 24px 24px; }.shell .side-group { margin:0; }.shell .side-subnav { margin-left:19px;padding-left:12px; } }
  @media(max-width:720px) { .shell,.shell.collapsed { --sidebar-w:66px;width:calc(100vw - 16px);height:calc(100vh - 16px);border-radius:14px; }.shell .sidebar { padding:15px 7px 10px; }.shell .brand { padding:0 0 12px;justify-content:center; }.shell .brand-mark { flex:0 0 32px; }.shell .brand-copy,.shell .brand .close,.shell .side-label,.shell .sub-status,.shell .nav-copy,.shell .nav-chevron,.shell .nav-sub-label,.shell .ui-reorder,.shell .ui-foot-label { display:none!important; }.shell .side-tab { width:44px;justify-content:center;padding:0; }.shell .side-subnav { display:grid;margin:5px 0 8px;padding:4px 0;border-left:0;border-top:1px solid var(--ui-line); }.shell .side-subtab { width:44px;justify-content:center;padding:5px; }.shell .sidebar-foot { display:grid;justify-content:center; }.shell .sidebar-foot button { width:40px;margin:0!important; }.shell .workspace-head { padding:20px 17px;min-height:95px; }.shell .workspace-head h2 { font-size:22px; }.shell .ui-version,.shell .ui-theme-name { display:none; }.shell .ui-theme-shortcut { padding:8px; }.shell .main-scroll { padding:5px 17px 24px; }.shell .overview { grid-template-columns:1fr!important;padding:10px 0; }.shell .stat-box,.shell .stat-box:first-child { min-height:auto;padding:13px 0!important; }.shell .stat-box + .stat-box { border-left:0!important;border-top:1px solid var(--ui-line)!important; }.shell .stat-box > b { font-size:27px; }.shell .grid.two,.shell .cc-grid { grid-template-columns:1fr!important; }.shell .norma-server-card { align-items:flex-start; }.shell .action-row button { flex:1 1 auto; }.shell .ui-head-actions { gap:4px; } }

  /* Inventory detail and upgrade receipt share the same responsive gallery. */
  .cardx-overlay { --ui-bg:#11151e;--ui-text:#e9edf6;--ui-muted:#96a1b7;--ui-line:#8999b22e;--ui-surface:#1b2130;--ui-accent:#a0aaff;--ui-soft:#a0aaff15;--cardx-rank:#9aa8ba; padding:20px;box-sizing:border-box;font-family:"Segoe UI",Inter,system-ui,sans-serif;color:var(--ui-text); }
  .cardx-overlay * { box-sizing:border-box; }
  .cardx-overlay .r-e { --cardx-rank:#adc4da; }.cardx-overlay .r-d { --cardx-rank:#79c69d; }.cardx-overlay .r-c { --cardx-rank:#89c1ed; }.cardx-overlay .r-b { --cardx-rank:#b7a1e7; }.cardx-overlay .r-a { --cardx-rank:#e6bc7a; }.cardx-overlay :is(.r-s,.r-re,.r-ev) { --cardx-rank:#e8a2ad; }
  .cardx-overlay .cardx-modal { display:block;width:min(960px,100%);max-width:960px;max-height:calc(100dvh - 40px);padding:26px 30px 30px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ui-line) transparent;gap:0;border:1px solid var(--ui-line);border-radius:22px;background:radial-gradient(ellipse at 5% 0%,color-mix(in srgb,var(--ui-accent) 8%,transparent),transparent 55%),var(--ui-bg);color:var(--ui-text);box-shadow:0 28px 90px #0007; }
  .cardx-overlay .cardx-close { top:18px;right:18px;display:flex;align-items:center;justify-content:center;width:32px;height:32px;min-height:32px;margin:0;padding:0;border:1px solid var(--ui-line);border-radius:10px;background:var(--ui-soft);color:var(--ui-muted);font:400 22px/1 inherit;cursor:pointer; }
  .cardx-overlay .cardx-close:hover { color:var(--ui-text);background:var(--ui-surface); }
  .cardx-heading { display:flex;align-items:center;gap:12px;min-height:28px;margin:0 40px 23px 0;flex-wrap:wrap; }
  .cardx-eyebrow { font-size:10px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:var(--ui-muted); }
  .cardx-overlay .cardx-won { display:inline-flex;align-items:center;align-self:auto;gap:6px;padding:4px 9px;min-height:26px;border:1px solid color-mix(in srgb,var(--ui-accent) 30%,transparent);border-radius:6px;color:var(--ui-accent);background:var(--ui-soft);font-size:11px;font-weight:600; }
  .cardx-layout { display:grid;grid-template-columns:minmax(220px,320px) minmax(0,1fr);gap:34px;align-items:start; }
  .cardx-art { min-width:0;display:grid;gap:12px; }
  .cardx-overlay .cardx-cover { width:100%;max-width:100%;padding:0;border-radius:14px;aspect-ratio:2/3;display:flex;align-items:center;justify-content:center;overflow:hidden;background:color-mix(in srgb,var(--ui-surface) 70%,transparent);box-shadow:0 16px 32px #0003; }
  .cardx-overlay .cardx-cover :is(img,video) { width:100%;height:100%;object-fit:contain;display:block; }
  .cardx-overlay .cardx-no-art { font-size:13px!important;color:var(--ui-muted);min-height:0!important; }
  .cardx-art-caption { text-align:center;font-size:10px;color:var(--ui-muted);letter-spacing:.2px; }
  .cardx-details { min-width:0;display:flex;flex-direction:column;align-items:stretch; }
  .cardx-identity { display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px; }
  .cardx-rank { display:inline-flex;align-items:center;min-height:27px;padding:4px 10px;border:1px solid color-mix(in srgb,var(--cardx-rank) 40%,var(--ui-line));border-radius:6px;background:color-mix(in srgb,var(--cardx-rank) 10%,transparent);color:var(--ui-text);font-size:11px;font-weight:650; }
  .cardx-overlay .cardx-fav { font-size:10px;color:var(--ui-accent); }
  .cardx-overlay .cardx-name { margin:0 0 7px;font-size:clamp(25px,3vw,34px);font-weight:650;letter-spacing:-1px;line-height:1.15;text-align:left;color:var(--ui-text);overflow-wrap:anywhere; }
  .cardx-overlay :is(.cardx-link,.cardx-title-plain) { display:block;margin:0;color:var(--ui-muted);font-size:13px;font-weight:400;line-height:1.6;text-align:left;overflow-wrap:anywhere; }
  .cardx-overlay .cardx-link:hover { color:var(--ui-accent); }
  .cardx-owned { display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 14px;margin:22px 0;padding:12px 0;border-top:1px solid var(--ui-line);border-bottom:1px solid var(--ui-line);font-size:12px;color:var(--ui-muted); }
  .cardx-owned strong { margin-left:auto;font-size:25px;line-height:1.2;font-weight:600;letter-spacing:-.5px;color:var(--ui-text);font-variant-numeric:tabular-nums; }
  .cardx-owned small { font-size:12px;font-weight:400;color:var(--ui-muted); }
  .cardx-awakened { flex-basis:100%;font-size:10px; }
  .cardx-overlay h3 { display:flex;align-items:center;gap:7px;margin:0 0 12px;font-size:11px;font-weight:600;color:var(--ui-muted);letter-spacing:.2px; }
  .cardx-help { display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border:1px solid var(--ui-line);border-radius:50%;color:var(--ui-muted);font-size:10px;cursor:help; }
  .cardx-overlay :is(button,a,[tabindex]):focus-visible { outline:2px solid var(--ui-accent);outline-offset:3px; }
  .cardx-metrics { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 24px;margin-bottom:20px; }
  .cardx-overlay .cardx-metric { display:flex;flex-direction:column;align-items:flex-start;gap:5px;width:100%;min-width:0;min-height:0;margin:0;padding:0;background:none;border:0;border-radius:0;color:var(--ui-text);text-align:left;box-shadow:none;font-family:inherit; }
  .cardx-metric>span { font-size:11px;color:var(--ui-muted); }
  .cardx-metric i { font-style:normal;color:var(--ui-accent);font-size:11px; }
  .cardx-metric>b { font-size:24px;font-weight:550;letter-spacing:-.6px;line-height:1.2;font-variant-numeric:tabular-nums; }
  .cardx-metric-link { cursor:pointer; }.cardx-metric-link:hover>span { color:var(--ui-accent); }
  .cardx-facts { display:grid;gap:10px;margin:0;font-size:12px; }
  .cardx-fact { display:flex;align-items:baseline;justify-content:space-between;gap:20px;min-width:0; }
  .cardx-fact dt { color:var(--ui-muted); }.cardx-fact dd { margin:0;text-align:right;overflow-wrap:anywhere;color:var(--ui-text); }
  .cardx-fact a { color:var(--ui-text);text-decoration:none; }.cardx-fact a:hover { color:var(--ui-accent);text-decoration:underline; }
  .cardx-battle,.cardx-description { margin-top:22px;padding-top:18px;border-top:1px solid var(--ui-line); }
  .cardx-battle-stats { display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:15px; }.cardx-battle-stats .cardx-metric>b { font-size:20px; }
  .cardx-skill { margin-top:16px;font-size:12px; }.cardx-skill>span { margin-left:10px;color:var(--ui-accent);font-size:10px; }
  .cardx-overlay :is(.cardx-description,.cardx-skill) p { margin:8px 0 0;font-size:12px;line-height:1.7;color:var(--ui-muted);overflow-wrap:anywhere; }
  .cardx-overlay .cardx-actions { display:flex;gap:8px;justify-content:flex-start;flex-wrap:wrap;padding-top:24px;margin-top:auto; }
  .cardx-overlay .cardx-btn { display:inline-flex;align-items:center;justify-content:center;gap:18px;width:auto;min-height:38px;padding:8px 13px;border:1px solid var(--ui-line);border-radius:8px;background:transparent;color:var(--ui-text);font:600 11px/1.5 "Segoe UI",system-ui,sans-serif;cursor:pointer;text-decoration:none; }
  .cardx-overlay .cardx-btn:hover { background:var(--ui-soft); }.cardx-overlay .cardx-primary { background:var(--ui-accent);color:var(--ui-bg);border-color:transparent; }.cardx-overlay .cardx-primary:hover { background:color-mix(in srgb,var(--ui-accent) 85%,var(--ui-bg)); }
  .cardx-overlay .cardx-list-mode { width:min(620px,100%);min-height:260px;padding-top:65px; }
  .cardx-overlay :is(.cardx-list-head b,.cardx-user-tx b,.cardx-src b) { color:var(--ui-text); }
  .cardx-overlay :is(.cardx-list-empty,.cardx-user-tx small,.cardx-src small) { color:var(--ui-muted); }
  .cardx-overlay :is(.cardx-user,.cardx-src,.cardx-back) { background:var(--ui-soft);border-color:var(--ui-line);color:var(--ui-text); }
  @media(max-width:680px) { .cardx-overlay { padding:12px; }.cardx-overlay .cardx-modal { max-height:calc(100dvh - 24px);padding:20px;border-radius:18px; }.cardx-layout { grid-template-columns:1fr;gap:24px; }.cardx-art { width:min(230px,100%);margin:0 auto; }.cardx-heading { margin-bottom:20px;gap:8px; }.cardx-overlay .cardx-name { font-size:27px; }.cardx-owned { margin:18px 0; }.cardx-metrics { gap:16px 20px; }.cardx-overlay .cardx-list-mode { padding-top:65px; } }

  .shell .rh-notifications { padding:22px 0; }
  .shell .rh-notification-head,.shell .rh-notification-foot { display:flex;align-items:center;justify-content:space-between;gap:15px;flex-wrap:wrap; }
  .shell .rh-notification-head>div { display:flex;align-items:center;font-size:11px; }
  .shell .rh-notification-row { display:grid;grid-template-columns:minmax(0,1fr) 70px auto;gap:20px;align-items:center;padding:18px 0;border-bottom:1px solid var(--ui-line); }
  .shell .rh-notification-row strong { color:var(--ui-text);font-size:13px;font-weight:550; }.shell .rh-notification-row small { display:block;color:var(--ui-muted);font-size:10px;margin-top:4px; }
  .shell .rh-notification-count { text-align:right;color:var(--ui-text);font-size:20px;line-height:1.3;font-variant-numeric:tabular-nums; }
  .shell .rh-notification-row button,.shell .rh-notification-head button,.shell .rh-notification-foot button { margin:0; }
  .shell .rh-notifications .sub-tab span { color:var(--ui-muted);font-size:10px; }
  .shell .rh-notification-status { min-height:22px;margin:18px 0 10px;font-size:12px;color:var(--ui-accent); }
  .shell .rh-notification-error { color:#dc6c7a;font-size:12px;line-height:1.7; }
  .shell .rh-notification-foot { padding-top:14px;border-top:1px solid var(--ui-line); }.shell .rh-notification-foot a { font-size:11px;color:var(--ui-muted);text-decoration:none; }.shell .rh-notification-foot a:hover { color:var(--ui-accent); }
  @media(max-width:600px) { .shell .rh-notification-row { gap:10px;grid-template-columns:minmax(0,1fr) 45px auto; }.shell .rh-notification-row strong { font-size:12px; }.shell .rh-notification-row button { padding:7px 9px;font-size:11px; }.shell .rh-notification-count { font-size:18px; } }

  /* Season entry uses the same open canvas as the rest of Battlepass. */
  .shell .workspace .main-scroll .bp-host .smbp-registration-card { padding:30px 0!important;border:0!important;border-radius:0!important;background:none!important;box-shadow:none!important;color:var(--ui-text)!important;overflow:visible; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-kicker { color:var(--ui-muted)!important;font-weight:550; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-state { color:var(--ui-accent)!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-card h2 { color:var(--ui-text)!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-meta :is(div,dt,dd) { padding:0;background:none;border:0;border-radius:0;box-shadow:none; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-meta dt { color:var(--ui-muted)!important; }.shell .workspace .main-scroll .bp-host .smbp-registration-meta dd { color:var(--ui-text)!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-actions .smbp-btn { flex:0 1 auto;width:auto;box-shadow:none!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-actions .smbp-btn-primary { background:var(--ui-accent)!important;border:1px solid transparent!important;color:var(--ui-bg)!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-actions .smbp-btn-primary:hover { background:color-mix(in srgb,var(--ui-accent) 86%,var(--ui-bg))!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-actions .smbp-btn-secondary { background:none!important;border:0!important;color:var(--ui-muted)!important;box-shadow:none!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-actions .smbp-btn-secondary:hover { background:var(--ui-soft)!important;color:var(--ui-text)!important; }
  .shell .workspace .main-scroll .bp-host .smbp-registration-actions .smbp-registration-help { background:none!important;color:var(--ui-muted)!important;border:1px solid var(--ui-line)!important;box-shadow:none!important; }
  @media(max-width:600px) { .shell .workspace .main-scroll .bp-host .smbp-registration-card { padding:25px 0!important; } }

  .shell .pack-tile-actions { display:grid;grid-template-columns:39px minmax(0,1fr);gap:8px;width:92%;justify-self:center; }
  .shell .pack-tile .pack-tile-actions .pack-open-btn { width:100%;margin:0;min-height:39px; }
  .shell .pack-preview-btn { display:flex;align-items:center;justify-content:center;width:39px;min-height:39px;margin:0;padding:8px;border:1px solid var(--ui-line);border-radius:8px;background:none;color:var(--ui-muted);box-shadow:none; }
  .shell .pack-preview-btn svg { width:19px;height:19px; }.shell .pack-preview-btn:hover { background:var(--ui-soft);color:var(--ui-accent); }
`;
