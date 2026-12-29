export const dashboardEn = {
  "dashboard.title": "Your Job Feed",
  "dashboard.confirmedMatch.one": "{count} confirmed match",
  "dashboard.confirmedMatch.other": "{count} confirmed matches",
  "dashboard.fromCache": "⚡ from cache",
  "dashboard.freshlyFiltered": "✨ freshly filtered",
  "dashboard.pipelineLog": "· {total} fetched → {after} after your Gemini filter",
  "dashboard.rebuild": "↺ Rebuild cache",
  "dashboard.empty.noMatches":
    "No jobs matched your filter settings. Try widening your Gemini prompt or enabling more pipelines.",
  "dashboard.empty.noPipelineJobs":
    'No jobs in this pipeline. Switch to "All" or enable this pipeline in Settings.',
  "dashboard.locationReview.collapsed": "▸ Location needs review ({count})",
  "dashboard.locationReview.expanded": "▾ Location needs review ({count})",
  "dashboard.locationReview.description":
    "These passed your role criteria, but the source did not confirm an eligible country. They are not included in your match count or ranking.",
  "dashboard.loading.rebuildingTitle": "Running your Gemini filter…",
  "dashboard.loading.title": "Loading your job feed…",
  "dashboard.loading.rebuildingDetail":
    "This takes 10–15 seconds on first load after a cron run. Subsequent opens are instant.",
  "dashboard.loading.detail": "Checking your cached results…",
  "dashboard.error.retry": "Retry",
  "dashboard.filterAria": "Filter jobs by pipeline",
  "dashboard.tab.all": "All ({count})",
  "dashboard.tab.regional": "🏠 Regional",
  "dashboard.tab.worldwide": "🌐 Worldwide",
  "dashboard.tab.elsewhere": "🌐 Elsewhere",
  "dashboard.tab.local": "🌍 Local",
};

export const dashboardDe: Record<keyof typeof dashboardEn, string> = {
  "dashboard.title": "Dein Job-Feed",
  "dashboard.confirmedMatch.one": "{count} bestätigter Treffer",
  "dashboard.confirmedMatch.other": "{count} bestätigte Treffer",
  "dashboard.fromCache": "⚡ aus dem Cache",
  "dashboard.freshlyFiltered": "✨ frisch gefiltert",
  "dashboard.pipelineLog": "· {total} abgerufen → {after} nach deinem Gemini-Filter",
  "dashboard.rebuild": "↺ Cache neu aufbauen",
  "dashboard.empty.noMatches":
    "Keine Jobs passen zu deinen Filtereinstellungen. Erweitere deinen Gemini-Prompt oder aktiviere mehr Pipelines.",
  "dashboard.empty.noPipelineJobs":
    "Keine Jobs in dieser Pipeline. Wechsle zu „Alle“ oder aktiviere diese Pipeline in den Einstellungen.",
  "dashboard.locationReview.collapsed": "▸ Standort muss geprüft werden ({count})",
  "dashboard.locationReview.expanded": "▾ Standort muss geprüft werden ({count})",
  "dashboard.locationReview.description":
    "Diese Jobs haben deine Rollenkriterien bestanden, aber die Quelle hat kein zulässiges Land bestätigt. Sie zählen nicht zu deinen Treffern oder zum Ranking.",
  "dashboard.loading.rebuildingTitle": "Dein Gemini-Filter läuft…",
  "dashboard.loading.title": "Dein Job-Feed wird geladen…",
  "dashboard.loading.rebuildingDetail":
    "Der erste Ladevorgang nach einem Cron-Lauf dauert 10–15 Sekunden. Danach geht es sofort.",
  "dashboard.loading.detail": "Gecachte Ergebnisse werden geprüft…",
  "dashboard.error.retry": "Erneut versuchen",
  "dashboard.filterAria": "Jobs nach Pipeline filtern",
  "dashboard.tab.all": "Alle ({count})",
  "dashboard.tab.regional": "🏠 Regional",
  "dashboard.tab.worldwide": "🌐 Weltweit",
  "dashboard.tab.elsewhere": "🌐 Andernorts",
  "dashboard.tab.local": "🌍 Lokal",
};
