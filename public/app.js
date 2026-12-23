const pageBgImg = document.getElementById("page-bg-img");
const form = document.getElementById("train-form");
const queryInput = document.getElementById("train-query");
const suggestionsList = document.getElementById("search-suggestions");
const searchButton = document.getElementById("search-btn");
const statusBox = document.getElementById("status-box");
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

const fareForm = document.getElementById("fare-form");
const fareSourceSelect = document.getElementById("fare-source");
const fareDestinationSelect = document.getElementById("fare-destination");
const fareClassSelect = document.getElementById("fare-class");
const fareQuotaSelect = document.getElementById("fare-quota");
const fareDateInput = document.getElementById("fare-date");
const fareBtn = document.getElementById("fare-btn");
const fareStatusEl = document.getElementById("fare-status");
const fareErrorEl = document.getElementById("fare-error");
const fareResultEl = document.getElementById("fare-result");

const popularTrainsList = document.getElementById("popular-trains-list");
const recentSearchesBox = document.getElementById("recent-searches-box");
const recentSearchesList = document.getElementById("recent-searches-list");
const clearRecentBtn = document.getElementById("clear-recent-btn");
const chipButtons = document.querySelectorAll(".type-chip");

const DEFAULT_CLASSES = ["SL", "3A", "3E", "2A", "1A", "CC", "EC", "2S"];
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
let activeTrainNumber = "";
let debounceTimer = null;
let activeSuggestController = null;

if (pageBgImg) {
  pageBgImg.addEventListener("error", () => {
    pageBgImg.style.display = "none";
  });
}

function setTomorrowDefaultDate() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  fareDateInput.value = d.toISOString().slice(0, 10);
  fareDateInput.min = new Date().toISOString().slice(0, 10);
}

function setLoading(isLoading, customMessage) {
  searchButton.disabled = isLoading;
  searchButton.textContent = isLoading ? "Khoj rahe hain..." : "Jankari Dekhein";
  if (isLoading) {
    statusBox.textContent = customMessage || "RailRadar se train ki jankari laayi ja rahi hai...";
    statusBox.classList.remove("hidden");
  } else {
    statusBox.classList.add("hidden");
    statusBox.textContent = "";
  }
}

function setFareLoading(isLoading) {
  fareBtn.disabled = isLoading;
  fareBtn.textContent = isLoading ? "Fare laa rahe hain..." : "Fare Dekhein";
  if (isLoading) {
    fareStatusEl.textContent = "RailRadar se live fare check kiya ja raha hai...";
    fareStatusEl.classList.remove("hidden");
  } else {
    fareStatusEl.classList.add("hidden");
    fareStatusEl.textContent = "";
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

function resetFareMessages() {
  fareErrorEl.classList.add("hidden");
  fareErrorEl.textContent = "";
  fareResultEl.classList.add("hidden");
  fareResultEl.replaceChildren();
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

function populateFareOptions(stops, classes) {
  fareSourceSelect.replaceChildren();
  fareDestinationSelect.replaceChildren();

  const validStops = stops.filter((s) => s.stationCode);
  for (const stop of validStops) {
    const label = stop.stationName ? `${stop.stationName} (${stop.stationCode})` : stop.stationCode;
    const opt1 = document.createElement("option");
    opt1.value = stop.stationCode;
    opt1.textContent = label;
    fareSourceSelect.appendChild(opt1);

    const opt2 = document.createElement("option");
    opt2.value = stop.stationCode;
    opt2.textContent = label;
    fareDestinationSelect.appendChild(opt2);
  }

  if (validStops.length >= 2) {
    fareSourceSelect.selectedIndex = 0;
    fareDestinationSelect.selectedIndex = validStops.length - 1;
  }

  fareClassSelect.replaceChildren();
  const classOptions = Array.isArray(classes) && classes.length > 0 ? classes : DEFAULT_CLASSES;
  for (const cls of classOptions) {
    const opt = document.createElement("option");
    opt.value = String(cls);
    opt.textContent = String(cls);
    fareClassSelect.appendChild(opt);
  }
  if (classOptions.includes("3A")) {
    fareClassSelect.value = "3A";
  } else if (classOptions.includes("SL")) {
    fareClassSelect.value = "SL";
  }

  fareBtn.disabled = validStops.length < 2;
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
  if (stop.stationCode) {
    titleRow.appendChild(createTextEl("span", "stop-station-code", stop.stationCode));
  }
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
    metaRow.appendChild(createTextEl("span", "stop-chip", `Halt ${stop.haltMinutes} min`));
  }

  if (metaRow.childNodes.length > 0) {
    li.appendChild(metaRow);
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

function renderTrainResult(data, cacheStatus, persist = true) {
  const { train, stops } = data;
  activeTrainNumber = train.number || "";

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
  populateFareOptions(stops, train.classes);
  resetFareMessages();

  const cacheText = cacheStatus === "HIT" ? "Cached data (fast load)" : "Live RailRadar response";
  metaInfoEl.textContent = `Source: RailRadar API • ${cacheText}`;

  stopsCountEl.textContent = `${stops.length} stations`;
  stopsListEl.replaceChildren();

  for (let i = 0; i < stops.length; i += 1) {
    stopsListEl.appendChild(renderStopCard(stops[i], i, stops.length));
  }

  searchResultsSection.classList.add("hidden");
  resultSection.classList.remove("hidden");

  if (persist) {
    saveRecentSearch(train, routeText);
    saveLastResult(data, cacheStatus);
  }
}

function formatBreakdownSummary(breakdown) {
  if (!breakdown) return "—";
  const parts = [];
  const labels = [
    ["baseFare", "Base"],
    ["reservationCharge", "Res"],
    ["superfastCharge", "SF"],
    ["tatkalFare", "Tatkal"],
    ["dynamicFare", "Dynamic"],
    ["cateringCharge", "Catering"],
    ["gst", "GST"],
    ["otherCharge", "Other"],
  ];

  for (const [key, shortName] of labels) {
    const val = breakdown[key];
    if (val !== null && val !== undefined && val > 0) {
      parts.push(`${shortName} ₹${val}`);
    }
  }
  return parts.length > 0 ? parts.join(" + ") : "—";
}

function renderFareResult(payload, cacheStatus) {
  const fare = payload.fare;
  fareResultEl.replaceChildren();

  const headerRow = document.createElement("div");
  headerRow.className = "fare-total-row";
  headerRow.appendChild(
    createTextEl("span", "fare-total-label", `${fare.source} → ${fare.destination} (${fare.quotaCode})`)
  );
  headerRow.appendChild(
    createTextEl(
      "span",
      "meta-info",
      cacheStatus === "HIT" ? "Cached fare (24h)" : "Live RailRadar fare"
    )
  );
  fareResultEl.appendChild(headerRow);

  const rows = Array.isArray(fare.classFares) && fare.classFares.length > 0
    ? fare.classFares
    : fare.totalFare !== null
      ? [{ classCode: fare.classCode, className: null, totalFare: fare.totalFare, breakdown: fare.breakdown }]
      : [];

  if (rows.length === 0) {
    fareErrorEl.textContent = "Fare abhi uplabdh nahi hai";
    fareErrorEl.classList.remove("hidden");
    fareResultEl.classList.add("hidden");
    return;
  }

  const tableWrap = document.createElement("div");
  tableWrap.className = "fare-table-wrap";

  const table = document.createElement("table");
  table.className = "fare-table";

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.appendChild(createTextEl("th", "", "Class"));
  headRow.appendChild(createTextEl("th", "", "Fare"));
  headRow.appendChild(createTextEl("th", "", "Details"));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    const classLabel = row.className ? `${row.classCode} (${row.className})` : row.classCode;
    tr.appendChild(createTextEl("td", "", classLabel || "—"));
    tr.appendChild(
      createTextEl("td", "fare-amount-cell", row.totalFare !== null ? `₹${row.totalFare}` : "—")
    );
    tr.appendChild(createTextEl("td", "", formatBreakdownSummary(row.breakdown)));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  fareResultEl.appendChild(tableWrap);
  fareResultEl.classList.remove("hidden");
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

async function fetchFareDetails() {
  resetFareMessages();

  const source = fareSourceSelect.value;
  const destination = fareDestinationSelect.value;
  const classCode = fareClassSelect.value;
  const quotaCode = fareQuotaSelect.value;
  const date = fareDateInput.value;

  if (!activeTrainNumber || !source || !destination || source === destination) {
    fareErrorEl.textContent = "Kripya alag-alag From aur To station chunein.";
    fareErrorEl.classList.remove("hidden");
    return;
  }

  setFareLoading(true);
  try {
    const params = new URLSearchParams({
      number: activeTrainNumber,
      source,
      destination,
      date,
      classCode,
      quotaCode,
    });
    const response = await fetch(`/api/fare?${params.toString()}`, {
      headers: { Accept: "application/json" },
    });

    const cacheStatus = response.headers.get("X-Cache") || "";
    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.ok) {
      const msg = payload?.detail ? `${payload.error} (${payload.detail})` : (payload?.error || "Fare abhi uplabdh nahi hai");
      fareErrorEl.textContent = msg;
      fareErrorEl.classList.remove("hidden");
      return;
    }

    renderFareResult(payload, cacheStatus);
  } catch {
    fareErrorEl.textContent = "Fare abhi uplabdh nahi hai";
    fareErrorEl.classList.remove("hidden");
  } finally {
    setFareLoading(false);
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
      // Typing suggestions fail hone par chupchaap hide karein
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

fareForm.addEventListener("submit", (event) => {
  event.preventDefault();
  fetchFareDetails();
});

setTomorrowDefaultDate();
renderPopularTrains();
renderRecentSearches();

const initialTrain = new URLSearchParams(window.location.search).get("train")?.trim();
if (initialTrain && /^\d{5}$/.test(initialTrain)) {
  queryInput.value = initialTrain;
  fetchTrainDetails(initialTrain);
}
