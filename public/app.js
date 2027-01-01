const introOverlay = document.getElementById("intro-overlay");
const introSkipBtn = document.getElementById("intro-skip-btn");
const pageBgImg = document.getElementById("page-bg-img");
const form = document.getElementById("train-form");
const queryInput = document.getElementById("train-query");
const suggestionsList = document.getElementById("search-suggestions");
const searchButton = document.getElementById("search-btn");
const statusBox = document.getElementById("status-box");
const statusTextEl = document.getElementById("status-text");
const errorBox = document.getElementById("error-box");

const searchResultsSection = document.getElementById("search-results-section");
const searchResultsTitle = document.getElementById("search-results-title");
const searchResultsList = document.getElementById("search-results-list");
const resultSection = document.getElementById("result-section");

const trainNumberBadge = document.getElementById("train-number-badge");
const trainInferredTypeBadge = document.getElementById("train-inferred-type-badge");
const trainTypeBadge = document.getElementById("train-type-badge");
const trainNameEl = document.getElementById("train-name");
const routeSummaryEl = document.getElementById("train-route-summary");
const runDaysEl = document.getElementById("run-days");
const trainClassesEl = document.getElementById("train-classes");
const metaInfoEl = document.getElementById("meta-info");
const stopsCountEl = document.getElementById("stops-count");
const stopsListEl = document.getElementById("stops-list");

const coachPositionBtn = document.getElementById("coach-position-btn");
const coachSection = document.getElementById("coach-section");
const coachCloseBtn = document.getElementById("coach-close-btn");
const coachReversalSummary = document.getElementById("coach-reversal-summary");
const coachStationSelect = document.getElementById("coach-station-select");
const coachStationList = document.getElementById("coach-station-list");
const coachStatusEl = document.getElementById("coach-status");
const coachStatusTextEl = document.getElementById("coach-status-text");
const coachErrorEl = document.getElementById("coach-error");
const coachLegendEl = document.getElementById("coach-legend");
const coachResultEl = document.getElementById("coach-result");
const coachFooterMetaEl = document.getElementById("coach-footer-meta");
const coachLastUpdatedEl = document.getElementById("coach-last-updated");

const popularTrainsList = document.getElementById("popular-trains-list");
const recentSearchesBox = document.getElementById("recent-searches-box");
const recentSearchesList = document.getElementById("recent-searches-list");
const clearRecentBtn = document.getElementById("clear-recent-btn");
const chipButtons = document.querySelectorAll(".type-chip");

const INTRO_STORAGE_KEY = "trainjankari_intro_seen";
const INTRO_DURATION_MS = 2700;
const RECENT_STORAGE_KEY = "trainjankari_recent_searches";
const LAST_RESULT_STORAGE_KEY = "trainjankari_last_result";
const MAX_RECENT_ITEMS = 6;
const SEARCH_DEBOUNCE_MS = 550;

const POPULAR_TRAINS = [
  { number: "22436", name: "Varanasi - New Delhi Vande Bharat Express", type: "Vande Bharat" },
  { number: "12951", name: "Mumbai Central - New Delhi Tejas Rajdhani", type: "Rajdhani" },
  { number: "12002", name: "New Delhi - Rani Kamalapati Shatabdi Express", type: "Shatabdi" },
  { number: "12301", name: "Howrah - New Delhi Rajdhani Express", type: "Rajdhani" },
  { number: "12259", name: "Sealdah - Bikaner Duronto Express", type: "Duronto" },
  { number: "12909", name: "Bandra - Hazrat Nizamuddin Garib Rath", type: "Garib Rath" },
  { number: "12919", name: "Malwa SF Express", type: "Superfast Express" },
  { number: "22119", name: "Mumbai CSMT - Madgaon Tejas Express", type: "Tejas" },
];

const clientSearchCache = new Map();
const clientTrainCoachesCache = new Map();
const clientStationCoachesCache = new Map();
let currentTrainState = null;
let currentTrainCoachesData = null;
let selectedCoachStationCode = "";
let debounceTimer = null;
let activeSuggestController = null;
let introTimer = null;

function finishIntro() {
  clearTimeout(introTimer);
  try {
    window.sessionStorage.setItem(INTRO_STORAGE_KEY, "1");
  } catch {
    // Ignore storage errors
  }
  if (!introOverlay || !document.documentElement.classList.contains("intro-active")) {
    return;
  }
  introOverlay.classList.add("intro-leaving");
  setTimeout(() => {
    document.documentElement.classList.remove("intro-active");
    introOverlay.classList.remove("intro-leaving");
  }, 450);
}

function initIntro() {
  if (!introOverlay || !document.documentElement.classList.contains("intro-active")) {
    return;
  }
  introOverlay.setAttribute("aria-hidden", "false");
  introTimer = setTimeout(finishIntro, INTRO_DURATION_MS);
  if (introSkipBtn) {
    introSkipBtn.addEventListener("click", finishIntro);
  }
}

if (pageBgImg) {
  pageBgImg.addEventListener("error", () => {
    pageBgImg.style.display = "none";
  });
}

function setLoading(isLoading, customMessage) {
  searchButton.disabled = isLoading;
  searchButton.textContent = isLoading ? "Khoj rahe hain..." : "Jankari Dekhein";
  if (isLoading) {
    statusTextEl.textContent = customMessage || "RailRadar se train ki jankari laayi ja rahi hai...";
    statusBox.classList.remove("hidden");
  } else {
    statusBox.classList.add("hidden");
    statusTextEl.textContent = "";
  }
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.remove("hidden");
}

function clearMessages() {
  errorBox.classList.add("hidden");
  errorBox.textContent = "";
}

function createTextEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

function inferTrainTypeFromName(name, apiType) {
  if (!name) return null;
  const lower = name.toLowerCase();
  const rules = [
    ["vande bharat", "Vande Bharat"],
    ["jan shatabdi", "Jan Shatabdi"],
    ["janshatabdi", "Jan Shatabdi"],
    ["shatabdi", "Shatabdi"],
    ["rajdhani", "Rajdhani"],
    ["duronto", "Duronto"],
    ["garib rath", "Garib Rath"],
    ["garibrath", "Garib Rath"],
    ["tejas", "Tejas"],
    ["humsafar", "Humsafar"],
    ["sampark kranti", "Sampark Kranti"],
    ["mail", "Mail"],
    ["superfast", "Superfast Express"],
    [" sf ", "Superfast Express"],
  ];

  for (const [needle, label] of rules) {
    if (lower.includes(needle)) {
      if (apiType && apiType.toLowerCase() === label.toLowerCase()) {
        return null;
      }
      return label;
    }
  }
  return null;
}

function formatStationLabel(stationObj, fallbackStop) {
  if (stationObj?.name && stationObj?.code) {
    return `${stationObj.name} (${stationObj.code})`;
  }
  if (fallbackStop?.stationName && fallbackStop?.stationCode) {
    return `${fallbackStop.stationName} (${fallbackStop.stationCode})`;
  }
  return stationObj?.name || stationObj?.code || fallbackStop?.stationName || fallbackStop?.stationCode || null;
}

function renderRunDays(runDays) {
  runDaysEl.replaceChildren();
  if (!Array.isArray(runDays) || runDays.length === 0) {
    runDaysEl.classList.add("hidden");
    return;
  }

  for (const day of runDays) {
    runDaysEl.appendChild(createTextEl("span", "day-pill", String(day)));
  }
  runDaysEl.classList.remove("hidden");
}

function renderClasses(classes) {
  trainClassesEl.replaceChildren();
  if (!Array.isArray(classes) || classes.length === 0) {
    trainClassesEl.classList.add("hidden");
    return;
  }

  trainClassesEl.appendChild(createTextEl("span", "meta-info", "Classes:"));
  for (const cls of classes) {
    trainClassesEl.appendChild(createTextEl("span", "class-pill", String(cls)));
  }
  trainClassesEl.classList.remove("hidden");
}

function renderStopCard(stop, index, total) {
  const li = document.createElement("li");
  li.className = "stop-card";
  if (index === 0) li.classList.add("is-start");
  if (index === total - 1 && total > 1) li.classList.add("is-end");

  const titleRow = document.createElement("div");
  titleRow.className = "stop-title-row";

  const stationTitle = stop.stationName || stop.stationCode || `Station ${index + 1}`;
  titleRow.appendChild(createTextEl("span", "stop-station-name", stationTitle));

  const titleBadges = document.createElement("div");
  titleBadges.className = "stop-title-badges";
  if (index === 0) {
    titleBadges.appendChild(createTextEl("span", "stop-endpoint-badge stop-endpoint-start", "Start"));
  } else if (index === total - 1 && total > 1) {
    titleBadges.appendChild(createTextEl("span", "stop-endpoint-badge stop-endpoint-end", "End"));
  }
  if (stop.stationCode) {
    titleBadges.appendChild(createTextEl("span", "stop-station-code", stop.stationCode));
  }
  titleRow.appendChild(titleBadges);
  li.appendChild(titleRow);

  const timesGrid = document.createElement("div");
  timesGrid.className = "stop-times-grid";

  const arrivalBox = document.createElement("div");
  arrivalBox.appendChild(createTextEl("span", "time-label", "Arrival (Aana)"));
  arrivalBox.appendChild(createTextEl("span", "time-value", stop.arrival || "—"));

  const departureBox = document.createElement("div");
  departureBox.appendChild(createTextEl("span", "time-label", "Departure (Jaana)"));
  departureBox.appendChild(createTextEl("span", "time-value", stop.departure || "—"));

  timesGrid.appendChild(arrivalBox);
  timesGrid.appendChild(departureBox);
  li.appendChild(timesGrid);

  const metaRow = document.createElement("div");
  metaRow.className = "stop-meta-row";

  if (stop.day !== null && stop.day !== undefined) {
    metaRow.appendChild(createTextEl("span", "stop-chip", `Day ${stop.day}`));
  }
  if (stop.distanceKm !== null && stop.distanceKm !== undefined) {
    metaRow.appendChild(createTextEl("span", "stop-chip", `${stop.distanceKm} km`));
  }
  if (stop.platform) {
    metaRow.appendChild(createTextEl("span", "stop-chip", `Platform ${stop.platform}`));
  }
  if (stop.haltMinutes !== null && stop.haltMinutes !== undefined) {
    metaRow.appendChild(createTextEl("span", "stop-chip stop-halt-chip", `Halt ${stop.haltMinutes} min`));
  }

  if (metaRow.childNodes.length > 0) {
    li.appendChild(metaRow);
  }

  if (stop.isReversal) {
    li.classList.add("is-reversal-stop");
    const revRow = document.createElement("div");
    revRow.className = "stop-reversal-row";
    revRow.appendChild(createTextEl("span", "reversal-badge", "⚠ Yahan engine ki disha badlegi"));
    li.appendChild(revRow);
  }

  return li;
}

function readRecentSearches() {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(train, routeText) {
  if (!train?.number) return;
  try {
    const existing = readRecentSearches().filter((item) => item?.number !== train.number);
    const next = [
      {
        number: String(train.number),
        name: train.name || "",
        route: routeText || "",
      },
      ...existing,
    ].slice(0, MAX_RECENT_ITEMS);
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
    renderRecentSearches();
  } catch {
    // Ignore storage quota or private mode errors
  }
}

function saveLastResult(payload, cacheStatus) {
  try {
    window.localStorage.setItem(
      LAST_RESULT_STORAGE_KEY,
      JSON.stringify({ payload, cacheStatus, savedAt: Date.now() })
    );
  } catch {
    // Ignore storage errors
  }
}

function renderRecentSearches() {
  const items = readRecentSearches();
  recentSearchesList.replaceChildren();
  if (items.length === 0) {
    recentSearchesBox.classList.add("hidden");
    return;
  }

  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "recent-chip";
    btn.textContent = item.name ? `${item.number} • ${item.name}` : item.number;
    btn.addEventListener("click", () => {
      queryInput.value = item.number;
      hideSuggestions();
      fetchTrainDetails(item.number);
    });
    recentSearchesList.appendChild(btn);
  }
  recentSearchesBox.classList.remove("hidden");
}

function renderPopularTrains() {
  popularTrainsList.replaceChildren();
  for (const item of POPULAR_TRAINS) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "popular-card";

    const topMeta = document.createElement("div");
    topMeta.className = "card-top-meta";
    topMeta.appendChild(createTextEl("span", "train-badge", item.number));
    topMeta.appendChild(createTextEl("span", "saffron-badge", item.type));

    card.appendChild(topMeta);
    card.appendChild(createTextEl("span", "card-title", item.name));
    card.addEventListener("click", () => {
      queryInput.value = item.number;
      hideSuggestions();
      fetchTrainDetails(item.number);
      resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    popularTrainsList.appendChild(card);
  }
}

function replayFade(el) {
  el.classList.remove("fade-in-up");
  void el.offsetWidth;
  el.classList.add("fade-in-up");
}

function renderTrainResult(data, cacheStatus, persist = true) {
  const { train, stops } = data;
  currentTrainState = { train, stops };
  currentTrainCoachesData = null;
  selectedCoachStationCode = "";
  resetCoachPanel();

  trainNumberBadge.textContent = train.number || "—";
  trainNameEl.textContent = train.name || "Train ka naam uplabdh nahi";

  const apiTypeLabel = train.type || train.category || "";
  const inferredType = inferTrainTypeFromName(train.name, apiTypeLabel);

  if (inferredType) {
    trainInferredTypeBadge.textContent = inferredType;
    trainInferredTypeBadge.classList.remove("hidden");
  } else {
    trainInferredTypeBadge.classList.add("hidden");
  }

  if (apiTypeLabel) {
    trainTypeBadge.textContent = apiTypeLabel;
    trainTypeBadge.classList.remove("hidden");
  } else {
    trainTypeBadge.classList.add("hidden");
  }

  const firstStop = stops[0] || null;
  const lastStop = stops.length > 0 ? stops[stops.length - 1] : null;
  const startLabel = formatStationLabel(train.source, firstStop);
  const endLabel = formatStationLabel(train.destination, lastStop);
  const routeText = startLabel && endLabel ? `${startLabel}  →  ${endLabel}` : "";

  if (routeText) {
    routeSummaryEl.textContent = routeText;
    routeSummaryEl.classList.remove("hidden");
  } else {
    routeSummaryEl.classList.add("hidden");
  }

  renderRunDays(train.runDays);
  renderClasses(train.classes);

  const cacheText = cacheStatus === "HIT" ? "Cached data (fast load)" : "Live RailRadar response";
  metaInfoEl.textContent = `Source: RailRadar API • ${cacheText}`;

  stopsCountEl.textContent = `${stops.length} stations`;
  stopsListEl.replaceChildren();

  for (let i = 0; i < stops.length; i += 1) {
    stopsListEl.appendChild(renderStopCard(stops[i], i, stops.length));
  }

  searchResultsSection.classList.add("hidden");
  resultSection.classList.remove("hidden");
  replayFade(resultSection);

  if (persist) {
    saveRecentSearch(train, routeText);
    saveLastResult(data, cacheStatus);
  }
}

function setCoachLoading(isLoading, text) {
  if (isLoading) {
    coachStatusTextEl.textContent = text || "Coach position laayi ja rahi hai...";
    coachStatusEl.classList.remove("hidden");
  } else {
    coachStatusEl.classList.add("hidden");
    coachStatusTextEl.textContent = "";
  }
}

function showCoachError(message) {
  coachErrorEl.textContent = message;
  coachErrorEl.classList.remove("hidden");
  coachResultEl.classList.add("hidden");
  coachLegendEl.classList.add("hidden");
  coachFooterMetaEl.classList.add("hidden");
}

function resetCoachPanel() {
  coachSection.classList.add("hidden");
  coachErrorEl.classList.add("hidden");
  coachErrorEl.textContent = "";
  coachStatusEl.classList.add("hidden");
  coachResultEl.classList.add("hidden");
  coachResultEl.replaceChildren();
  coachLegendEl.classList.add("hidden");
  coachFooterMetaEl.classList.add("hidden");
  coachStationSelect.replaceChildren();
  coachStationList.replaceChildren();
  coachReversalSummary.classList.add("hidden");
}

function getCoachStyleInfo(coach) {
  const cat = (coach?.category || "").toLowerCase();
  const cls = (coach?.classType || "").toUpperCase();
  const code = (coach?.code || "").toUpperCase();

  if (cat === "loco" || cls === "LOCO" || code === "ENG") {
    return { cssClass: "coach-loco", label: "Engine" };
  }
  if (cat === "pc" || cls === "PC" || code === "PC") {
    return { cssClass: "coach-pc", label: "Pantry" };
  }
  if (cat === "gen" || cls === "GEN" || cls === "UR" || cls === "GS" || cls === "2S" || code.startsWith("GEN")) {
    return { cssClass: "coach-gen", label: "General" };
  }
  if (cat === "sl" || cls === "SL") {
    return { cssClass: "coach-sl", label: "Sleeper" };
  }
  if (["1a", "2a", "3a", "3e", "cc", "ec", "fc"].includes(cat) || ["1A", "2A", "3A", "3E", "CC", "EC", "FC"].includes(cls)) {
    return { cssClass: "coach-ac", label: `AC ${cls || cat.toUpperCase()}`.trim() };
  }
  if (cat === "slrd" || cls === "EOG" || cls === "SLRD" || code === "LPR" || code === "SLRD") {
    return { cssClass: "coach-guard", label: "Power/Guard" };
  }
  return { cssClass: "coach-guard", label: cls || "Coach" };
}

function findEngineSideCoach(coaches) {
  if (!Array.isArray(coaches) || coaches.length === 0) return null;
  for (const c of coaches) {
    const info = getCoachStyleInfo(c);
    if (info.cssClass !== "coach-loco" && info.cssClass !== "coach-guard") {
      return c.code;
    }
  }
  return coaches[1]?.code || coaches[0]?.code || null;
}

function buildCoachStrip(coaches) {
  const strip = document.createElement("div");
  strip.className = "coach-strip";

  for (let i = 0; i < coaches.length; i += 1) {
    const c = coaches[i];
    const info = getCoachStyleInfo(c);
    const box = document.createElement("div");
    box.className = `coach-box ${info.cssClass}`;
    box.title = c.className ? `${c.code} — ${c.className}` : (c.code || info.label);

    box.appendChild(createTextEl("span", "coach-box-code", c.code || "—"));
    box.appendChild(createTextEl("span", "coach-box-label", info.label));
    box.appendChild(createTextEl("span", "coach-box-pos", `#${c.position ?? i + 1}`));

    const wheels = document.createElement("div");
    wheels.className = "coach-wheels";
    wheels.setAttribute("aria-hidden", "true");
    wheels.appendChild(createTextEl("span", "coach-wheel", ""));
    wheels.appendChild(createTextEl("span", "coach-wheel", ""));
    box.appendChild(wheels);

    strip.appendChild(box);
  }
  return strip;
}

function formatUpdatedTime(isoString) {
  if (!isoString) return "";
  try {
    return new Date(isoString).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return isoString;
  }
}

function renderCoachStationOptions(stops, train) {
  coachStationSelect.replaceChildren();
  coachStationList.replaceChildren();

  const revSet = new Set(Array.isArray(train?.reversalStations) ? train.reversalStations : []);
  const reversalStops = stops.filter((s) => s.isReversal || revSet.has(s.stationCode));
  if (reversalStops.length > 0) {
    const names = reversalStops.map((s) => s.stationCode).filter(Boolean).join(", ");
    coachReversalSummary.textContent = `⚠ Reversal: ${names}`;
    coachReversalSummary.classList.remove("hidden");
  } else {
    coachReversalSummary.classList.add("hidden");
  }

  const validStops = stops.filter((s) => s.stationCode);
  for (const stop of validStops) {
    const isRev = Boolean(stop.isReversal || revSet.has(stop.stationCode));
    const baseLabel = stop.stationName ? `${stop.stationName} (${stop.stationCode})` : stop.stationCode;

    const opt = document.createElement("option");
    opt.value = stop.stationCode;
    opt.textContent = isRev ? `${baseLabel} — ⚠ Yahan engine ki disha badlegi` : baseLabel;
    coachStationSelect.appendChild(opt);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "coach-station-btn";
    btn.dataset.station = stop.stationCode;
    if (isRev) btn.classList.add("is-reversal");
    if (stop.stationCode === selectedCoachStationCode) {
      btn.classList.add("is-active");
      btn.setAttribute("aria-selected", "true");
    }

    btn.appendChild(createTextEl("span", "coach-station-name", baseLabel));

    const metaWrap = document.createElement("span");
    metaWrap.className = "coach-station-meta";
    const timeText = stop.arrival && stop.departure
      ? `${stop.arrival} / ${stop.departure}`
      : (stop.departure || stop.arrival || "");
    if (timeText) {
      metaWrap.appendChild(createTextEl("span", "", timeText));
    }
    if (isRev) {
      metaWrap.appendChild(createTextEl("span", "reversal-badge", "⚠ Yahan engine ki disha badlegi"));
    }
    btn.appendChild(metaWrap);

    btn.addEventListener("click", () => {
      selectBoardingStation(stop.stationCode);
    });

    coachStationList.appendChild(btn);
  }
}

function highlightActiveStationButton(stationCode) {
  coachStationSelect.value = stationCode;
  for (const btn of coachStationList.querySelectorAll(".coach-station-btn")) {
    const isMatch = btn.dataset.station === stationCode;
    btn.classList.toggle("is-active", isMatch);
    btn.setAttribute("aria-selected", isMatch ? "true" : "false");
  }
}

function renderCoachBlocks(stationData, stopMeta, trainCoachesData) {
  coachErrorEl.classList.add("hidden");
  coachResultEl.replaceChildren();

  const stationCode = stationData?.station?.code || stopMeta?.stationCode || "";
  const stationName = stationData?.station?.name || stopMeta?.stationName || stationCode;
  const platform = stationData?.station?.platform || stopMeta?.platform || null;
  const isReversal = Boolean(stationData?.reversal || stopMeta?.isReversal);
  const outgoingCoaches = Array.isArray(stationData?.rake) ? stationData.rake : [];

  if (outgoingCoaches.length === 0) {
    showCoachError("Coach position available nahi hai");
    return;
  }

  const legs = Array.isArray(trainCoachesData?.legs) ? trainCoachesData.legs : [];
  const arrivalLeg = legs.find((l) => l.toStation === stationCode && Array.isArray(l.coaches) && l.coaches.length > 0);
  const departureLeg = legs.find((l) => l.fromStation === stationCode && Array.isArray(l.coaches) && l.coaches.length > 0);

  if (isReversal) {
    if (arrivalLeg) {
      const arrivalBlock = document.createElement("div");
      arrivalBlock.className = "coach-block";

      const hdr = document.createElement("div");
      hdr.className = "coach-block-header";
      hdr.appendChild(
        createTextEl("h4", "coach-block-title", `${stationName} (${stationCode}) par aane ke samay`)
      );
      if (platform) {
        hdr.appendChild(createTextEl("span", "type-badge", `Platform ${platform}`));
      }
      arrivalBlock.appendChild(hdr);

      const arrSide = findEngineSideCoach(arrivalLeg.coaches);
      const arrExplain = arrSide
        ? `Aane wali disha (${arrivalLeg.fromStation} se ${stationCode}): Engine ${arrSide} coach ki taraf aage laga hota hai.`
        : `Aane wali disha (${arrivalLeg.fromStation} se ${stationCode}): Engine aage (position #1) par hai.`;
      arrivalBlock.appendChild(createTextEl("p", "coach-block-explain", arrExplain));
      arrivalBlock.appendChild(buildCoachStrip(arrivalLeg.coaches));
      coachResultEl.appendChild(arrivalBlock);
    }

    const depBlock = document.createElement("div");
    depBlock.className = "coach-block is-reversal-block";

    const depHdr = document.createElement("div");
    depHdr.className = "coach-block-header";
    depHdr.appendChild(
      createTextEl("h4", "coach-block-title", `${stationName} (${stationCode}) se jaane ke samay`)
    );
    depHdr.appendChild(createTextEl("span", "reversal-badge", "⚠ Yahan engine ki disha badlegi"));
    depBlock.appendChild(depHdr);

    const depSide = findEngineSideCoach(outgoingCoaches);
    const nextDest = departureLeg?.toStation ? ` (${stationCode} se ${departureLeg.toStation})` : "";
    const depExplain = depSide
      ? `Yahan engine doosri taraf lagta hai${nextDest}: ab Engine ${depSide} coach ki taraf aage lagega aur aage ke stations par yahi badla hua order chalega.`
      : `Yahan engine doosri taraf lagta hai${nextDest}: aage ke stations par yahi badla hua coach order chalega.`;
    depBlock.appendChild(createTextEl("p", "coach-block-explain", depExplain));
    depBlock.appendChild(buildCoachStrip(outgoingCoaches));
    coachResultEl.appendChild(depBlock);
  } else {
    const block = document.createElement("div");
    block.className = "coach-block";

    const hdr = document.createElement("div");
    hdr.className = "coach-block-header";
    hdr.appendChild(
      createTextEl("h4", "coach-block-title", `${stationName} (${stationCode}) — Boarding Coach Order`)
    );
    if (platform) {
      hdr.appendChild(createTextEl("span", "type-badge", `Platform ${platform}`));
    }
    block.appendChild(hdr);

    const sideCoach = findEngineSideCoach(outgoingCoaches);
    const isAfterReversal = (stopMeta?.legIndex ?? 0) > 0;
    const revNote = isAfterReversal ? " (Reversal ke baad badla hua coach order)" : "";
    const explain = sideCoach
      ? `Engine aage (position #1) par hai aur ${sideCoach} coach sabse pehle engine ke paas hai${revNote}.`
      : `Engine se aakhri dabbe tak coach order${revNote}:`;

    if (isAfterReversal) {
      const badgeWrap = document.createElement("div");
      badgeWrap.style.marginBottom = "8px";
      badgeWrap.appendChild(createTextEl("span", "saffron-badge", "Engine disha badal chuki hai (Reversal ke baad)"));
      block.appendChild(badgeWrap);
    }

    block.appendChild(createTextEl("p", "coach-block-explain", explain));
    block.appendChild(buildCoachStrip(outgoingCoaches));
    coachResultEl.appendChild(block);
  }

  coachLegendEl.classList.remove("hidden");
  coachResultEl.classList.remove("hidden");
  coachLastUpdatedEl.textContent = `Last updated: ${formatUpdatedTime(stationData?.fetchedAt || trainCoachesData?.fetchedAt)}`;
  coachFooterMetaEl.classList.remove("hidden");
}

async function fetchTrainCoachesOverview(trainNumber) {
  if (clientTrainCoachesCache.has(trainNumber)) {
    return clientTrainCoachesCache.get(trainNumber);
  }
  const response = await fetch(`/api/coaches?number=${encodeURIComponent(trainNumber)}`, {
    headers: { Accept: "application/json" },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || "Coach position available nahi hai");
  }
  clientTrainCoachesCache.set(trainNumber, payload);
  return payload;
}

async function fetchStationCoachData(trainNumber, stationCode) {
  const key = `${trainNumber}|${stationCode}`;
  if (clientStationCoachesCache.has(key)) {
    return clientStationCoachesCache.get(key);
  }
  const response = await fetch(
    `/api/coaches?number=${encodeURIComponent(trainNumber)}&station=${encodeURIComponent(stationCode)}`,
    { headers: { Accept: "application/json" } }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || "Coach position available nahi hai");
  }
  clientStationCoachesCache.set(key, payload);
  return payload;
}

async function selectBoardingStation(stationCode) {
  if (!currentTrainState?.train?.number || !stationCode) return;
  selectedCoachStationCode = stationCode;
  highlightActiveStationButton(stationCode);

  const trainNumber = currentTrainState.train.number;
  const stopMeta = currentTrainState.stops.find((s) => s.stationCode === stationCode) || null;

  coachErrorEl.classList.add("hidden");
  setCoachLoading(true, `${stationCode} station ke liye coach position laayi ja rahi hai...`);
  try {
    const stationData = await fetchStationCoachData(trainNumber, stationCode);
    renderCoachBlocks(stationData, stopMeta, currentTrainCoachesData);
  } catch (err) {
    showCoachError(err?.message || "Coach position available nahi hai");
  } finally {
    setCoachLoading(false);
  }
}

function buildStationDataFromTrainCoaches(trainCoaches, stopMeta) {
  if (!trainCoaches || !stopMeta?.stationCode) return null;
  const code = stopMeta.stationCode;
  const sv = trainCoaches.stationVariations?.[code];
  if (sv?.reversal || stopMeta.isReversal) return null;
  const legIdx = stopMeta.legIndex ?? 0;
  const matchingLeg = (trainCoaches.legs || []).find((l) => l.legIndex === legIdx) || trainCoaches.legs?.[0];
  const coaches = Array.isArray(matchingLeg?.coaches) && matchingLeg.coaches.length > 0
    ? matchingLeg.coaches
    : trainCoaches.rake;
  if (!Array.isArray(coaches) || coaches.length === 0) return null;
  return {
    ok: true,
    mode: "station",
    station: {
      code,
      name: sv?.stationName || stopMeta.stationName || code,
      platform: sv?.platform || stopMeta.platform || null,
    },
    reversal: false,
    rake: coaches,
    fetchedAt: trainCoaches.fetchedAt,
  };
}

async function openCoachPositionPanel() {
  if (!currentTrainState?.train?.number) return;
  const { train, stops } = currentTrainState;
  const validStops = stops.filter((s) => s.stationCode);

  if (validStops.length === 0) {
    coachSection.classList.remove("hidden");
    showCoachError("Coach position available nahi hai");
    return;
  }

  selectedCoachStationCode = selectedCoachStationCode || validStops[0].stationCode;
  renderCoachStationOptions(validStops, train);
  highlightActiveStationButton(selectedCoachStationCode);
  coachSection.classList.remove("hidden");
  replayFade(coachSection);
  coachSection.scrollIntoView({ behavior: "smooth", block: "start" });

  coachErrorEl.classList.add("hidden");
  setCoachLoading(true, "RailRadar se coach position aur reversal jankari laayi ja rahi hai...");
  try {
    currentTrainCoachesData = await fetchTrainCoachesOverview(train.number);
    const stopMeta = validStops.find((s) => s.stationCode === selectedCoachStationCode) || null;
    const preloadedStation = buildStationDataFromTrainCoaches(currentTrainCoachesData, stopMeta);
    const stationData = preloadedStation || await fetchStationCoachData(train.number, selectedCoachStationCode);
    renderCoachBlocks(stationData, stopMeta, currentTrainCoachesData);
  } catch (err) {
    showCoachError(err?.message || "Coach position available nahi hai");
  } finally {
    setCoachLoading(false);
  }
}

function hideSuggestions() {
  suggestionsList.classList.add("hidden");
  suggestionsList.replaceChildren();
  queryInput.setAttribute("aria-expanded", "false");
}

function renderSuggestions(results) {
  suggestionsList.replaceChildren();
  if (!Array.isArray(results) || results.length === 0) {
    hideSuggestions();
    return;
  }

  for (const item of results.slice(0, 8)) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "suggestion-item";
    btn.setAttribute("role", "option");

    const mainRow = document.createElement("div");
    mainRow.className = "suggestion-main";
    mainRow.appendChild(createTextEl("span", "suggestion-num", item.number));
    mainRow.appendChild(createTextEl("span", "", item.name));
    btn.appendChild(mainRow);

    if (item.sourceCode && item.destCode) {
      const routeSub = `${item.sourceName || item.sourceCode} (${item.sourceCode}) → ${item.destName || item.destCode} (${item.destCode})`;
      btn.appendChild(createTextEl("span", "suggestion-route", routeSub));
    }

    btn.addEventListener("click", () => {
      queryInput.value = item.number;
      hideSuggestions();
      fetchTrainDetails(item.number);
    });

    li.appendChild(btn);
    suggestionsList.appendChild(li);
  }

  suggestionsList.classList.remove("hidden");
  queryInput.setAttribute("aria-expanded", "true");
}

function renderSearchResultsGrid(query, results) {
  searchResultsList.replaceChildren();
  searchResultsTitle.textContent = `"${query}" ke liye mili trains (${results.length})`;

  for (const item of results) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "search-result-card";

    const topMeta = document.createElement("div");
    topMeta.className = "card-top-meta";
    topMeta.appendChild(createTextEl("span", "train-badge", item.number));

    const inferred = inferTrainTypeFromName(item.name, item.type);
    if (inferred || item.type) {
      topMeta.appendChild(createTextEl("span", "saffron-badge", inferred || item.type));
    }
    card.appendChild(topMeta);
    card.appendChild(createTextEl("span", "card-title", item.name));

    if (item.sourceCode && item.destCode) {
      const sub = `${item.sourceName || item.sourceCode} (${item.sourceCode}) → ${item.destName || item.destCode} (${item.destCode})`;
      card.appendChild(createTextEl("span", "card-sub", sub));
    }

    card.addEventListener("click", () => {
      queryInput.value = item.number;
      fetchTrainDetails(item.number);
      resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    searchResultsList.appendChild(card);
  }

  resultSection.classList.add("hidden");
  searchResultsSection.classList.remove("hidden");
  replayFade(searchResultsSection);
}

async function queryTrainSearch(rawQuery, signal) {
  const key = rawQuery.trim().replace(/\s+/g, " ").toLowerCase();
  if (clientSearchCache.has(key)) {
    return clientSearchCache.get(key);
  }

  const response = await fetch(`/api/search?q=${encodeURIComponent(rawQuery.trim())}`, {
    headers: { Accept: "application/json" },
    signal,
  });
  const payload = await response.json().catch(() => null);

  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || "Train search karne mein samasya aayi.");
  }

  clientSearchCache.set(key, payload.results);
  return payload.results;
}

async function fetchTrainDetails(trainNumber) {
  clearMessages();
  hideSuggestions();

  if (!/^\d{5}$/.test(trainNumber)) {
    showError("Kripya 5 anko (digits) ka sahi train number daalein, jaise 12919.");
    resultSection.classList.add("hidden");
    return;
  }

  const url = new URL(window.location.href);
  url.searchParams.set("train", trainNumber);
  window.history.replaceState({}, "", url);

  setLoading(true, "RailRadar se train ki jankari laayi ja rahi hai...");
  try {
    const response = await fetch(`/api/train?number=${encodeURIComponent(trainNumber)}`, {
      headers: { Accept: "application/json" },
    });

    const cacheStatus = response.headers.get("X-Cache") || "";
    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.ok) {
      showError(payload?.error || "Train ki jankari laane mein samasya aayi.");
      resultSection.classList.add("hidden");
      return;
    }

    renderTrainResult(payload, cacheStatus);
  } catch {
    showError("Network error aaya hai. Apna internet check karke dobara try karein.");
    resultSection.classList.add("hidden");
  } finally {
    setLoading(false);
  }
}

async function searchByName(rawQuery) {
  clearMessages();
  hideSuggestions();

  const cleaned = rawQuery.trim();
  if (cleaned.length < 2) {
    showError("Kam se kam 2 akshar ya 5-digit train number daalein.");
    return;
  }

  setLoading(true, `"${cleaned}" ke liye trains khoji ja rahi hain...`);
  try {
    const results = await queryTrainSearch(cleaned);
    if (results.length === 0) {
      searchResultsSection.classList.add("hidden");
      showError(`"${cleaned}" naam se koi train nahi mili.`);
      return;
    }
    renderSearchResultsGrid(cleaned, results);
    searchResultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    showError(err?.message || "Train khojne mein samasya aayi.");
  } finally {
    setLoading(false);
  }
}

queryInput.addEventListener("input", () => {
  clearTimeout(debounceTimer);
  if (activeSuggestController) {
    activeSuggestController.abort();
    activeSuggestController = null;
  }

  const val = queryInput.value.trim();
  if (val.length < 3) {
    hideSuggestions();
    return;
  }

  // Kam se kam 550 ms ruk kar API call karein taaki 500 req/month quota na ude
  debounceTimer = setTimeout(async () => {
    activeSuggestController = new AbortController();
    try {
      const results = await queryTrainSearch(val, activeSuggestController.signal);
      if (queryInput.value.trim() === val) {
        renderSuggestions(results);
      }
    } catch {
      hideSuggestions();
    }
  }, SEARCH_DEBOUNCE_MS);
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".autocomplete-wrap")) {
    hideSuggestions();
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(debounceTimer);
  const val = queryInput.value.trim();
  if (/^\d{5}$/.test(val)) {
    fetchTrainDetails(val);
  } else {
    searchByName(val);
  }
});

for (const chip of chipButtons) {
  chip.addEventListener("click", () => {
    const query = chip.dataset.query || chip.textContent.trim();
    queryInput.value = query;
    searchByName(query);
  });
}

clearRecentBtn.addEventListener("click", () => {
  try {
    window.localStorage.removeItem(RECENT_STORAGE_KEY);
    window.localStorage.removeItem(LAST_RESULT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  renderRecentSearches();
});

if (coachPositionBtn) {
  coachPositionBtn.addEventListener("click", openCoachPositionPanel);
}

if (coachCloseBtn) {
  coachCloseBtn.addEventListener("click", () => {
    coachSection.classList.add("hidden");
  });
}

if (coachStationSelect) {
  coachStationSelect.addEventListener("change", () => {
    selectBoardingStation(coachStationSelect.value);
  });
}

initIntro();
renderPopularTrains();
renderRecentSearches();

const initialTrain = new URLSearchParams(window.location.search).get("train")?.trim();
if (initialTrain && /^\d{5}$/.test(initialTrain)) {
  queryInput.value = initialTrain;
  fetchTrainDetails(initialTrain);
}
