const scanBtn = document.getElementById("scanBtn");
const selectAllBtn = document.getElementById("selectAllBtn");
const selectNoneBtn = document.getElementById("selectNoneBtn");
const fieldsList = document.getElementById("fieldsList");
const testInputs = document.getElementById("testInputs");
const intervalInput = document.getElementById("intervalInput");
const maxIntervalInput = document.getElementById("maxIntervalInput");
const intervalDash = document.getElementById("intervalDash");
const randomIntervalCheck = document.getElementById("randomIntervalCheck");
const submitCheck = document.getElementById("submitCheck");
const relaxAttributesCheck = document.getElementById("relaxAttributesCheck");
const runBtn = document.getElementById("runBtn");
const stopBtn = document.getElementById("stopBtn");
const clearResultsBtn = document.getElementById("clearResultsBtn");
const resultsSummary = document.getElementById("resultsSummary");
const resultsList = document.getElementById("resultsList");
const statusBar = document.getElementById("statusBar");

let isRunning = false;
let shouldStop = false;
let discoveredFields = [];

function setStatus(message, type = "") {
  statusBar.textContent = message;
  statusBar.className = "status-bar" + (type ? ` ${type}` : "");
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function syncRandomIntervalUI() {
  const isRandom = randomIntervalCheck.checked;
  maxIntervalInput.style.display = isRandom ? "" : "none";
  intervalDash.style.display = isRandom ? "" : "none";
}

// Load saved settings when popup opens
chrome.storage.local.get(
  [
    "testInputs",
    "intervalSeconds",
    "maxIntervalSeconds",
    "randomInterval",
    "submitEachStep",
    "relaxAttributes",
  ],
  (data) => {
    if (typeof data.testInputs === "string") {
      testInputs.value = data.testInputs;
    }
    if (data.intervalSeconds !== undefined) {
      intervalInput.value = data.intervalSeconds;
    }
    if (data.maxIntervalSeconds !== undefined) {
      maxIntervalInput.value = data.maxIntervalSeconds;
    }
    if (typeof data.randomInterval === "boolean") {
      randomIntervalCheck.checked = data.randomInterval;
    }
    if (typeof data.submitEachStep === "boolean") {
      submitCheck.checked = data.submitEachStep;
    }
    if (typeof data.relaxAttributes === "boolean") {
      relaxAttributesCheck.checked = data.relaxAttributes;
    }
    syncRandomIntervalUI();
  }
);

function saveSettings() {
  chrome.storage.local.set({
    testInputs: testInputs.value,
    intervalSeconds: intervalInput.value,
    maxIntervalSeconds: maxIntervalInput.value,
    randomInterval: randomIntervalCheck.checked,
    submitEachStep: submitCheck.checked,
    relaxAttributes: relaxAttributesCheck.checked,
  });
}

testInputs.addEventListener("input", saveSettings);
intervalInput.addEventListener("input", saveSettings);
maxIntervalInput.addEventListener("input", saveSettings);
randomIntervalCheck.addEventListener("change", () => {
  syncRandomIntervalUI();
  saveSettings();
});
submitCheck.addEventListener("change", saveSettings);
relaxAttributesCheck.addEventListener("change", saveSettings);

// Runs inside the active web page to discover editable form fields
function discoverPageFields() {
  const ignoredTypes = new Set([
    "hidden",
    "submit",
    "button",
    "reset",
    "image",
    "file",
    "checkbox",
    "radio",
  ]);
  const elements = Array.from(document.querySelectorAll("input, textarea, select"));
  const results = [];

  elements.forEach((el, idx) => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || (tag === "input" ? "text" : tag)).toLowerCase();
    if (tag === "input" && ignoredTypes.has(type)) return;

    // Ignore dev/debug toolbars (e.g. Laravel Debugbar)
    if (el.closest(".phpdebugbar, [class*='phpdebugbar']")) return;

    // Check actual visibility including hidden ancestors and zero-size elements
    if (typeof el.checkVisibility === "function") {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
    } else {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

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

let resultStats = { total: 0, success: 0, error: 0, neutral: 0 };

function updateResultsSummary() {
  if (!resultStats.total) {
    resultsSummary.textContent = "";
    return;
  }
  const parts = [`${resultStats.total} run`];
  if (resultStats.success) parts.push(`${resultStats.success} passed/redirected`);
  if (resultStats.error) parts.push(`${resultStats.error} rejected`);
  resultsSummary.textContent = `(${parts.join(" • ")})`;
}

function clearResults() {
  resultStats = { total: 0, success: 0, error: 0, neutral: 0 };
  updateResultsSummary();
  resultsList.innerHTML = '<p class="empty-state">Results per test input will appear here.</p>';
}

clearResultsBtn.addEventListener("click", clearResults);

function appendResultItem({ step, total, input, badge, detail, variant = "" }) {
  const emptyState = resultsList.querySelector(".empty-state");
  if (emptyState) emptyState.remove();

  resultStats.total += 1;
  if (variant === "success") resultStats.success += 1;
  else if (variant === "error") resultStats.error += 1;
  else resultStats.neutral += 1;
  updateResultsSummary();

  const item = document.createElement("div");
  item.className = "result-item" + (variant ? ` ${variant}` : "");

  const top = document.createElement("div");
  top.className = "result-top";

  const inputEl = document.createElement("span");
  inputEl.className = "result-input";
  inputEl.textContent = `#${step}/${total}  ${input}`;
  inputEl.title = input;

  const badgeEl = document.createElement("span");
  badgeEl.className = "result-badge";
  badgeEl.textContent = badge;

  top.appendChild(inputEl);
  top.appendChild(badgeEl);
  item.appendChild(top);

  if (detail) {
    const detailEl = document.createElement("div");
    detailEl.className = "result-detail";
    detailEl.textContent = detail;
    item.appendChild(detailEl);
  }

  resultsList.appendChild(item);
  resultsList.scrollTop = resultsList.scrollHeight;
}

// Runs in MAIN world to record fetch/XHR requests during a test step
function prepareNetworkMonitor() {
  window.__fftRequests = [];
  if (window.__fftHooked) return;
  window.__fftHooked = true;

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const reqInfo = {
      method: (args[1] && args[1].method ? args[1].method : "GET").toUpperCase(),
      url: typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "",
      status: null,
    };
    try {
      const res = await origFetch.apply(this, args);
      reqInfo.status = res.status;
      window.__fftRequests.push(reqInfo);
      return res;
    } catch (err) {
      reqInfo.status = "ERR";
      window.__fftRequests.push(reqInfo);
      throw err;
    }
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__fftMeta = { method: String(method || "GET").toUpperCase(), url: String(url || "") };
    return origOpen.apply(this, [method, url, ...rest]);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("loadend", () => {
      if (this.__fftMeta) {
        window.__fftRequests.push({
          method: this.__fftMeta.method,
          url: this.__fftMeta.url,
          status: this.status || "ERR",
        });
      }
    });
    return origSend.apply(this, args);
  };
}

// Runs in MAIN world after a step to collect network requests + visible page feedback
function collectStepOutcome(relaxAttributes) {
  const requests = Array.isArray(window.__fftRequests) ? window.__fftRequests.slice() : [];
  const alertSelectors = [
    '[role="alert"]',
    ".alert",
    ".invalid-feedback",
    ".error",
    '[class*="error"]',
    '[class*="alert"]',
    '[class*="danger"]',
    '[class*="invalid"]',
    '[class*="text-red"]',
    '[class*="bg-red"]',
    '[class*="border-red"]',
    '[class*="text-rose"]',
  ];

  const isVisibleLeafMessage = (el) => {
    if (el.querySelector("input, textarea, select, form, button")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const text = (el.innerText || "").trim().replace(/\s+/g, " ");
    return text.length > 0 && text.length <= 200 ? text : "";
  };

  let pageMessage = "";
  for (const sel of alertSelectors) {
    const els = document.querySelectorAll(sel);
    for (const el of els) {
      const text = isVisibleLeafMessage(el);
      if (text) {
        pageMessage = text;
        break;
      }
    }
    if (pageMessage) break;
  }

  // Fallback: detect visible reddish error text/banners (e.g. custom CSS / hex Tailwind colors)
  if (!pageMessage) {
    const isReddish = (rgbStr) => {
      const m = rgbStr && rgbStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!m) return false;
      const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
      return r >= 150 && r > g * 1.4 && r > b * 1.4;
    };

    const candidates = document.querySelectorAll("p, span, div, li");
    for (const el of candidates) {
      const text = isVisibleLeafMessage(el);
      if (!text) continue;
      const style = window.getComputedStyle(el);
      if (isReddish(style.color) || isReddish(style.backgroundColor)) {
        pageMessage = text;
        break;
      }
    }
  }

  if (!pageMessage && !relaxAttributes) {
    const invalidEl = document.querySelector("input:invalid, textarea:invalid, select:invalid");
    if (invalidEl && !invalidEl.form?.noValidate && invalidEl.validationMessage) {
      pageMessage = `Browser validation: ${invalidEl.validationMessage}`;
    }
  }

  return {
    url: window.location.pathname + window.location.search,
    requests,
    pageMessage,
  };
}

// Runs inside the active web page to apply a test value to selected fields
function applyTestValueToFields(selectedFields, value, shouldSubmit, relaxAttributes) {
  const setNativeValue = (el, val) => {
    const proto = Object.getPrototypeOf(el);
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, val);
    } else {
      el.value = val;
    }
  };

  const findFieldElement = (field) => {
    let el = document.querySelector(`[data-fft-index="${field.fftIndex}"]`);
    if (el) return el;

    if (field.id) {
      el = document.getElementById(field.id);
      if (el) {
        el.setAttribute("data-fft-index", String(field.fftIndex));
        return el;
      }
    }

    if (field.name) {
      el = document.querySelector(`${field.tag}[name="${CSS.escape(field.name)}"]`);
      if (el) {
        el.setAttribute("data-fft-index", String(field.fftIndex));
        return el;
      }
    }

    const all = document.querySelectorAll("input, textarea, select");
    const candidate = all[field.fftIndex];
    if (candidate && candidate.tagName.toLowerCase() === field.tag) {
      candidate.setAttribute("data-fft-index", String(field.fftIndex));
      return candidate;
    }

    return null;
  };

  const relaxedAttrs = [
    "required",
    "pattern",
    "minlength",
    "maxlength",
    "min",
    "max",
    "step",
    "readonly",
    "disabled",
  ];

  const relaxElement = (el) => {
    if (el.tagName.toLowerCase() === "input" && el.type !== "text") {
      el.setAttribute("type", "text");
    }
    relaxedAttrs.forEach((attr) => el.removeAttribute(attr));
    if (typeof el.setCustomValidity === "function") {
      el.setCustomValidity("");
    }
  };

  let targetForm = null;
  const matchedElements = [];

  selectedFields.forEach((field) => {
    const el = findFieldElement(field);
    if (!el) return;
    matchedElements.push(el);

    if (relaxAttributes) {
      relaxElement(el);
    }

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
    if (relaxAttributes) {
      matchedElements.forEach(relaxElement);
      targetForm.noValidate = true;
    }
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

    discoveredFields = result || [];
    renderFields(discoveredFields);
    setStatus(`Found ${discoveredFields.length} field(s).`);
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

async function waitForTabComplete(tabId, timeoutMs = 15000) {
  const start = Date.now();
  while (!shouldStop && Date.now() - start < timeoutMs) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") {
      return;
    }
    await sleep(150);
  }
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
  const selectedIndices = new Set(
    Array.from(fieldsList.querySelectorAll('input[type="checkbox"]:checked')).map((cb) =>
      Number(cb.value)
    )
  );
  const selectedFields = discoveredFields
    .filter((f) => selectedIndices.has(f.fftIndex))
    .map((f) => ({
      fftIndex: f.fftIndex,
      tag: f.tag,
      id: f.id,
      name: f.name,
    }));

  if (!selectedFields.length) {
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

  const minIntervalSec = parseFloat(intervalInput.value);
  if (Number.isNaN(minIntervalSec) || minIntervalSec < 0) {
    setStatus("Enter a valid wait interval in seconds.", "error");
    return;
  }

  const useRandomInterval = randomIntervalCheck.checked;
  let maxIntervalSec = minIntervalSec;
  if (useRandomInterval) {
    maxIntervalSec = parseFloat(maxIntervalInput.value);
    if (Number.isNaN(maxIntervalSec) || maxIntervalSec < 0) {
      setStatus("Enter a valid max wait interval in seconds.", "error");
      return;
    }
    if (maxIntervalSec < minIntervalSec) {
      maxIntervalSec = minIntervalSec;
    }
  }

  const tab = await getActiveTab();
  if (!tab || !tab.id) {
    setStatus("No active tab found.", "error");
    return;
  }

  saveSettings();
  clearResults();
  shouldStop = false;
  setRunningState(true);

  const shouldSubmit = submitCheck.checked;
  const relaxAttributes = relaxAttributesCheck.checked;

  const getStepDelayMs = () => {
    if (!useRandomInterval) return minIntervalSec * 1000;
    const sec = minIntervalSec + Math.random() * (maxIntervalSec - minIntervalSec);
    return Math.round(sec * 1000);
  };

  try {
    for (let i = 0; i < lines.length; i++) {
      if (shouldStop) {
        setStatus(`Stopped at ${i} / ${lines.length}.`);
        break;
      }

      const value = lines[i];
      setStatus(`Running ${i + 1} / ${lines.length}: ${value}`);

      const beforeTab = await chrome.tabs.get(tab.id);
      const beforePath = (() => {
        try {
          const u = new URL(beforeTab.url || "");
          return u.pathname + u.search;
        } catch {
          return "";
        }
      })();

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: prepareNetworkMonitor,
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: applyTestValueToFields,
        args: [selectedFields, value, shouldSubmit, relaxAttributes],
      });

      if (shouldSubmit) {
        await sleep(250);
        if (!shouldStop) {
          await waitForTabComplete(tab.id);
        }
      }

      if (!shouldStop) {
        try {
          const [{ result: outcome }] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: "MAIN",
            func: collectStepOutcome,
            args: [relaxAttributes],
          });

          const lastReq =
            outcome && outcome.requests && outcome.requests.length
              ? outcome.requests[outcome.requests.length - 1]
              : null;
          const afterPath = outcome && outcome.url ? outcome.url : beforePath;
          const redirected = Boolean(shouldSubmit && beforePath && afterPath && afterPath !== beforePath);

          let badge = shouldSubmit ? "No Redirect" : "Filled";
          let variant = "";
          const detailParts = [];

          if (lastReq) {
            badge = `${lastReq.method} ${lastReq.status}`;
            if (typeof lastReq.status === "number") {
              variant = lastReq.status >= 400 ? "error" : "success";
            } else if (lastReq.status === "ERR") {
              variant = "error";
            }
            if (lastReq.url) detailParts.push(lastReq.url);
            if (outcome.pageMessage) detailParts.push(outcome.pageMessage);
          } else if (redirected) {
            badge = "Redirected";
            variant = "success";
            detailParts.push(`${beforePath} -> ${afterPath}`);
            if (outcome.pageMessage) detailParts.push(outcome.pageMessage);
          } else if (outcome && outcome.pageMessage) {
            badge = "Rejected";
            variant = "error";
            detailParts.push(outcome.pageMessage);
          } else if (shouldSubmit) {
            badge = "No Redirect";
            detailParts.push(`Stayed on ${afterPath || "/"} (no error banner detected)`);
          } else {
            detailParts.push(`Applied to ${selectedFields.length} field(s)`);
          }

          appendResultItem({
            step: i + 1,
            total: lines.length,
            input: value,
            badge,
            detail: detailParts.join(" — "),
            variant,
          });
        } catch (outcomeErr) {
          appendResultItem({
            step: i + 1,
            total: lines.length,
            input: value,
            badge: "Error",
            detail: outcomeErr.message,
            variant: "error",
          });
        }
      }

      if (i < lines.length - 1 && !shouldStop) {
        const stepDelayMs = getStepDelayMs();
        const remainingDelay = shouldSubmit ? Math.max(0, stepDelayMs - 250) : stepDelayMs;
        if (remainingDelay > 0) {
          setStatus(`Waiting ${(stepDelayMs / 1000).toFixed(1)}s before next step...`);
          await sleep(remainingDelay);
        }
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
