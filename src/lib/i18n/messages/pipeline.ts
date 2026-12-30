export const pipelineEn = {
  "pipeline.loading": "Loading pipeline data...",
  "pipeline.empty.title": "No pipeline data yet",
  "pipeline.empty.description": "Open your dashboard to trigger a cache build",
  "pipeline.title": "Pipeline View",
  "pipeline.lastBuilt": "Last built: {date}",
  "pipeline.stage.fetched.label": "Fetched",
  "pipeline.stage.fetched.filter":
    "Raw jobs from your enabled source pipelines before profile filtering",
  "pipeline.stage.dateFilter.label": "Date filter",
  "pipeline.stage.dateFilter.filter": "Removed jobs older than your configured age limit",
  "pipeline.stage.workplace.label": "Workplace",
  "pipeline.stage.workplace.filter":
    "Removed because the stated on-site, hybrid, or remote arrangement does not match your settings. Unknown arrangements stay visible for review.",
  "pipeline.stage.jobType.label": "Job type",
  "pipeline.stage.jobType.filter":
    "Removed because the stated full-time, part-time, Werkstudent, contract, or other job type does not match your settings. Missing types stay visible for review.",
  "pipeline.stage.sourceCountry.label": "Source country",
  "pipeline.stage.sourceCountry.filter":
    "Removed because the employer's source country is on your exclusion list. This is the employer's country, not the job location; sources without a known country stay visible for review.",
  "pipeline.stage.location.label": "Location",
  "pipeline.stage.location.filter":
    "Removed because the stated country or city does not match your profile. Unknown locations stay visible for review.",
  "pipeline.stage.skills.label": "Skills & criteria",
  "pipeline.stage.skills.filter":
    "Removed by the exact skills, required and excluded keywords, seniority, and global-mode checks.",
  "pipeline.stage.gemini.label": "Your Gemini filter",
  "pipeline.stage.gemini.filter": "Jobs passing your personal AI filter prompt",
  "pipeline.stage.scoring.label": "Scoring",
  "pipeline.stage.scoring.filter": "Final matches after scoring (jobs scoring 0 are dropped)",
  "pipeline.stage.percentOfTotal": "{percent}% of total",
  "pipeline.filteredHeading": "What was filtered at each stage",
  "pipeline.removedNone": "none removed",
  "pipeline.removedCount": "−{count} removed",
  "pipeline.footnote":
    "Unknown workplace arrangement, employment type, or location is retained for review rather than counted as a hard mismatch. Hover any circle for a description, then adjust the setting named by the stage if you want to widen your feed.",
};

export const pipelineDe: Record<keyof typeof pipelineEn, string> = {
  "pipeline.loading": "Pipeline-Daten werden geladen...",
  "pipeline.empty.title": "Noch keine Pipeline-Daten",
  "pipeline.empty.description": "Öffne dein Dashboard, um einen Cache-Aufbau auszulösen",
  "pipeline.title": "Pipeline-Ansicht",
  "pipeline.lastBuilt": "Zuletzt erstellt: {date}",
  "pipeline.stage.fetched.label": "Abgerufen",
  "pipeline.stage.fetched.filter":
    "Roh-Jobs aus deinen aktivierten Quell-Pipelines vor der Profilfilterung",
  "pipeline.stage.dateFilter.label": "Datumsfilter",
  "pipeline.stage.dateFilter.filter":
    "Entfernt Jobs, die älter als deine konfigurierte Altersgrenze sind",
  "pipeline.stage.workplace.label": "Arbeitsmodell",
  "pipeline.stage.workplace.filter":
    "Entfernt, weil das angegebene Vor-Ort-, Hybrid- oder Remote-Modell nicht zu deinen Einstellungen passt. Unbekannte Modelle bleiben zur Prüfung sichtbar.",
  "pipeline.stage.jobType.label": "Jobtyp",
  "pipeline.stage.jobType.filter":
    "Entfernt, weil der angegebene Jobtyp (Vollzeit, Teilzeit, Werkstudent, Vertrag o. Ä.) nicht zu deinen Einstellungen passt. Fehlende Angaben bleiben zur Prüfung sichtbar.",
  "pipeline.stage.sourceCountry.label": "Quellland",
  "pipeline.stage.sourceCountry.filter":
    "Entfernt, weil das Quellland des Arbeitgebers auf deiner Ausschlussliste steht. Gemeint ist das Land des Arbeitgebers, nicht der Jobstandort; Quellen ohne bekanntes Land bleiben zur Prüfung sichtbar.",
  "pipeline.stage.location.label": "Standort",
  "pipeline.stage.location.filter":
    "Entfernt, weil das angegebene Land oder die Stadt nicht zu deinem Profil passt. Unbekannte Standorte bleiben zur Prüfung sichtbar.",
  "pipeline.stage.skills.label": "Fähigkeiten & Kriterien",
  "pipeline.stage.skills.filter":
    "Entfernt durch die exakten Skills, Pflicht- und Ausschluss-Keywords, Seniorität und Prüfungen im Global-Modus.",
  "pipeline.stage.gemini.label": "Dein Gemini-Filter",
  "pipeline.stage.gemini.filter": "Jobs, die deinen persönlichen KI-Filter-Prompt bestehen",
  "pipeline.stage.scoring.label": "Scoring",
  "pipeline.stage.scoring.filter": "Finale Treffer nach dem Scoring (Jobs mit 0 Punkten entfallen)",
  "pipeline.stage.percentOfTotal": "{percent} % der Gesamtzahl",
  "pipeline.filteredHeading": "Was in jeder Stufe gefiltert wurde",
  "pipeline.removedNone": "keine entfernt",
  "pipeline.removedCount": "−{count} entfernt",
  "pipeline.footnote":
    "Unbekanntes Arbeitsmodell, unbekannte Beschäftigungsart oder unbekannter Standort bleiben zur Prüfung erhalten und werden nicht als harter Ausschluss gezählt. Fahre über einen Kreis für eine Beschreibung und passe dann die genannte Einstellung an, um deinen Feed zu erweitern.",
};
