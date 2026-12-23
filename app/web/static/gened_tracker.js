/* ==========================================================================
   AUA GenEd Tracker (AY 2026-2027 Rules: AH / SS / QS + Foundations)
   - Synced official gened.aua.am catalog & major restrictions
   - Post-Summer 2026 rules (no legacy Themes; 1 Lower + 1 Upper + 1 Flex per area)
   - Foundation & PE (2 courses) / First Aid / Civil Defense checklist + Military waiver
   - Live Jenzabar + Active Scheduler cross-reference finder
   ========================================================================== */

const GENED_AREA_META = {
  AH: { code: "AH", name: "Arts & Humanities" },
  SS: { code: "SS", name: "Social Sciences" },
  QS: { code: "QS", name: "Quantitative Sciences" },
};
const GENED_AREAS_ORDER = ["AH", "SS", "QS"];
const GENED_STATUS_LABELS = {
  completed: "✓ Completed",
  in_progress: "⏳ In Progress",
  planned: "📌 Planned",
};
const GENED_STATUS_NEXT = {
  completed: "in_progress",
  in_progress: "planned",
  planned: "completed",
};

state.genedCatalogLoaded = false;
state.genedCatalog = [];
state.genedMajors = [];
state.genedFoundationsMeta = [];
state.genedMajorKey = "";
state.genedMilitaryExempt = false;
state.genedFoundations = {};
state.genedEntries = [];
state.genedServerLoadedUid = null;
state.genedGuestDirty = false;
state.genedSaveTimer = null;
state.genedSaveStatus = "saved";
state.genedPickerArea = "ALL";
state.genedPickerLevel = "any"; // "any" | "lower" | "upper"

let _genedCatalogPromise = null;

function _normCourseCode(code) {
  return String(code || "").replace(/\s+/g, "").toUpperCase();
}

function _getGenEdMajorConfig(majorKey) {
  const mk = String(majorKey || "").toUpperCase();
  const found = (state.genedMajors || []).find((m) => m.key === mk);
  if (found) return found;
  return {
    key: "",
    code: "General",
    name: "Standard AUA Undergraduate",
    short_name: "Select Your Major...",
    requirements: {
      AH: { total: 3, min_lower: 1, min_upper: 1 },
      SS: { total: 3, min_lower: 1, min_upper: 1 },
      QS: { total: 3, min_lower: 1, min_upper: 1 },
    },
    note: "Select your major to apply official AUA breadth requirements (e.g. BSES fulfills QS via core; BSDS uses 3 AH / 2 SS / 2 QS) and filter restricted courses.",
  };
}

function _getGenEdCatalogMap() {
  const m = new Map();
  for (const c of state.genedCatalog || []) {
    m.set(_normCourseCode(c.course_code), c);
  }
  return m;
}

function _getLiveJenzabarCodesSet() {
  const set = new Set();
  const list = typeof _getActiveSchedulerCoursesCatalog === "function"
    ? _getActiveSchedulerCoursesCatalog()
    : (state.courses || []);
  for (const c of list) {
    if (c && c.course_code) set.add(_normCourseCode(c.course_code));
  }
  return set;
}

function _isGenEdRestrictedForMajor(catalogCourse, majorKey) {
  if (!catalogCourse || !majorKey) return false;
  const restricted = Array.isArray(catalogCourse.restricted_majors) ? catalogCourse.restricted_majors : [];
  return restricted.includes(majorKey);
}

/* --------------------------------------------------------------------------
   Catalog Loading & User Persistence
   -------------------------------------------------------------------------- */

async function ensureGenEdCatalogLoaded(forceRefresh = false) {
  if (!forceRefresh && state.genedCatalogLoaded && state.genedCatalog.length > 0) {
    return state.genedCatalog;
  }
  if (!forceRefresh && _genedCatalogPromise) {
    return _genedCatalogPromise;
  }
  const run = (async () => {
    try {
      const url = forceRefresh ? "/api/gened/catalog?refresh=1" : "/api/gened/catalog";
      const data = await apiFetch(url);
      if (data && data.ok) {
        state.genedCatalog = data.courses || [];
        state.genedMajors = data.majors || [];
        state.genedFoundationsMeta = data.foundations || [];
        state.genedCatalogLoaded = true;
      }
      return state.genedCatalog;
    } catch (err) {
      _genedCatalogPromise = null;
      showToast("Could not load official GenEd catalog: " + (err.message || "Network error"), true);
      return state.genedCatalog;
    }
  })();
  _genedCatalogPromise = run;
  return run;
}

async function initGenEdTrackerView() {
  renderGenEdGuestBanner();
  await Promise.all([
    ensureGenEdCatalogLoaded(false),
    ensureCoursesCatalogLoaded(),
  ]);

  if (state.user && state.genedServerLoadedUid !== state.user.id) {
    await loadUserGenEdStateFromServer();
  } else if (!state.user) {
    state.genedSaveStatus = "guest";
  }

  renderGenEdAll();
}

function renderGenEdGuestBanner() {
  const banner = document.getElementById("genedGuestBanner");
  if (!banner) return;
  banner.classList.toggle("hidden", !!state.user);
}

function clearLocalGenEdState() {
  if (state.genedSaveTimer) {
    clearTimeout(state.genedSaveTimer);
    state.genedSaveTimer = null;
  }
  state.genedMajorKey = "";
  state.genedMilitaryExempt = false;
  state.genedFoundations = {};
  state.genedEntries = [];
  state.genedServerLoadedUid = null;
  state.genedGuestDirty = false;
  state.genedSaveStatus = "guest";
  renderGenEdGuestBanner();
  if (state.activeView === "gpa-tracker" && state.gpaSubtab === "gened") {
    renderGenEdAll();
  }
}

async function handleGenEdAuthTransition() {
  if (!state.user) return;
  const hasGuestDraft =
    state.genedGuestDirty &&
    (state.genedMajorKey ||
      state.genedMilitaryExempt ||
      Object.keys(state.genedFoundations || {}).length > 0 ||
      (state.genedEntries || []).length > 0);

  const guestSnapshot = hasGuestDraft
    ? {
        major_key: state.genedMajorKey,
        military_exempt: state.genedMilitaryExempt,
        foundations: Object.assign({}, state.genedFoundations),
        breadth_entries: state.genedEntries.map((e) => Object.assign({}, e)),
      }
    : null;

  if (hasGuestDraft || (state.activeView === "gpa-tracker" && state.gpaSubtab === "gened")) {
    await ensureGenEdCatalogLoaded(false);
    await loadUserGenEdStateFromServer(guestSnapshot);
    state.genedGuestDirty = false;
    renderGenEdGuestBanner();
    if (state.activeView === "gpa-tracker" && state.gpaSubtab === "gened") {
      renderGenEdAll();
    }
  }
}

async function loadUserGenEdStateFromServer(guestDraftToMerge = null) {
  if (!state.user) return;
  try {
    const res = await apiFetch("/api/gened/state");
    if (res && res.ok) {
      const serverEmpty =
        !res.major_key &&
        !res.military_exempt &&
        Object.keys(res.foundations || {}).length === 0 &&
        (res.breadth_entries || []).length === 0;

      if (guestDraftToMerge && serverEmpty) {
        state.genedMajorKey = guestDraftToMerge.major_key || "";
        state.genedMilitaryExempt = !!guestDraftToMerge.military_exempt;
        state.genedFoundations = guestDraftToMerge.foundations || {};
        state.genedEntries = guestDraftToMerge.breadth_entries || [];
        state.genedServerLoadedUid = state.user.id;
        await persistGenEdStateToServer(true);
        showToast("Saved your GenEd tracker progress to your AUA Hub account!");
        return;
      }

      state.genedMajorKey = res.major_key || "";
      state.genedMilitaryExempt = !!res.military_exempt;
      state.genedFoundations = res.foundations || {};
      state.genedEntries = Array.isArray(res.breadth_entries) ? res.breadth_entries : [];
      state.genedServerLoadedUid = state.user.id;
      state.genedSaveStatus = "saved";
    }
  } catch (err) {
    if (state.activeView === "gpa-tracker" && state.gpaSubtab === "gened") {
      showToast(err.message || "Could not load saved GenEd progress.", true);
    }
  }
}

function scheduleGenEdAutoSave() {
  if (!state.user) {
    state.genedGuestDirty = true;
    state.genedSaveStatus = "guest";
    renderGenEdSavePill();
    return;
  }

  state.genedSaveStatus = "saving";
  renderGenEdSavePill();
  if (state.genedSaveTimer) {
    clearTimeout(state.genedSaveTimer);
  }
  state.genedSaveTimer = setTimeout(() => {
    state.genedSaveTimer = null;
    persistGenEdStateToServer(false);
  }, 420);
}

async function persistGenEdStateToServer(silent = false) {
  if (!state.user) return;
  try {
    const res = await apiFetch("/api/gened/state", {
      method: "PUT",
      body: JSON.stringify({
        major_key: state.genedMajorKey,
        military_exempt: state.genedMilitaryExempt,
        foundations: state.genedFoundations,
        breadth_entries: state.genedEntries,
      }),
    });
    if (res && res.ok) {
      state.genedSaveStatus = "saved";
      renderGenEdSavePill();
    }
  } catch (err) {
    if (!silent) {
      showToast(err.message || "Failed to save GenEd progress.", true);
    }
  }
}

/* --------------------------------------------------------------------------
   Exact AUA Summer 2026+ Disciplinary Area Validation Engine
   -------------------------------------------------------------------------- */

function evaluateGenEdArea(areaKey, allEntries, majorConfig) {
  const req = (majorConfig.requirements && majorConfig.requirements[areaKey]) || {
    total: 3,
    min_lower: 1,
    min_upper: 1,
  };
  const entries = (allEntries || []).filter((e) => e.assigned_area === areaKey);

  if (req.fulfilled_by_major || req.total === 0) {
    return {
      areaKey,
      req,
      entries,
      fulfilledByMajor: true,
      isComplete: true,
      isPlannedComplete: true,
      neededLevelHint: "any",
      statusTone: "ok",
      statusText: "✓ Fulfilled by Major Core",
      completedCount: 0,
      activeCount: 0,
      lowerCount: 0,
      upperCount: 0,
      slots: [],
    };
  }

  const catalogMap = _getGenEdCatalogMap();
  const validEntries = entries.filter((e) => {
    const cat = catalogMap.get(_normCourseCode(e.course_code));
    return !_isGenEdRestrictedForMajor(cat, majorConfig.key);
  });

  const lowerAll = validEntries.filter((e) => e.level === "lower");
  const upperAll = validEntries.filter((e) => e.level === "upper");
  const lowerComp = lowerAll.filter((e) => e.status === "completed");
  const upperComp = upperAll.filter((e) => e.status === "completed");
  const totalComp = validEntries.filter((e) => e.status === "completed").length;

  const totalAll = validEntries.length;
  const needTotal = req.total;
  const minLower = req.min_lower || 1;
  const minUpper = req.min_upper || 1;

  const isCompletedOk =
    totalComp >= needTotal && lowerComp.length >= minLower && upperComp.length >= minUpper;
  const isPlannedOk =
    totalAll >= needTotal && lowerAll.length >= minLower && upperAll.length >= minUpper;

  // Build visual slot pips: [Lower (100), Upper (200), (optional Flex 100/200)]
  const usedIds = new Set();
  const takeFirst = (pool) => {
    const found = pool.find((x) => !usedIds.has(x.id));
    if (found) usedIds.add(found.id);
    return found || null;
  };

  const orderPool = (list) => {
    const rank = { completed: 0, in_progress: 1, planned: 2 };
    return list.slice().sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9));
  };

  const slots = [];
  const lowerMatch = takeFirst(orderPool(lowerAll));
  slots.push({ label: "Lower (100)", entry: lowerMatch });

  const upperMatch = takeFirst(orderPool(upperAll));
  slots.push({ label: "Upper (200)", entry: upperMatch });

  if (needTotal >= 3) {
    const flexMatch = takeFirst(orderPool(validEntries));
    slots.push({ label: "Flex (100/200)", entry: flexMatch });
  }

  let statusTone = "neutral";
  let statusText = "";
  let neededLevelHint = "any";

  const remaining = Math.max(0, needTotal - totalAll);
  if (isCompletedOk) {
    statusTone = "ok";
    statusText = `✓ Requirement Complete (${Math.min(totalComp, needTotal)}/${needTotal})`;
  } else if (isPlannedOk) {
    statusTone = "ok";
    statusText = `✓ All ${needTotal} Slots Covered (${totalComp} completed)`;
  } else if (remaining === 0 && upperAll.length < minUpper) {
    statusTone = "warn";
    statusText = `⚠ Need at least 1 Upper (200-level) course`;
    neededLevelHint = "upper";
  } else if (remaining === 0 && lowerAll.length < minLower) {
    statusTone = "warn";
    statusText = `⚠ Need at least 1 Lower (100-level) course`;
    neededLevelHint = "lower";
  } else if (remaining === 1 && upperAll.length < minUpper) {
    statusTone = "warn";
    statusText = `Need 1 more — must be Upper (200-level)`;
    neededLevelHint = "upper";
  } else if (remaining === 1 && lowerAll.length < minLower) {
    statusTone = "warn";
    statusText = `Need 1 more — must be Lower (100-level)`;
    neededLevelHint = "lower";
  } else {
    const missingParts = [];
    if (lowerAll.length < minLower) missingParts.push("1 Lower (100)");
    if (upperAll.length < minUpper) missingParts.push("1 Upper (200)");
    if (missingParts.length === 1) {
      neededLevelHint = lowerAll.length < minLower ? "lower" : "upper";
    }
    statusText = `Need ${remaining} more${missingParts.length ? ` (incl. ${missingParts.join(" & ")})` : ""}`;
  }

  return {
    areaKey,
    req,
    entries,
    fulfilledByMajor: false,
    isComplete: isCompletedOk,
    isPlannedComplete: isPlannedOk,
    neededLevelHint,
    statusTone,
    statusText,
    completedCount: totalComp,
    activeCount: totalAll,
    lowerCount: lowerAll.length,
    upperCount: upperAll.length,
    slots,
  };
}

/* --------------------------------------------------------------------------
   User Actions (Major, Add/Swap/Cycle/Remove Breadth, Foundations)
   -------------------------------------------------------------------------- */

function handleGenEdMajorChange(majorKey) {
  state.genedMajorKey = String(majorKey || "").trim().toUpperCase();
  renderGenEdAll();
  scheduleGenEdAutoSave();
}

function addOfficialGenEdCourse(courseCode, targetArea, explicitStatus = "") {
  const norm = _normCourseCode(courseCode);
  const catalogMap = _getGenEdCatalogMap();
  const cat = catalogMap.get(norm);
  if (!cat) return;

  if (state.genedEntries.some((e) => _normCourseCode(e.course_code) === norm)) {
    showToast(`${cat.course_code} is already in your GenEd Tracker (each course can only count once).`, true);
    return;
  }
  if (state.genedEntries.length >= 30) {
    showToast("Maximum of 30 GenEd courses reached.", true);
    return;
  }

  const area = GENED_AREAS_ORDER.includes(targetArea) ? targetArea : (cat.areas[0] || "AH");
  const statusSelect = document.getElementById("genedDefaultStatusSelect");
  const status = explicitStatus || (statusSelect ? statusSelect.value : "completed") || "completed";

  state.genedEntries.push({
    id: `ge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    course_code: norm,
    course_title: cat.course_title,
    assigned_area: area,
    eligible_areas: Array.isArray(cat.areas) && cat.areas.length ? cat.areas.slice() : [area],
    level: cat.level || "lower",
    status,
    is_custom: false,
    notes: cat.notes || "",
  });

  renderGenEdAll();
  scheduleGenEdAutoSave();
  showToast(`Added ${norm} to ${area} (${GENED_STATUS_LABELS[status] || status})`);
}

function swapGenEdEntryArea(entryId, newArea) {
  if (!GENED_AREAS_ORDER.includes(newArea)) return;
  const entry = state.genedEntries.find((e) => e.id === entryId);
  if (!entry) return;
  if (!Array.isArray(entry.eligible_areas) || !entry.eligible_areas.includes(newArea)) return;
  entry.assigned_area = newArea;
  renderGenEdAll();
  scheduleGenEdAutoSave();
  showToast(`Moved ${entry.course_code} → ${newArea}`);
}

function cycleGenEdEntryStatus(entryId) {
  const entry = state.genedEntries.find((e) => e.id === entryId);
  if (!entry) return;
  entry.status = GENED_STATUS_NEXT[entry.status] || "completed";
  renderGenEdAll();
  scheduleGenEdAutoSave();
}

function removeGenEdEntry(entryId) {
  const before = state.genedEntries.length;
  state.genedEntries = state.genedEntries.filter((e) => e.id !== entryId);
  if (state.genedEntries.length === before) return;
  renderGenEdAll();
  scheduleGenEdAutoSave();
}

function toggleGenEdCustomEntryForm() {
  const form = document.getElementById("genedCustomEntryForm");
  if (!form) return;
  const hidden = form.classList.toggle("hidden");
  if (!hidden) document.getElementById("genedCustomCode")?.focus();
}

function submitGenEdCustomCourse(e) {
  e.preventDefault();
  const code = _normCourseCode(document.getElementById("genedCustomCode")?.value || "");
  const title = (document.getElementById("genedCustomTitle")?.value || "").trim();
  const area = document.getElementById("genedCustomArea")?.value || "AH";
  const level = document.getElementById("genedCustomLevel")?.value || "lower";
  const status = document.getElementById("genedDefaultStatusSelect")?.value || "completed";

  if (!code || !title) {
    showToast("Please enter both a course code and title.", true);
    return;
  }
  if (state.genedEntries.some((x) => _normCourseCode(x.course_code) === code)) {
    showToast(`${code} is already tracked in your GenEd list.`, true);
    return;
  }

  state.genedEntries.push({
    id: `ge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    course_code: code,
    course_title: title,
    assigned_area: area,
    eligible_areas: [area],
    level,
    status,
    is_custom: true,
    notes: "",
  });

  document.getElementById("genedCustomCode").value = "";
  document.getElementById("genedCustomTitle").value = "";
  document.getElementById("genedCustomEntryForm")?.classList.add("hidden");
  renderGenEdAll();
  scheduleGenEdAutoSave();
  showToast(`Added custom GenEd ${code} to ${area}`);
}

function cycleGenEdFoundationStatus(foundKey) {
  const meta = (state.genedFoundationsMeta || []).find((f) => f.key === foundKey);
  if (meta && meta.military_waivable && state.genedMilitaryExempt) {
    showToast("Waived automatically via Military Service exemption.");
    return;
  }
  const cur = state.genedFoundations[foundKey] || "none";
  const next = cur === "none" ? "completed" : cur === "completed" ? "in_progress" : "none";
  if (next === "none") {
    delete state.genedFoundations[foundKey];
  } else {
    state.genedFoundations[foundKey] = next;
  }
  renderGenEdAll();
  scheduleGenEdAutoSave();
}

function toggleGenEdMilitaryExempt(checked) {
  state.genedMilitaryExempt = !!checked;
  renderGenEdAll();
  scheduleGenEdAutoSave();
}

/* --------------------------------------------------------------------------
   Picker Controls & Rendering
   -------------------------------------------------------------------------- */

function handleGenEdCatalogSearchInput() {
  const input = document.getElementById("genedCatalogSearchInput");
  const clearBtn = document.getElementById("genedCatalogClearBtn");
  if (clearBtn && input) clearBtn.classList.toggle("hidden", !input.value.trim());
  renderGenEdCatalogPicker();
}

function clearGenEdCatalogSearch() {
  const input = document.getElementById("genedCatalogSearchInput");
  const clearBtn = document.getElementById("genedCatalogClearBtn");
  if (input) {
    input.value = "";
    input.focus();
  }
  if (clearBtn) clearBtn.classList.add("hidden");
  renderGenEdCatalogPicker();
}

function setGenEdPickerAreaFilter(areaKey) {
  state.genedPickerArea = areaKey || "ALL";
  document.querySelectorAll(".gened-filter-chips [data-gened-area]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-gened-area") === state.genedPickerArea);
  });
  renderGenEdCatalogPicker();
}

function toggleGenEdPickerLevelFilter(levelKey) {
  state.genedPickerLevel = state.genedPickerLevel === levelKey ? "any" : levelKey;
  document.querySelectorAll(".gened-filter-chips [data-gened-level]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-gened-level") === state.genedPickerLevel);
  });
  renderGenEdCatalogPicker();
}

function focusGenEdPickerForArea(areaKey, levelHint = "any") {
  setGenEdPickerAreaFilter(areaKey);
  state.genedPickerLevel = levelHint === "lower" || levelHint === "upper" ? levelHint : "any";
  document.querySelectorAll(".gened-filter-chips [data-gened-level]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-gened-level") === state.genedPickerLevel);
  });
  renderGenEdCatalogPicker();
  const input = document.getElementById("genedCatalogSearchInput");
  if (input) {
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => input.focus(), 250);
  }
}

function renderGenEdSavePill() {
  const el = document.getElementById("genedSaveStatusPill");
  if (!el) return;
  el.classList.remove("hidden", "is-saving", "is-guest");
  if (!state.user) {
    el.classList.add("is-guest");
    el.textContent = "Guest Preview";
  } else if (state.genedSaveStatus === "saving") {
    el.classList.add("is-saving");
    el.textContent = "Saving...";
  } else {
    el.textContent = "✓ Saved";
  }
}

function renderGenEdAll() {
  renderGenEdGuestBanner();
  renderGenEdSavePill();
  renderGenEdTopPanel();
  renderGenEdAreaCards();
  renderGenEdCatalogPicker();
  renderGenEdFoundations();
}

function renderGenEdTopPanel() {
  const sel = document.getElementById("genedMajorSelect");
  const noteEl = document.getElementById("genedMajorNote");
  const breadthPill = document.getElementById("genedBreadthSummaryPill");
  const foundPill = document.getElementById("genedFoundationSummaryPill");
  const milCheckbox = document.getElementById("genedMilitaryExemptCheckbox");

  if (sel) {
    const opts = [
      `<option value="">— Select Your AUA Major (Optional) —</option>`,
      ...(state.genedMajors || []).map(
        (m) =>
          `<option value="${escapeHtml(m.key)}"${m.key === state.genedMajorKey ? " selected" : ""}>${escapeHtml(m.short_name)}</option>`
      ),
    ];
    sel.innerHTML = opts.join("");
  }

  const majorCfg = _getGenEdMajorConfig(state.genedMajorKey);
  if (noteEl) noteEl.textContent = majorCfg.note || "";
  if (milCheckbox) milCheckbox.checked = !!state.genedMilitaryExempt;

  let reqBreadthTotal = 0;
  let coveredBreadth = 0;
  let completedBreadth = 0;
  for (const area of GENED_AREAS_ORDER) {
    const ev = evaluateGenEdArea(area, state.genedEntries, majorCfg);
    if (!ev.fulfilledByMajor) {
      reqBreadthTotal += ev.req.total;
      coveredBreadth += Math.min(ev.activeCount, ev.req.total);
      completedBreadth += Math.min(ev.completedCount, ev.req.total);
    }
  }

  if (breadthPill) {
    breadthPill.classList.toggle("is-done", reqBreadthTotal > 0 && completedBreadth >= reqBreadthTotal);
    breadthPill.textContent = `Breadth: ${completedBreadth} done (${coveredBreadth}/${reqBreadthTotal} tracked)`;
  }

  const fMeta = state.genedFoundationsMeta || [];
  let fDone = 0;
  for (const f of fMeta) {
    const st = state.genedFoundations[f.key] || "none";
    if (st === "completed" || (f.military_waivable && state.genedMilitaryExempt)) {
      fDone += 1;
    }
  }
  if (foundPill) {
    foundPill.classList.toggle("is-done", fMeta.length > 0 && fDone >= fMeta.length);
    foundPill.textContent = `Foundations: ${fDone} / ${fMeta.length}`;
  }
}

function renderGenEdAreaCards() {
  const grid = document.getElementById("genedAreasGrid");
  if (!grid) return;
  const majorCfg = _getGenEdMajorConfig(state.genedMajorKey);
  const catalogMap = _getGenEdCatalogMap();

  grid.innerHTML = GENED_AREAS_ORDER.map((areaKey) => {
    const meta = GENED_AREA_META[areaKey];
    const ev = evaluateGenEdArea(areaKey, state.genedEntries, majorCfg);
    const statusCls = ev.statusTone === "ok" ? "status-ok" : ev.statusTone === "warn" ? "status-warn" : "";

    if (ev.fulfilledByMajor) {
      return `
        <div class="glass-panel gened-area-card is-complete">
          <div class="gened-area-head">
            <div class="gened-area-title-group">
              <span class="gened-area-badge area-${areaKey}">${areaKey}</span>
              <h3 class="gened-area-name">${escapeHtml(meta.name)}</h3>
            </div>
            <span class="gened-area-counter">Major Core</span>
          </div>
          <div class="gened-area-status-pill status-ok">${escapeHtml(ev.statusText)}</div>
          <div class="sched-empty-slot">
            Your selected major (${escapeHtml(majorCfg.code)}) satisfies Quantitative Sciences natively through its core curriculum.
          </div>
        </div>
      `;
    }

    const slotsHtml = ev.slots
      .map((s) => {
        const cls = s.entry ? `filled-${s.entry.status}` : "";
        const txt = s.entry ? `${s.entry.course_code}` : s.label;
        return `<div class="gened-slot-pip ${cls}" title="${escapeHtml(s.label)}">${escapeHtml(txt)}</div>`;
      })
      .join("");

    const entriesHtml = ev.entries.length
      ? ev.entries
          .map((e) => {
            const cat = catalogMap.get(_normCourseCode(e.course_code));
            const restricted = _isGenEdRestrictedForMajor(cat, majorCfg.key);
            const otherAreas = (e.eligible_areas || []).filter((a) => a !== areaKey);
            const swapBtns = otherAreas
              .map(
                (oa) =>
                  `<button type="button" class="gened-swap-btn" onclick="swapGenEdEntryArea('${encodeJsAttr(e.id)}', '${oa}')" title="Move ${escapeHtml(e.course_code)} to ${oa}">&rarr; ${oa}</button>`
              )
              .join("");

            return `
              <div class="gened-entry-item${restricted ? " is-restricted" : ""}">
                <div class="gened-entry-top">
                  <div class="gened-entry-code-row">
                    <span class="gened-code-pill">${escapeHtml(e.course_code)}</span>
                    <span class="gened-level-tag ${e.level === "upper" ? "lvl-upper" : ""}">${e.level === "upper" ? "200-Lvl" : "100-Lvl"}</span>
                    ${e.is_custom ? `<span class="gened-level-tag">Custom</span>` : ""}
                  </div>
                  <button type="button" class="sched-icon-btn btn-remove"
                    onclick="removeGenEdEntry('${encodeJsAttr(e.id)}')"
                    title="Remove course" aria-label="Remove">&times;</button>
                </div>
                <div class="gened-entry-title">${escapeHtml(e.course_title)}</div>
                ${restricted ? `<div class="sched-conflict-alert">⚠ Not eligible as GenEd for ${escapeHtml(majorCfg.code)}${cat && cat.notes ? `: ${escapeHtml(cat.notes)}` : ""}</div>` : ""}
                <div class="gened-entry-actions">
                  <button type="button" class="gened-status-btn st-${escapeHtml(e.status)}"
                    onclick="cycleGenEdEntryStatus('${encodeJsAttr(e.id)}')"
                    title="Click to cycle Completed / In Progress / Planned">
                    ${GENED_STATUS_LABELS[e.status] || e.status}
                  </button>
                  ${swapBtns ? `<div class="gened-swap-cluster">${swapBtns}</div>` : ""}
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="sched-empty-slot">No ${areaKey} courses tracked yet.</div>`;

    const finderLabel =
      ev.neededLevelHint === "upper"
        ? `Find 200-Lvl ${areaKey} →`
        : ev.neededLevelHint === "lower"
        ? `Find 100-Lvl ${areaKey} →`
        : `Find Open ${areaKey} →`;

    return `
      <div class="glass-panel gened-area-card${ev.isComplete ? " is-complete" : ""}">
        <div class="gened-area-head">
          <div class="gened-area-title-group">
            <span class="gened-area-badge area-${areaKey}">${areaKey}</span>
            <h3 class="gened-area-name">${escapeHtml(meta.name)}</h3>
          </div>
          <span class="gened-area-counter">${ev.activeCount} / ${ev.req.total}</span>
        </div>

        <div class="gened-area-status-pill ${statusCls}">${escapeHtml(ev.statusText)}</div>
        <div class="gened-slot-track">${slotsHtml}</div>
        <div class="gened-entries-list">${entriesHtml}</div>

        <div class="gened-area-footer">
          <button type="button" class="btn-glass btn-sm"
            onclick="focusGenEdPickerForArea('${areaKey}', '${ev.neededLevelHint}')">
            + Add ${areaKey}
          </button>
          <button type="button" class="btn-illuminated btn-sm" style="margin-left:auto;"
            onclick="openGenEdLiveFinder('${areaKey}', '${ev.neededLevelHint}')">
            ${finderLabel}
          </button>
        </div>
      </div>
    `;
  }).join("");
}

function renderGenEdCatalogPicker() {
  const box = document.getElementById("genedCatalogResults");
  const metaSub = document.getElementById("genedCatalogMetaSub");
  if (!box) return;

  if (!state.genedCatalogLoaded) {
    box.innerHTML = `<div class="sched-empty-slot">Loading official gened.aua.am course catalog...</div>`;
    return;
  }

  const semLabel = state.schedulerSemester || state.semesterLabel || "Active Semester";
  if (metaSub) {
    metaSub.textContent = `${state.genedCatalog.length} official gened.aua.am courses • Cross-checked with ${semLabel} Jenzabar schedule`;
  }

  const q = (document.getElementById("genedCatalogSearchInput")?.value || "").trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const hideRestricted = !!document.getElementById("genedHideRestrictedCheckbox")?.checked;
  const areaFilter = state.genedPickerArea || "ALL";
  const levelFilter = state.genedPickerLevel || "any";
  const majorKey = state.genedMajorKey || "";

  const addedMap = new Map(state.genedEntries.map((e) => [_normCourseCode(e.course_code), e]));
  const liveCodes = _getLiveJenzabarCodesSet();

  const matches = [];
  for (const c of state.genedCatalog) {
    if (areaFilter !== "ALL" && !(c.areas || []).includes(areaFilter)) continue;
    if (levelFilter !== "any" && c.level !== levelFilter) continue;

    const restricted = _isGenEdRestrictedForMajor(c, majorKey);
    if (hideRestricted && restricted) continue;

    if (tokens.length > 0) {
      const hay = `${c.course_code} ${c.subject_code} ${c.course_number} ${c.course_title} ${(c.areas || []).join(" ")} ${c.level === "upper" ? "upper 200" : "lower 100"} ${c.notes || ""}`.toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) continue;
    }

    matches.push({ c, restricted, isOffered: liveCodes.has(_normCourseCode(c.course_code)) });
    if (matches.length >= 45) break;
  }

  if (matches.length === 0) {
    box.innerHTML = `<div class="sched-empty-slot">No matching GenEd courses found${hideRestricted && majorKey ? " eligible for your major" : ""}.</div>`;
    return;
  }

  box.innerHTML = matches
    .map(({ c, restricted, isOffered }) => {
      const norm = _normCourseCode(c.course_code);
      const existing = addedMap.get(norm);
      const safeCodeJs = encodeJsAttr(norm);
      const areaPills = (c.areas || [])
        .map((a) => `<span class="gened-area-badge area-${a}">${a}</span>`)
        .join("");

      let actionsHtml = "";
      if (existing) {
        actionsHtml = `<button type="button" class="btn-danger-glass btn-sm" onclick="removeGenEdEntry('${encodeJsAttr(existing.id)}')">✓ In ${escapeHtml(existing.assigned_area)} (&times;)</button>`;
      } else if ((c.areas || []).length === 1) {
        const onlyArea = c.areas[0];
        actionsHtml = `<button type="button" class="btn-illuminated btn-sm" onclick="addOfficialGenEdCourse('${safeCodeJs}', '${onlyArea}')">+ Add to ${onlyArea}</button>`;
      } else {
        actionsHtml = (c.areas || [])
          .map(
            (a) =>
              `<button type="button" class="btn-glass btn-sm" onclick="addOfficialGenEdCourse('${safeCodeJs}', '${a}')">+ ${a}</button>`
          )
          .join("");
      }

      return `
        <div class="sched-search-row${existing ? " is-added" : restricted ? " has-conflict" : ""}">
          <div class="sched-search-info">
            <div class="sched-search-top">
              <span class="gened-code-pill">${escapeHtml(c.course_code)}</span>
              ${areaPills}
              <span class="gened-level-tag ${c.level === "upper" ? "lvl-upper" : ""}">${c.level === "upper" ? "Upper 200" : "Lower 100"}</span>
              ${isOffered ? `<span class="gened-offered-pill">Offered Now</span>` : ""}
              ${restricted ? `<span class="gened-restricted-pill">Restricted for ${escapeHtml(majorKey)}</span>` : ""}
            </div>
            <div class="sched-search-title">${escapeHtml(c.course_title)}</div>
            ${c.notes ? `<div class="sched-search-meta"><span>${escapeHtml(c.notes)}</span></div>` : ""}
          </div>
          <div class="gened-finder-actions">${actionsHtml}</div>
        </div>
      `;
    })
    .join("");
}

function renderGenEdFoundations() {
  const grid = document.getElementById("genedFoundationsGrid");
  if (!grid) return;
  const items = state.genedFoundationsMeta || [];
  const creditItems = items.filter((f) => f.group === "credit");
  const nonCreditItems = items.filter((f) => f.group !== "credit");

  const renderItem = (f) => {
    const isExempt = !!(f.military_waivable && state.genedMilitaryExempt);
    const st = isExempt ? "exempt" : (state.genedFoundations[f.key] || "none");
    const badgeHtml = isExempt
      ? `<span class="gened-status-btn st-completed">✓ Military Exempt</span>`
      : st === "completed"
      ? `<span class="gened-status-btn st-completed">✓ Completed</span>`
      : st === "in_progress"
      ? `<span class="gened-status-btn st-in_progress">⏳ In Progress</span>`
      : `<span class="gened-status-btn">Not Taken</span>`;

    return `
      <button type="button" class="gened-found-item is-${st}" onclick="cycleGenEdFoundationStatus('${encodeJsAttr(f.key)}')">
        <div class="gened-found-left">
          <div class="gened-found-title">${escapeHtml(f.code)} — ${escapeHtml(f.title)}</div>
          <div class="gened-found-meta">
            ${f.credits > 0 ? `${f.credits} Credits` : "0 Credits (Pass / NP)"}${f.prev ? ` • Previously ${escapeHtml(f.prev)}` : ""}
          </div>
        </div>
        ${badgeHtml}
      </button>
    `;
  };

  grid.innerHTML = `
    <div class="gened-found-group">
      <div class="gened-found-group-title">Credit-Bearing Foundation Courses (18 Credits)</div>
      ${creditItems.map(renderItem).join("")}
    </div>
    <div class="gened-found-group">
      <div class="gened-found-group-title">Mandatory Non-Credit Requirements (Pass / NP)</div>
      ${nonCreditItems.map(renderItem).join("")}
    </div>
  `;
}

/* --------------------------------------------------------------------------
   Live Jenzabar + Active Scheduler GenEd Finder Modal
   -------------------------------------------------------------------------- */

async function openGenEdLiveFinder(areaKey = "ALL", levelHint = "any") {
  const modal = document.getElementById("genedLiveFinderModal");
  if (!modal) return;
  modal.classList.remove("hidden");
  modal.classList.add("open");

  const areaSel = document.getElementById("genedFinderAreaSelect");
  const lvlSel = document.getElementById("genedFinderLevelSelect");
  const searchIn = document.getElementById("genedFinderSearchInput");
  if (areaSel) areaSel.value = GENED_AREAS_ORDER.includes(areaKey) ? areaKey : "ALL";
  if (lvlSel) lvlSel.value = levelHint === "lower" || levelHint === "upper" ? levelHint : "any";
  if (searchIn) searchIn.value = "";

  await Promise.all([
    ensureGenEdCatalogLoaded(false),
    ensureCoursesCatalogLoaded(),
  ]);
  if (
    state.user &&
    typeof loadUserSchedulerStateFromServer === "function" &&
    state.schedulerServerLoadedForUid !== state.user.id
  ) {
    const sem = state.schedulerSemester || state.semesterLabel || "Upcoming Semester";
    state.schedulerSemester = sem;
    await loadUserSchedulerStateFromServer(sem);
  }
  renderGenEdLiveFinderResults();
}

function closeGenEdLiveFinder() {
  const modal = document.getElementById("genedLiveFinderModal");
  if (!modal) return;
  modal.classList.remove("open");
  modal.classList.add("hidden");
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeGenEdLiveFinder();
  }
});

function addLiveGenEdToScheduler(jenzCourseId) {
  if (typeof addCourseToSchedule === "function") {
    addCourseToSchedule(jenzCourseId);
    const planLabel = (typeof SCHED_PLAN_LABELS !== "undefined" && SCHED_PLAN_LABELS[state.schedulerActivePlan]) || "Plan A";
    showToast(`Added section to Scheduler (${planLabel})!`);
    renderGenEdLiveFinderResults();
  }
}

function renderGenEdLiveFinderResults() {
  const box = document.getElementById("genedFinderResults");
  const titleEl = document.getElementById("genedFinderTitle");
  const subEl = document.getElementById("genedFinderSubtitle");
  if (!box) return;

  const semLabel = state.schedulerSemester || state.semesterLabel || "Upcoming Semester";
  const planName =
    (typeof SCHED_PLAN_LABELS !== "undefined" && SCHED_PLAN_LABELS[state.schedulerActivePlan]) || "Plan A";
  const majorCfg = _getGenEdMajorConfig(state.genedMajorKey);

  if (titleEl) titleEl.textContent = `Available GenEd Sections — ${semLabel}`;
  if (subEl) {
    subEl.textContent = `Live Jenzabar sections checked against ${majorCfg.key ? majorCfg.code + " restrictions & " : ""}your Scheduler (${planName}).`;
  }

  const areaFilter = document.getElementById("genedFinderAreaSelect")?.value || "ALL";
  const levelFilter = document.getElementById("genedFinderLevelSelect")?.value || "any";
  const q = (document.getElementById("genedFinderSearchInput")?.value || "").trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const onlyFitScheduler = !!document.getElementById("genedFinderFitSchedulerCheckbox")?.checked;

  const catalogMap = _getGenEdCatalogMap();
  const liveList = typeof _getActiveSchedulerCoursesCatalog === "function"
    ? _getActiveSchedulerCoursesCatalog()
    : (state.courses || []);

  const activePlan = typeof _getActiveSchedulerPlanObj === "function" ? _getActiveSchedulerPlanObj() : null;
  const scheduledIds = new Set(((activePlan && activePlan.course_ids) || []).map((n) => Number(n)));
  const trackedCodes = new Set(state.genedEntries.map((e) => _normCourseCode(e.course_code)));

  const rows = [];
  for (const jc of liveList) {
    const norm = _normCourseCode(jc.course_code);
    const ge = catalogMap.get(norm);
    if (!ge) continue;
    if (areaFilter !== "ALL" && !(ge.areas || []).includes(areaFilter)) continue;
    if (levelFilter !== "any" && ge.level !== levelFilter) continue;
    if (_isGenEdRestrictedForMajor(ge, majorCfg.key)) continue;

    if (tokens.length > 0) {
      const hay = `${jc.course_code} ${jc.section} ${jc.course_title} ${jc.instructor || ""} ${jc.schedule_times || ""} ${(ge.areas || []).join(" ")}`.toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) continue;
    }

    const inScheduler = scheduledIds.has(Number(jc.id));
    let conflictHits = [];
    if (!inScheduler && typeof parseCourseScheduleMeetings === "function" && typeof _findConflictsForCandidateMeetings === "function") {
      const mtgs = parseCourseScheduleMeetings(jc);
      conflictHits = _findConflictsForCandidateMeetings(mtgs);
    }
    if (onlyFitScheduler && !inScheduler && conflictHits.length > 0) continue;

    rows.push({ jc, ge, inScheduler, conflictHits, isTracked: trackedCodes.has(norm) });
    if (rows.length >= 60) break;
  }

  if (rows.length === 0) {
    box.innerHTML = `<div class="sched-empty-slot">No open ${areaFilter === "ALL" ? "" : areaFilter + " "}GenEd sections found in ${escapeHtml(semLabel)}${onlyFitScheduler ? ` that fit ${escapeHtml(planName)}` : ""}.</div>`;
    return;
  }

  box.innerHTML = rows
    .map(({ jc, ge, inScheduler, conflictHits, isTracked }) => {
      const norm = _normCourseCode(jc.course_code);
      const targetArea = areaFilter !== "ALL" && ge.areas.includes(areaFilter) ? areaFilter : ge.areas[0];
      const safeCodeJs = encodeJsAttr(jc.course_code);
      const areaPills = ge.areas.map((a) => `<span class="gened-area-badge area-${a}">${a}</span>`).join("");

      const schedStatusHtml = inScheduler
        ? `<span class="gened-offered-pill">✓ In ${escapeHtml(planName)}</span>`
        : conflictHits.length > 0
        ? `<span class="sched-search-warn">⚠ Collides with ${escapeHtml(conflictHits.join(", "))}</span>`
        : `<span class="gened-offered-pill">✓ Fits ${escapeHtml(planName)}</span>`;

      const planBtn = isTracked
        ? `<span class="sched-cr-pill">✓ In GenEd</span>`
        : `<button type="button" class="btn-glass btn-sm" onclick="addOfficialGenEdCourse('${encodeJsAttr(norm)}', '${targetArea}', 'planned'); renderGenEdLiveFinderResults();">+ Plan (${targetArea})</button>`;

      const schedBtn = inScheduler
        ? `<button type="button" class="btn-danger-glass btn-sm" onclick="removeCourseFromSchedule(${Number(jc.id)}); renderGenEdLiveFinderResults();">Remove Sched</button>`
        : `<button type="button" class="${conflictHits.length ? "btn-glass" : "btn-illuminated"} btn-sm" onclick="addLiveGenEdToScheduler(${Number(jc.id)})">+ Scheduler</button>`;

      return `
        <div class="sched-search-row${inScheduler ? " is-added" : conflictHits.length ? " has-conflict" : ""}">
          <div class="sched-search-info">
            <div class="sched-search-top">
              <button type="button" class="sched-code-copy-btn"
                onclick="copySchedulerCourseCode('${safeCodeJs}', event)"
                title="Copy course code ${escapeHtml(jc.course_code)}">
                <span>${escapeHtml(jc.course_code)}</span>
                <span class="sched-code-copy-icon" aria-hidden="true">⧉</span>
              </button>
              <span class="sched-sec-pill">Sec ${escapeHtml(jc.section)}</span>
              ${areaPills}
              <span class="gened-level-tag ${ge.level === "upper" ? "lvl-upper" : ""}">${ge.level === "upper" ? "200-Lvl" : "100-Lvl"}</span>
              ${schedStatusHtml}
            </div>
            <div class="sched-search-title">${escapeHtml(jc.course_title)}</div>
            <div class="sched-search-meta">
              <span class="sched-search-time">${escapeHtml(jc.schedule_times || "TBD")}</span>
              <span>&bull; ${escapeHtml(jc.instructor || "TBA")}</span>
              ${jc.location ? `<span>&bull; ${escapeHtml(jc.location)}</span>` : ""}
            </div>
          </div>
          <div class="gened-finder-actions">
            ${planBtn}
            ${schedBtn}
          </div>
        </div>
      `;
    })
    .join("");
}
