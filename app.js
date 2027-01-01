const MOODS = [
  { name: "Rough", color: "#b9433f" },
  { name: "Low", color: "#d9654c" },
  { name: "Off", color: "#e88c50" },
  { name: "Okay", color: "#f0bd62" },
  { name: "Good", color: "#d7d978" },
  { name: "Bright", color: "#83ba80" },
  { name: "Great", color: "#84b8ac" },
  { name: "Lovely", color: "#7fa7c9" },
];
const MAX_PHOTOS = 5;
const MAX_PHOTO_SIZE = 1200;

const today = new Date();
const todayKey = makeDateKey(today.getFullYear(), today.getMonth(), today.getDate());
const todayDate = document.querySelector("#today-date");
const yearLabel = document.querySelector("#year-label");
const yearNote = document.querySelector("#year-note");
const dayNumbers = document.querySelector("#day-numbers");
const monthColumns = document.querySelector("#month-columns");
const entryCount = document.querySelector("#entry-count");
const previousYear = document.querySelector("#previous-year");
const nextYear = document.querySelector("#next-year");
const dayDialog = document.querySelector("#day-dialog");
const dayForm = document.querySelector("#day-form");
const moodOptions = document.querySelector("#mood-options");
const noteInput = document.querySelector("#entry-note");
const photoInput = document.querySelector("#photo-input");
const photoPreview = document.querySelector("#photo-preview");
const dialogMessage = document.querySelector("#dialog-message");
const statusMessage = document.querySelector("#status-message");
const saveButton = document.querySelector("#save-entry");
const photos = [];

let year = today.getFullYear();
let activeDate = null;
let entries = {};

function makeDateKey(yearNumber, monthIndex, dayNumber) {
  const month = String(monthIndex + 1).padStart(2, "0");
  const day = String(dayNumber).padStart(2, "0");
  return `${yearNumber}-${month}-${day}`;
}

function formatEU(dateKey) {
  const [yearNumber, month, day] = dateKey.split("-");
  return `${day}/${month}/${yearNumber}`;
}

function formatLongDate(dateKey) {
  const [yearNumber, month, day] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(yearNumber, month - 1, day));
}

function setStatus(text, isError = false) {
  statusMessage.textContent = text;
  statusMessage.classList.toggle("error", isError);
}

function renderMoodOptions() {
  moodOptions.replaceChildren();
  MOODS.forEach((mood, index) => {
    const label = document.createElement("label");
    label.className = "mood-option";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "mood";
    input.value = String(index);
    input.required = true;
    const swatch = document.createElement("span");
    swatch.className = "mood-swatch";
    swatch.style.setProperty("--swatch", mood.color);
    const name = document.createElement("span");
    name.className = "mood-name";
    name.textContent = mood.name;
    label.append(input, swatch, name);
    moodOptions.append(label);
  });
}

function renderLegend() {
  const legend = document.querySelector("#legend-colors");
  legend.replaceChildren();
  MOODS.forEach((mood) => {
    const swatch = document.createElement("span");
    swatch.style.backgroundColor = mood.color;
    swatch.setAttribute("aria-label", mood.name);
    legend.append(swatch);
  });
}

function renderCalendar() {
  yearLabel.textContent = String(year);
  previousYear.disabled = year <= 1900;
  nextYear.disabled = year >= today.getFullYear() + 1;
  yearNote.textContent = year > today.getFullYear()
    ? "Previewing next year — days unlock as they arrive."
    : "";
  dayNumbers.replaceChildren();
  monthColumns.replaceChildren();

  for (let day = 1; day <= 31; day += 1) {
    const label = document.createElement("span");
    label.className = "day-number";
    label.textContent = String(day);
    dayNumbers.append(label);
  }

  for (let month = 0; month < 12; month += 1) {
    const column = document.createElement("section");
    column.className = "month-column";
    const heading = document.createElement("h3");
    heading.className = "month-name";
    heading.textContent = new Intl.DateTimeFormat("en-GB", { month: "short" })
      .format(new Date(year, month, 1));
    const days = document.createElement("div");
    days.className = "month-days";
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    for (let day = 1; day <= 31; day += 1) {
      if (day > daysInMonth) {
        const spacer = document.createElement("span");
        spacer.className = "day-spacer";
        spacer.setAttribute("aria-hidden", "true");
        days.append(spacer);
        continue;
      }

      const dateKey = makeDateKey(year, month, day);
      const entry = entries[dateKey];
      const isFuture = dateKey > todayKey;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "day-cell";
      cell.style.setProperty("--day-color", entry ? MOODS[entry.mood].color : "var(--empty)");
      cell.title = `${formatLongDate(dateKey)}${entry ? ` — ${MOODS[entry.mood].name}` : " — add check-in"}`;
      cell.setAttribute("aria-label", cell.title);
      cell.disabled = isFuture;
      if (entry) cell.classList.add("has-entry");
      if (dateKey === todayKey) cell.classList.add("is-today");
      cell.addEventListener("click", () => openDay(dateKey));
      days.append(cell);
    }

    column.append(heading, days);
    monthColumns.append(column);
  }

  entryCount.textContent = String(Object.keys(entries).filter((key) => key.startsWith(`${year}-`)).length);
}

function renderPhotoPreview() {
  photoPreview.replaceChildren();
  photos.forEach((dataUrl, index) => {
    const item = document.createElement("div");
    item.className = "photo-thumb";
    const image = document.createElement("img");
    image.src = dataUrl;
    image.alt = `Photo ${index + 1}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-photo";
    remove.setAttribute("aria-label", `Remove photo ${index + 1}`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      photos.splice(index, 1);
      renderPhotoPreview();
    });
    item.append(image, remove);
    photoPreview.append(item);
  });
}

function openDay(dateKey) {
  activeDate = dateKey;
  const entry = entries[dateKey];
  document.querySelector("#dialog-date").textContent = formatLongDate(dateKey);
  noteInput.value = entry?.note ?? "";
  dayForm.querySelectorAll('input[name="mood"]').forEach((input) => {
    input.checked = entry ? Number(input.value) === entry.mood : false;
  });
  photos.splice(0, photos.length, ...(entry?.photos ?? []));
  document.querySelector("#character-count").textContent = `${noteInput.value.length} / 1200`;
  document.querySelector("#save-entry").innerHTML = `${entry ? "Update day" : "Save day"} <span aria-hidden="true">→</span>`;
  dialogMessage.textContent = "";
  renderPhotoPreview();
  dayDialog.showModal();
  if (!entry) dayForm.querySelector('input[name="mood"]').focus();
}

function imageToDataUrl(file) {
  return createImageBitmap(file).then((bitmap) => {
    const scale = Math.min(1, MAX_PHOTO_SIZE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare this photo.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.78);
  });
}

photoInput.addEventListener("change", async () => {
  const files = Array.from(photoInput.files ?? []);
  const available = MAX_PHOTOS - photos.length;
  if (files.length > available) dialogMessage.textContent = `You can keep up to ${MAX_PHOTOS} photos per day.`;
  const accepted = files.filter((file) => file.type.startsWith("image/")).slice(0, available);
  if (accepted.length !== files.slice(0, available).length) {
    dialogMessage.textContent = "Please choose image files only.";
  }
  try {
    for (const file of accepted) photos.push(await imageToDataUrl(file));
    renderPhotoPreview();
  } catch (error) {
    console.error("Could not prepare photo:", error);
    dialogMessage.textContent = "A photo could not be prepared. Please try another image.";
  } finally {
    photoInput.value = "";
  }
});

noteInput.addEventListener("input", () => {
  document.querySelector("#character-count").textContent = `${noteInput.value.length} / 1200`;
});

dayForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const mood = dayForm.querySelector('input[name="mood"]:checked');
  const note = noteInput.value.trim();
  if (!mood) {
    dialogMessage.textContent = "Choose a color for this day.";
    return;
  }
  if (!note) {
    dialogMessage.textContent = "Add a note about why your day felt this way.";
    noteInput.focus();
    return;
  }

  saveButton.disabled = true;
  saveButton.textContent = "Saving…";
  try {
    const entry = { mood: Number(mood.value), note, photos: [...photos] };
    const response = await fetch(`/api/entries/${activeDate}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    });
    if (response.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error ?? `Save failed (${response.status}).`);
    }
    entries[activeDate] = entry;
    renderCalendar();
    dayDialog.close();
    setStatus(`Saved ${formatEU(activeDate)} to data.json.`);
  } catch (error) {
    console.error("Could not save check-in:", error);
    dialogMessage.textContent = error.message || "Could not save this day. Please try again.";
  } finally {
    saveButton.disabled = false;
    saveButton.innerHTML = `${entries[activeDate] ? "Update day" : "Save day"} <span aria-hidden="true">→</span>`;
  }
});

document.querySelector("#close-dialog").addEventListener("click", () => dayDialog.close());
dayDialog.addEventListener("click", (event) => {
  if (event.target === dayDialog) dayDialog.close();
});
previousYear.addEventListener("click", () => {
  year -= 1;
  renderCalendar();
});
nextYear.addEventListener("click", () => {
  if (year < today.getFullYear() + 1) {
    year += 1;
    renderCalendar();
  }
});
document.querySelector("#current-year").addEventListener("click", () => {
  year = today.getFullYear();
  renderCalendar();
});

async function start() {
  todayDate.textContent = formatEU(todayKey);
  renderMoodOptions();
  renderLegend();
  try {
    const response = await fetch("/api/entries");
    if (response.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!response.ok) throw new Error(`Could not load check-ins (${response.status}).`);
    const data = await response.json();
    entries = data.entries ?? {};
    renderCalendar();
  } catch (error) {
    console.error("Could not load check-ins:", error);
    setStatus("Could not reach the local server. Start it with `node server.mjs`.", true);
    renderCalendar();
  }
}

start();
