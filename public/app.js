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
const metaInfoEl = document.getElementById("meta-info");
const stopsCountEl = document.getElementById("stops-count");
const stopsListEl = document.getElementById("stops-list");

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

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.remove("hidden");
  resultSection.classList.add("hidden");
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

  const cacheText = cacheStatus === "HIT" ? "Cached data (fast load)" : "Live RailRadar response";
  metaInfoEl.textContent = `Source: RailRadar API • ${cacheText}`;

  stopsCountEl.textContent = `${stops.length} stations`;
  stopsListEl.replaceChildren();

  for (let i = 0; i < stops.length; i += 1) {
    stopsListEl.appendChild(renderStopCard(stops[i], i, stops.length));
  }

  resultSection.classList.remove("hidden");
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

numberInput.addEventListener("input", () => {
  numberInput.value = numberInput.value.replace(/\D/g, "").slice(0, 5);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const trainNumber = numberInput.value.trim();
  fetchTrainDetails(trainNumber);
});

// Agar URL mein ?train=12919 ho to page khulte hi load karein
const initialTrain = new URLSearchParams(window.location.search).get("train")?.trim();
if (initialTrain && /^\d{5}$/.test(initialTrain)) {
  numberInput.value = initialTrain;
  fetchTrainDetails(initialTrain);
}
