const scanBtn = document.getElementById("scanBtn");
const selectAllBtn = document.getElementById("selectAllBtn");
const selectNoneBtn = document.getElementById("selectNoneBtn");
const fieldsList = document.getElementById("fieldsList");
const testInputs = document.getElementById("testInputs");
const intervalInput = document.getElementById("intervalInput");
const submitCheck = document.getElementById("submitCheck");
const runBtn = document.getElementById("runBtn");
const stopBtn = document.getElementById("stopBtn");
const statusBar = document.getElementById("statusBar");

let isRunning = false;
let shouldStop = false;

function setStatus(message, type = "") {
  statusBar.textContent = message;
  statusBar.className = "status-bar" + (type ? ` ${type}` : "");
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// Load saved settings when popup opens
chrome.storage.local.get(["testInputs", "intervalSeconds", "submitEachStep"], (data) => {
  if (typeof data.testInputs === "string") {
    testInputs.value = data.testInputs;
  }
  if (data.intervalSeconds !== undefined) {
    intervalInput.value = data.intervalSeconds;
  }
  if (typeof data.submitEachStep === "boolean") {
    submitCheck.checked = data.submitEachStep;
  }
});

function saveSettings() {
  chrome.storage.local.set({
    testInputs: testInputs.value,
    intervalSeconds: intervalInput.value,
    submitEachStep: submitCheck.checked,
  });
}

testInputs.addEventListener("input", saveSettings);
intervalInput.addEventListener("input", saveSettings);
submitCheck.addEventListener("change", saveSettings);

// Runs inside the active web page to discover editable form fields
function discoverPageFields() {
  const ignoredTypes = new Set(["hidden", "submit", "button", "reset", "image", "file"]);
  const elements = Array.from(document.querySelectorAll("input, textarea, select"));
  const results = [];

  elements.forEach((el, idx) => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || (tag === "input" ? "text" : tag)).toLowerCase();
    if (tag === "input" && ignoredTypes.has(type)) return;

    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return;

    let labelText = "";
    if (el.id) {
      const labelEl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (labelEl) labelText = labelEl.innerText.trim();
    }
    if (!labelText) {
      const parentLabel = el.closest("label");
      if (parentLabel) labelText = parentLabel.innerText.trim();
    }

    el.setAttribute("data-fft-index", String(idx));

    results.push({
      fftIndex: idx,
      tag,
      type,
      name: el.name || "",
      id: el.id || "",
      placeholder: el.placeholder || "",
      label: labelText,
    });
  });

  return results;
}

// Runs inside the active web page to apply a test value to selected fields
function applyTestValueToFields(selectedIndices, value, shouldSubmit) {
  const setNativeValue = (el, val) => {
    const proto = Object.getPrototypeOf(el);
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, val);
    } else {
      el.value = val;
    }
  };

  let targetForm = null;

  selectedIndices.forEach((idx) => {
    const el = document.querySelector(`[data-fft-index="${idx}"]`);
    if (!el) return;

    if (!targetForm && el.form) {
      targetForm = el.form;
    }

    el.focus();
    setNativeValue(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  });

  if (shouldSubmit && targetForm) {
    if (typeof targetForm.requestSubmit === "function") {
      targetForm.requestSubmit();
    } else {
      targetForm.submit();
    }
  }
}

function renderFields(fields) {
  fieldsList.innerHTML = "";
  if (!fields.length) {
    fieldsList.innerHTML = '<p class="empty-state">No visible form fields found on this page.</p>';
    return;
  }

  fields.forEach((field) => {
    const item = document.createElement("label");
    item.className = "field-item";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = String(field.fftIndex);
    checkbox.checked = true;

    const meta = document.createElement("div");
    meta.className = "field-meta";

    const primaryName =
      field.label || field.name || field.id || field.placeholder || `${field.tag} #${field.fftIndex}`;
    const subDetails = [
      `type=${field.type}`,
      field.name ? `name=${field.name}` : "",
      field.id ? `id=${field.id}` : "",
    ]
      .filter(Boolean)
      .join(" | ");

    const titleEl = document.createElement("span");
    titleEl.className = "field-name";
    titleEl.textContent = primaryName;

    const subEl = document.createElement("span");
    subEl.className = "field-sub";
    subEl.textContent = subDetails;

    meta.appendChild(titleEl);
    meta.appendChild(subEl);
    item.appendChild(checkbox);
    item.appendChild(meta);
    fieldsList.appendChild(item);
  });
}

async function scanFields() {
  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id) {
      setStatus("No active tab found.", "error");
      return;
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: discoverPageFields,
    });

    renderFields(result || []);
    setStatus(`Found ${(result || []).length} field(s).`);
  } catch (err) {
    setStatus(`Scan failed: ${err.message}`, "error");
  }
}

scanBtn.addEventListener("click", scanFields);

selectAllBtn.addEventListener("click", () => {
  fieldsList.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = true));
});

selectNoneBtn.addEventListener("click", () => {
  fieldsList.querySelectorAll('input[type="checkbox"]').forEach((cb) => (cb.checked = false));
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setRunningState(running) {
  isRunning = running;
  runBtn.disabled = running;
  scanBtn.disabled = running;
  stopBtn.disabled = !running;
}

stopBtn.addEventListener("click", () => {
  if (isRunning) {
    shouldStop = true;
    setStatus("Stopping after current step...");
  }
});

runBtn.addEventListener("click", async () => {
  const selectedIndices = Array.from(
    fieldsList.querySelectorAll('input[type="checkbox"]:checked')
  ).map((cb) => Number(cb.value));

  if (!selectedIndices.length) {
    setStatus("Select at least one field first.", "error");
    return;
  }

  const lines = testInputs.value
    .split(/\r?\n/)
    .map((line) => line)
    .filter((line) => line.length > 0);

  if (!lines.length) {
    setStatus("Add at least one test input line.", "error");
    return;
  }

  const intervalSec = parseFloat(intervalInput.value);
  if (Number.isNaN(intervalSec) || intervalSec < 0) {
    setStatus("Enter a valid wait interval in seconds.", "error");
    return;
  }

  const tab = await getActiveTab();
  if (!tab || !tab.id) {
    setStatus("No active tab found.", "error");
    return;
  }

  saveSettings();
  shouldStop = false;
  setRunningState(true);

  const shouldSubmit = submitCheck.checked;
  const delayMs = intervalSec * 1000;

  try {
    for (let i = 0; i < lines.length; i++) {
      if (shouldStop) {
        setStatus(`Stopped at ${i} / ${lines.length}.`);
        break;
      }

      const value = lines[i];
      setStatus(`Running ${i + 1} / ${lines.length}: ${value}`);

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: applyTestValueToFields,
        args: [selectedIndices, value, shouldSubmit],
      });

      if (i < lines.length - 1 && !shouldStop) {
        await sleep(delayMs);
      }
    }

    if (!shouldStop) {
      setStatus(`Completed ${lines.length} test input(s).`, "success");
    }
  } catch (err) {
    setStatus(`Error: ${err.message}`, "error");
  } finally {
    setRunningState(false);
    shouldStop = false;
  }
});

// Automatically scan fields when popup opens
scanFields();
