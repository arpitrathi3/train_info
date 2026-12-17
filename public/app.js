const form = document.getElementById("train-form");
const numberInput = document.getElementById("train-number");
const searchButton = document.getElementById("search-btn");
const statusBox = document.getElementById("status-box");
const errorBox = document.getElementById("error-box");
const resultSection = document.getElementById("result-section");

const trainNumberBadge = document.getElementById("train-number-badge");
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

const DEFAULT_CLASSES = ["SL", "3A", "3E", "2A", "1A", "CC", "EC", "2S"];
let activeTrainNumber = "";

function setTomorrowDefaultDate() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const iso = d.toISOString().slice(0, 10);
  fareDateInput.value = iso;
  fareDateInput.min = new Date().toISOString().slice(0, 10);
}

function setLoading(isLoading) {
  searchButton.disabled = isLoading;
  searchButton.textContent = isLoading ? "Khoj rahe hain..." : "Jankari Dekhein";
  if (isLoading) {
    statusBox.textContent = "RailRadar se train ki jankari laayi ja rahi hai...";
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
  resultSection.classList.add("hidden");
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

function renderTrainResult(data, cacheStatus) {
  const { train, stops } = data;
  activeTrainNumber = train.number || "";

  trainNumberBadge.textContent = train.number || "—";
  trainNameEl.textContent = train.name || "Train ka naam uplabdh nahi";

  const typeLabel = train.type || train.category;
  if (typeLabel) {
    trainTypeBadge.textContent = typeLabel;
    trainTypeBadge.classList.remove("hidden");
  } else {
    trainTypeBadge.classList.add("hidden");
  }

  const firstStop = stops[0] || null;
  const lastStop = stops.length > 0 ? stops[stops.length - 1] : null;
  const startLabel = formatStationLabel(train.source, firstStop);
  const endLabel = formatStationLabel(train.destination, lastStop);

  if (startLabel && endLabel) {
    routeSummaryEl.textContent = `${startLabel}  →  ${endLabel}`;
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

  resultSection.classList.remove("hidden");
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

async function fetchTrainDetails(trainNumber) {
  clearMessages();

  if (!/^\d{5}$/.test(trainNumber)) {
    showError("Kripya 5 anko (digits) ka sahi train number daalein, jaise 12919.");
    return;
  }

  const url = new URL(window.location.href);
  url.searchParams.set("train", trainNumber);
  window.history.replaceState({}, "", url);

  setLoading(true);
  try {
    const response = await fetch(`/api/train?number=${encodeURIComponent(trainNumber)}`, {
      headers: { Accept: "application/json" },
    });

    const cacheStatus = response.headers.get("X-Cache") || "";
    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.ok) {
      showError(payload?.error || "Train ki jankari laane mein samasya aayi.");
      return;
    }

    renderTrainResult(payload, cacheStatus);
  } catch {
    showError("Network error aaya hai. Apna internet check karke dobara try karein.");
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

numberInput.addEventListener("input", () => {
  numberInput.value = numberInput.value.replace(/\D/g, "").slice(0, 5);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const trainNumber = numberInput.value.trim();
  fetchTrainDetails(trainNumber);
});

fareForm.addEventListener("submit", (event) => {
  event.preventDefault();
  fetchFareDetails();
});

setTomorrowDefaultDate();

// Agar URL mein ?train=12919 ho to page khulte hi load karein
const initialTrain = new URLSearchParams(window.location.search).get("train")?.trim();
if (initialTrain && /^\d{5}$/.test(initialTrain)) {
  numberInput.value = initialTrain;
  fetchTrainDetails(initialTrain);
}
