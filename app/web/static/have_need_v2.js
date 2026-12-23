/* ==========================================================================
   Have-Need & Giveaways v2 (#view-have-need)
   - Multi-Chip HAVE & NEED (Exact Sections, Any-Section of Course, or Free Text)
   - 1-Tap Open Criteria (Suggestions, Any GenEd + Area/Level, Day/Time Window, Free Giveaway)
   - AI / Smart Quick-Fill from Pasted Telegram Messages (English & Armlish)
   - Zero-Registration Guest Posting (Cloudflare Turnstile + localStorage Manage Tokens)
   - 1-Tap "Copy for Telegram" + Pure Course Code Click-to-Copy
   ========================================================================== */

const HN_GUEST_TOKENS_KEY = "aua_hub_guest_swap_tokens_v1";

function _emptyHnCriteria() {
  return {
    is_giveaway: false,
    open_to_suggestions: false,
    any_gened: false,
    gened_areas: [],
    gened_level: "any",
    days_pattern: "any",
    time_from: "",
    time_to: "",
  };
}

state.hnHaveItems = [];
state.hnNeedItems = [];
state.hnNeedCriteria = _emptyHnCriteria();
state.hnScheduleDrawerOpen = false;
state.hnCategoryFilter = "all";
state._hnSearchDebounce = null;

function _loadGuestSwapTokensMap() {
  try {
    const raw = localStorage.getItem(HN_GUEST_TOKENS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function _saveGuestSwapToken(postId, token) {
  if (!postId || !token) return;
  try {
    const cur = _loadGuestSwapTokensMap();
    cur[String(postId)] = String(token);
    localStorage.setItem(HN_GUEST_TOKENS_KEY, JSON.stringify(cur));
  } catch (_) {}
}

function _removeGuestSwapToken(postId) {
  try {
    const cur = _loadGuestSwapTokensMap();
    delete cur[String(postId)];
    localStorage.setItem(HN_GUEST_TOKENS_KEY, JSON.stringify(cur));
  } catch (_) {}
}

function _getGuestTokenForPost(postId) {
  const map = _loadGuestSwapTokensMap();
  return map[String(postId)] || "";
}

function _getAllGuestTokensCsv() {
  const vals = Object.values(_loadGuestSwapTokensMap()).filter((t) => typeof t === "string" && t.length >= 16);
  return vals.slice(0, 25).join(",");
}

function _formatRelativeAge(isoStr) {
  if (!isoStr) return "";
  const ts = new Date(isoStr).getTime();
  if (!Number.isFinite(ts)) return formatDateTime(isoStr);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;
  return formatDateTime(isoStr);
}

/* --------------------------------------------------------------------------
   Form Auth / Guest Mode UI Sync
   -------------------------------------------------------------------------- */

function syncHaveNeedFormAuthMode() {
  const isGuest = !state.user;
  const isAnon = Boolean(document.getElementById("hnAnonymousCheckbox")?.checked);

  document.getElementById("hnGuestReassuranceBar")?.classList.toggle("hidden", !isGuest);
  document.getElementById("hnGuestNameWrap")?.classList.toggle("hidden", !(isGuest && !isAnon));
  document.getElementById("hnEmailAlertToggleWrap")?.classList.toggle("hidden", isGuest);

  const turnstileWrap = document.getElementById("hnGuestTurnstileWrap");
  const isEditing = Boolean((document.getElementById("hnEditingPostId")?.value || "").trim());
  if (turnstileWrap) {
    if (isGuest && !isEditing) {
      turnstileWrap.classList.remove("hidden");
      if (typeof renderTurnstileWidgetForTab === "function") {
        renderTurnstileWidgetForTab("haveneed");
      }
    } else {
      turnstileWrap.classList.add("hidden");
    }
  }
}

/* --------------------------------------------------------------------------
   AI / Smart Quick-Fill from Pasted Telegram Text
   -------------------------------------------------------------------------- */

function toggleHaveNeedQuickFill(forceState) {
  const drawer = document.getElementById("hnQuickFillDrawer");
  if (!drawer) return;
  const open = typeof forceState === "boolean" ? forceState : drawer.classList.contains("hidden");
  drawer.classList.toggle("hidden", !open);
  if (open) {
    document.getElementById("hnQuickFillTextarea")?.focus();
  }
}

function openHaveNeedMobileQuickFill() {
  if (typeof openMobileFormPanel === "function") {
    openMobileFormPanel("hnFormPanel", "hnMobileFormToggleBtn", "Hide Swap Form");
  }
  toggleHaveNeedQuickFill(true);
  const drawer = document.getElementById("hnQuickFillDrawer");
  if (drawer) {
    setTimeout(() => {
      drawer.scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById("hnQuickFillTextarea")?.focus();
    }, 60);
  }
}

async function runHaveNeedQuickFill() {
  const ta = document.getElementById("hnQuickFillTextarea");
  const btn = document.getElementById("hnQuickFillRunBtn");
  const raw = (ta?.value || "").trim();
  if (raw.length < 4) {
    showToast("Paste your Have / Need text first!", true);
    ta?.focus();
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Parsing...";
  }
  try {
    await ensureCoursesCatalogLoaded();
    const res = await apiFetch("/api/have-need/parse-text", {
      method: "POST",
      body: JSON.stringify({ text: raw }),
    });
    if (res && res.ok) {
      state.hnHaveItems = Array.isArray(res.have_items) ? res.have_items : [];
      state.hnNeedItems = Array.isArray(res.need_items) ? res.need_items : [];
      state.hnNeedCriteria = Object.assign(_emptyHnCriteria(), res.need_criteria || {});
      state.hnScheduleDrawerOpen = Boolean(
        state.hnNeedCriteria.days_pattern !== "any" ||
        state.hnNeedCriteria.time_from ||
        state.hnNeedCriteria.time_to
      );
      if (res.notes) {
        const notesEl = document.getElementById("hnNotes");
        if (notesEl && !notesEl.value.trim()) notesEl.value = res.notes;
      }
      renderHaveNeedBuilderState();
      toggleHaveNeedQuickFill(false);
      showToast("✨ Auto-filled Have & Need from your text! Review and publish.");
    }
  } catch (err) {
    showToast(err.message || "Could not parse text.", true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "✨ Auto-Fill Form";
    }
  }
}

/* --------------------------------------------------------------------------
   Multi-Chip Course / Any-Section / Custom-Text Picker
   -------------------------------------------------------------------------- */

function _getHnItemsArray(kind) {
  return kind === "have" ? state.hnHaveItems : state.hnNeedItems;
}

function _syncHnInlineAddBtn(kind, rawVal) {
  const btn = document.getElementById(`${kind}CustomAddBtn`);
  if (!btn) return;
  const show = String(rawVal || "").trim().length >= 2;
  btn.classList.toggle("hidden", !show);
}

function closeCourseDropdown(kind) {
  document.getElementById(`${kind}CourseDropdown`)?.classList.remove("open");
}

function openCourseDropdown(kind) {
  const other = kind === "have" ? "need" : "have";
  closeCourseDropdown(other);

  const inp = document.getElementById(`${kind}CourseSearch`);
  if (window.innerWidth <= 768 && inp) {
    const wrap = inp.closest(".course-picker-wrapper");
    if (wrap) {
      setTimeout(() => {
        const rect = wrap.getBoundingClientRect();
        if (rect.top > 180 || rect.top < 70) {
          wrap.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }, 90);
    }
  }

  ensureCoursesCatalogLoaded().then(() => {
    const curInp = document.getElementById(`${kind}CourseSearch`);
    filterCourseDropdown(kind, curInp ? curInp.value : "");
  });
}

function filterCourseDropdown(kind, query) {
  const dropdown = document.getElementById(`${kind}CourseDropdown`);
  if (!dropdown) return;

  const rawQ = (query || "").trim();
  _syncHnInlineAddBtn(kind, rawQ);
  const q = rawQ.toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const catalog = state.courses || [];

  let matches = catalog;
  if (tokens.length > 0) {
    matches = catalog.filter((c) => {
      const hay = `${c.course_code} ${c.section} ${c.course_title} ${c.instructor || ""} ${c.schedule_times || ""}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }
  matches = matches.slice(0, 35);

  const parts = [];

  if (window.innerWidth <= 768) {
    parts.push(`
      <div class="hn-dropdown-mobile-bar">
        <span>${rawQ ? `${matches.length} section match${matches.length === 1 ? "" : "es"}` : "Tap a course or type custom text"}</span>
        <button type="button" class="hn-dropdown-close-btn" onclick="closeCourseDropdown('${kind}')">Done &times;</button>
      </div>
    `);
  }

  // Put custom text option right near top when few/no catalog matches so mobile users don't scroll 35 rows
  const customOptionHtml =
    rawQ.length >= 2
      ? `
      <div class="course-option hn-custom-text-option" onclick="addHaveNeedCustomTextChip('${kind}', '${encodeJsAttr(rawQ)}')">
        <div class="course-option-top">
          <span>+ Add custom text: <strong>"${escapeHtml(rawQ)}"</strong></span>
          <span class="hn-opt-tag">Free Text</span>
        </div>
      </div>
    `
      : "";

  if (customOptionHtml && matches.length <= 4) {
    parts.push(customOptionHtml);
  }

  // Group distinct course codes for quick "Any Section of CODE" option when searching
  if (tokens.length > 0 && matches.length > 1) {
    const seenCodes = new Set();
    for (const c of matches) {
      const codeUp = String(c.course_code || "").toUpperCase();
      if (!codeUp || seenCodes.has(codeUp)) continue;
      seenCodes.add(codeUp);
      const countForCode = catalog.filter((x) => String(x.course_code || "").toUpperCase() === codeUp).length;
      if (countForCode > 1 && seenCodes.size <= 3) {
        parts.push(`
          <div class="course-option hn-any-sec-option" onclick="addHaveNeedAnySectionCourse('${kind}', '${encodeJsAttr(codeUp)}')">
            <div class="course-option-top">
              <span><strong style="color:var(--neon-blue-bright);">${escapeHtml(codeUp)}</strong> — Any Section (${countForCode} sections)</span>
              <span class="hn-opt-tag">Any Section</span>
            </div>
            <div class="course-option-sub">${escapeHtml(c.course_title)}</div>
          </div>
        `);
      }
    }
  }

  for (const c of matches) {
    parts.push(`
      <div class="course-option" onclick="addHaveNeedCourseSection('${kind}', ${Number(c.id)})">
        <div class="course-option-top">
          <span><strong>${escapeHtml(c.course_code)}</strong> [Sec ${escapeHtml(c.section)}] — ${escapeHtml(c.course_title)}</span>
        </div>
        <div class="course-option-sub">
          ${escapeHtml(c.instructor || "TBA")} &bull; ${escapeHtml(formatScheduleTimes(c.schedule_times))}
        </div>
      </div>
    `);
  }

  if (customOptionHtml && matches.length > 4) {
    parts.push(customOptionHtml);
  }

  if (parts.length === 0 || (window.innerWidth <= 768 && parts.length === 1)) {
    parts.push(`<div class="course-option" style="cursor:default; color:var(--text-secondary);">Type a course name, code, professor, or custom text...</div>`);
  }
  dropdown.innerHTML = parts.join("");
  dropdown.classList.add("open");
}

function commitHaveNeedTypedInput(kind) {
  const inp = document.getElementById(`${kind}CourseSearch`);
  const val = (inp?.value || "").trim();
  if (val.length < 2) return;

  const compactCode = val.replace(/[\s-]+/g, "").toUpperCase();
  const exactCodeMatches = (state.courses || []).filter(
    (c) => String(c.course_code || "").toUpperCase() === compactCode
  );
  if (exactCodeMatches.length === 1) {
    addHaveNeedCourseSection(kind, exactCodeMatches[0].id);
    return;
  }
  if (exactCodeMatches.length > 1) {
    addHaveNeedAnySectionCourse(kind, compactCode);
    return;
  }
  addHaveNeedCustomTextChip(kind, val);
}

function handleHaveNeedInputKeydown(event, kind) {
  if (event.key === "Enter") {
    const val = (event.target?.value || "").trim();
    if (val.length >= 2) {
      event.preventDefault();
      commitHaveNeedTypedInput(kind);
    }
  }
}

function addHaveNeedCourseSection(kind, courseId) {
  const c = (state.courses || []).find((x) => Number(x.id) === Number(courseId));
  if (!c) return;
  const arr = _getHnItemsArray(kind);
  if (arr.length >= 6) {
    showToast("You can add up to 6 items here.", true);
    return;
  }
  if (arr.some((it) => it.kind === "section" && Number(it.course_id) === Number(c.id))) {
    _clearHnPickerInput(kind);
    return;
  }
  arr.push({
    kind: "section",
    course_id: c.id,
    course_code: c.course_code,
    section: c.section,
    title: c.course_title,
    instructor: c.instructor || "TBA",
    schedule_times: c.schedule_times || "TBD",
    label: `${c.course_code} [Sec ${c.section}] — ${c.course_title}`,
  });
  _clearHnPickerInput(kind);
  renderHaveNeedBuilderState();
}

function addHaveNeedAnySectionCourse(kind, courseCode) {
  const codeUp = String(courseCode || "").toUpperCase();
  const sample = (state.courses || []).find((x) => String(x.course_code || "").toUpperCase() === codeUp);
  const arr = _getHnItemsArray(kind);
  if (arr.length >= 6) {
    showToast("You can add up to 6 items here.", true);
    return;
  }
  if (arr.some((it) => it.kind === "course_any" && String(it.course_code || "").toUpperCase() === codeUp)) {
    _clearHnPickerInput(kind);
    return;
  }
  arr.push({
    kind: "course_any",
    course_id: null,
    course_code: codeUp,
    section: "Any",
    title: sample ? sample.course_title : codeUp,
    instructor: "",
    schedule_times: "",
    label: `${codeUp} (Any Section) — ${sample ? sample.course_title : codeUp}`,
  });
  _clearHnPickerInput(kind);
  renderHaveNeedBuilderState();
}

function addHaveNeedCustomTextChip(kind, textVal) {
  const clean = String(textVal || "").trim().slice(0, 120);
  if (clean.length < 2) return;
  const arr = _getHnItemsArray(kind);
  if (arr.length >= 6) {
    showToast("You can add up to 6 items here.", true);
    return;
  }
  if (arr.some((it) => String(it.label || it.title || "").toLowerCase() === clean.toLowerCase())) {
    _clearHnPickerInput(kind);
    return;
  }
  arr.push({
    kind: "custom",
    course_id: null,
    course_code: "",
    section: "",
    title: clean,
    instructor: "",
    schedule_times: "",
    label: clean,
  });
  _clearHnPickerInput(kind);
  renderHaveNeedBuilderState();
}

function removeHaveNeedItemChip(kind, index) {
  const arr = _getHnItemsArray(kind);
  if (index >= 0 && index < arr.length) {
    arr.splice(index, 1);
    renderHaveNeedBuilderState();
  }
}

function _clearHnPickerInput(kind) {
  const inp = document.getElementById(`${kind}CourseSearch`);
  if (inp) inp.value = "";
  _syncHnInlineAddBtn(kind, "");
  document.getElementById(`${kind}CourseDropdown`)?.classList.remove("open");
}

/* --------------------------------------------------------------------------
   Criteria Toggles (Suggestions, Any GenEd, Day/Time Window, Free Giveaway)
   -------------------------------------------------------------------------- */

function toggleHaveNeedCriteriaFlag(flagKey) {
  const c = state.hnNeedCriteria;
  if (flagKey === "is_giveaway") {
    c.is_giveaway = !c.is_giveaway;
    if (c.is_giveaway) {
      c.open_to_suggestions = false;
      c.any_gened = false;
    }
  } else {
    c[flagKey] = !c[flagKey];
    if (c[flagKey]) c.is_giveaway = false;
  }
  renderHaveNeedBuilderState();
}

function toggleHaveNeedScheduleFilterDrawer() {
  if (state.hnNeedCriteria.is_giveaway) {
    state.hnNeedCriteria.is_giveaway = false;
  }
  state.hnScheduleDrawerOpen = !state.hnScheduleDrawerOpen;
  renderHaveNeedBuilderState();
}

function toggleHaveNeedGenedArea(areaCode) {
  const areas = state.hnNeedCriteria.gened_areas || [];
  const idx = areas.indexOf(areaCode);
  if (idx >= 0) areas.splice(idx, 1);
  else areas.push(areaCode);
  state.hnNeedCriteria.gened_areas = areas;
  renderHaveNeedBuilderState();
}

function setHaveNeedGenedLevel(lvl) {
  state.hnNeedCriteria.gened_level = lvl;
  renderHaveNeedBuilderState();
}

function setHaveNeedDaysPattern(pat) {
  state.hnNeedCriteria.days_pattern = pat;
  renderHaveNeedBuilderState();
}

function syncHaveNeedTimeInputs() {
  state.hnNeedCriteria.time_from = (document.getElementById("hnTimeFromInput")?.value || "").trim();
  state.hnNeedCriteria.time_to = (document.getElementById("hnTimeToInput")?.value || "").trim();
  renderHaveNeedBuilderState();
}

function clearHaveNeedTimeWindow() {
  state.hnNeedCriteria.time_from = "";
  state.hnNeedCriteria.time_to = "";
  state.hnNeedCriteria.days_pattern = "any";
  const tf = document.getElementById("hnTimeFromInput");
  const tt = document.getElementById("hnTimeToInput");
  if (tf) tf.value = "";
  if (tt) tt.value = "";
  renderHaveNeedBuilderState();
}

function renderHaveNeedBuilderState() {
  syncHaveNeedFormAuthMode();

  const renderChips = (kind, arr) => {
    const box = document.getElementById(`${kind}SelectedContainer`);
    if (!box) return;
    if (!arr.length) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = arr
      .map((it, idx) => {
        let mainHtml = "";
        let subHtml = "";
        if (it.kind === "section") {
          mainHtml = `<span style="color:var(--neon-blue-bright);">${escapeHtml(it.course_code)}</span> [Sec ${escapeHtml(it.section)}] — ${escapeHtml(it.title)}`;
          subHtml = `${escapeHtml(it.instructor || "TBA")} &bull; ${escapeHtml(formatScheduleTimes(it.schedule_times || "TBD"))}`;
        } else if (it.kind === "course_any") {
          mainHtml = `<span style="color:var(--neon-blue-bright);">${escapeHtml(it.course_code)}</span> (Any Section${it.instructor ? " • " + escapeHtml(it.instructor) : ""}) — ${escapeHtml(it.title)}`;
        } else {
          mainHtml = `${escapeHtml(it.label || it.title)}`;
          subHtml = "Custom / Free-Text";
        }
        return `
          <div class="selected-course-chip hn-v2-chip">
            <div style="min-width:0; flex:1;">
              <div class="hn-v2-chip-title">${mainHtml}</div>
              ${subHtml ? `<div class="hn-v2-chip-sub">${subHtml}</div>` : ""}
            </div>
            <button type="button" class="sched-icon-btn btn-remove" onclick="removeHaveNeedItemChip('${kind}', ${idx})" aria-label="Remove">&times;</button>
          </div>
        `;
      })
      .join("");
  };

  renderChips("have", state.hnHaveItems);
  renderChips("need", state.hnNeedItems);

  const c = state.hnNeedCriteria;
  const hasSched = c.days_pattern !== "any" || Boolean(c.time_from) || Boolean(c.time_to);

  document.getElementById("hnModeSuggestionsBtn")?.classList.toggle("active", Boolean(c.open_to_suggestions));
  document.getElementById("hnModeGenedBtn")?.classList.toggle("active", Boolean(c.any_gened));
  document.getElementById("hnModeGiveawayBtn")?.classList.toggle("active", Boolean(c.is_giveaway));
  document.getElementById("hnModeScheduleBtn")?.classList.toggle("active", Boolean(state.hnScheduleDrawerOpen || hasSched));

  document.getElementById("hnGenedCriteriaBox")?.classList.toggle("hidden", !c.any_gened || c.is_giveaway);
  document.getElementById("hnScheduleCriteriaBox")?.classList.toggle(
    "hidden",
    c.is_giveaway || !(state.hnScheduleDrawerOpen || hasSched)
  );
  document.getElementById("hnNeedCoursesPickerWrap")?.classList.toggle("hidden", Boolean(c.is_giveaway));

  document.querySelectorAll("#hnGenedCriteriaBox [data-ge-area]").forEach((btn) => {
    btn.classList.toggle("active", (c.gened_areas || []).includes(btn.getAttribute("data-ge-area")));
  });
  document.querySelectorAll("#hnGenedCriteriaBox [data-ge-lvl]").forEach((btn) => {
    btn.classList.toggle("active", (c.gened_level || "any") === btn.getAttribute("data-ge-lvl"));
  });
  document.querySelectorAll("#hnScheduleCriteriaBox [data-hn-days]").forEach((btn) => {
    btn.classList.toggle("active", (c.days_pattern || "any") === btn.getAttribute("data-hn-days"));
  });

  const tf = document.getElementById("hnTimeFromInput");
  const tt = document.getElementById("hnTimeToInput");
  if (tf && tf.value !== (c.time_from || "")) tf.value = c.time_from || "";
  if (tt && tt.value !== (c.time_to || "")) tt.value = c.time_to || "";
}

/* --------------------------------------------------------------------------
   Anonymous Toggle Helper (Supports Both Signed-In & Guest Users!)
   -------------------------------------------------------------------------- */

function handleHaveNeedAnonymousToggle(checked) {
  syncHaveNeedFormAuthMode();
  const dmInput = document.getElementById("hnContactDm");
  if (checked) {
    if (dmInput) {
      const cur = (dmInput.value || "").trim();
      if (cur && !isBotInviteOrInboxLink(cur)) {
        state.hnSavedNamedContactDm = cur;
      }
      if (state.user && state.hnPersistentInviteLink) {
        dmInput.value = state.hnPersistentInviteLink;
      } else if (!isBotInviteOrInboxLink(cur)) {
        dmInput.value = "";
      }
    }
    if (state.user) {
      ensureHaveNeedPersistentInviteLoaded(false).then((lnk) => {
        if (lnk && dmInput && !dmInput.value.trim()) dmInput.value = lnk;
        renderHaveNeedAnonInviteHelper(true);
      });
      startHaveNeedInviteWatcher();
    }
  } else {
    stopHaveNeedInviteWatcher();
    if (dmInput && isBotInviteOrInboxLink(dmInput.value)) {
      dmInput.value = state.hnSavedNamedContactDm || "";
    }
  }
  renderHaveNeedAnonInviteHelper(Boolean(checked));
}

function renderHaveNeedAnonInviteHelper(isAnon) {
  const helper = document.getElementById("hnAnonInviteHelper");
  const toggleLabel = document.getElementById("hnAnonToggleLabel");
  const dmLabel = document.getElementById("hnContactDmLabel");
  const dmHint = document.getElementById("hnContactDmHint");
  const dmInput = document.getElementById("hnContactDm");

  if (toggleLabel) toggleLabel.classList.toggle("active", Boolean(isAnon));
  if (dmLabel) {
    dmLabel.textContent = isAnon
      ? "Anonymous Contact (/invite Link from @aua_anonymous_bot)"
      : "Telegram DM / Contact Method";
  }
  if (dmInput) {
    dmInput.placeholder = isAnon
      ? "https://t.me/aua_anonymous_bot?start=chat_..."
      : "e.g. @your_username or t.me/your_username";
  }
  if (dmHint) {
    dmHint.textContent = isAnon
      ? "Students click this link to open an anonymous 1-on-1 chat with you inside @aua_anonymous_bot."
      : "Students who match your listing will reach you here.";
  }
  if (!helper) return;

  if (!isAnon) {
    helper.classList.add("hidden");
    helper.setAttribute("hidden", "");
    helper.innerHTML = "";
    return;
  }

  helper.classList.remove("hidden");
  helper.removeAttribute("hidden");

  if (!state.user) {
    helper.innerHTML = `
      <div class="hn-invite-helper-box">
        <div style="font-size:12.2px; color:var(--text-secondary); line-height:1.45;">
          Open <b>@aua_anonymous_bot</b>, send <code>/invite</code> (choose <b>Persistent</b>), and paste the link above — or post directly inside the bot with <code>/swap</code>!
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
          <a href="https://t.me/aua_anonymous_bot?start=swap" target="_blank" rel="noopener noreferrer" class="btn-illuminated btn-sm">
            Post Anonymously in Bot &nearr;
          </a>
        </div>
      </div>
    `;
    return;
  }

  if (state.hnPersistentInviteLink) {
    helper.innerHTML = `
      <div class="hn-invite-helper-box">
        <div style="font-size:12.2px; color:#6EE7B7; font-weight:700;">
          ♾️ Active persistent /invite link ready!
        </div>
        <div style="margin-top:6px;">
          <button type="button" class="btn-glass btn-sm" onclick="fillHaveNeedContactWithInvite('${encodeJsAttr(state.hnPersistentInviteLink)}')">
            Paste My /invite Link
          </button>
        </div>
      </div>
    `;
  } else if (state.user.is_bot_synced) {
    helper.innerHTML = `
      <div class="hn-invite-helper-box">
        <button type="button" id="hnGenerateInviteBtn" class="btn-illuminated btn-sm" onclick="generateAndFillPersistentInviteLink()">
          ♾️ Generate &amp; Auto-Fill Persistent /invite Link
        </button>
      </div>
    `;
  } else {
    helper.innerHTML = `
      <div class="hn-invite-helper-box">
        <div style="font-size:12.2px; color:var(--text-secondary);">
          Send <code>/invite</code> in <b>@aua_anonymous_bot</b> and paste your link above (or sync your bot in Anonymous &rarr; Inbox for 1-click generation).
        </div>
      </div>
    `;
  }
}

/* --------------------------------------------------------------------------
   Feed Loading, Filtering & Rich Multi-Item Card Rendering
   -------------------------------------------------------------------------- */

function onHaveNeedFeedSearchInput(val) {
  document.getElementById("hnFeedSearchClearBtn")?.classList.toggle("hidden", !String(val || "").trim());
  debouncedLoadHaveNeedPosts();
}

function clearHaveNeedFeedSearch() {
  const inp = document.getElementById("hnFeedSearch");
  if (inp) inp.value = "";
  document.getElementById("hnFeedSearchClearBtn")?.classList.add("hidden");
  loadHaveNeedPosts();
}

function debouncedLoadHaveNeedPosts() {
  if (state._hnSearchDebounce) clearTimeout(state._hnSearchDebounce);
  state._hnSearchDebounce = setTimeout(() => {
    loadHaveNeedPosts();
  }, 180);
}

function setHaveNeedCategoryFilter(catKey) {
  state.hnCategoryFilter = catKey || "all";
  document.querySelectorAll(".hn-category-chips-row [data-hn-cat]").forEach((btn) => {
    const isActive = btn.getAttribute("data-hn-cat") === state.hnCategoryFilter;
    btn.classList.toggle("active", isActive);
    if (isActive && window.innerWidth <= 768) {
      btn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  });
  loadHaveNeedPosts();
}

function setHaveNeedFilter(onlyMine) {
  const guestCsv = _getAllGuestTokensCsv();
  if (onlyMine && !state.user && !guestCsv) {
    showToast("You haven't posted any swaps from this browser yet (or sign in to view account swaps).");
  }
  state.hnOnlyMine = Boolean(onlyMine);
  document.getElementById("hnTabAll")?.classList.toggle("active", !state.hnOnlyMine);
  document.getElementById("hnTabMine")?.classList.toggle("active", state.hnOnlyMine);
  loadHaveNeedPosts();
}

async function loadHaveNeedPosts() {
  syncHaveNeedFormAuthMode();
  const rawQ = (document.getElementById("hnFeedSearch")?.value || "").trim();
  const scope = document.getElementById("hnSearchScopeSelect")?.value || "all";
  const cat = state.hnCategoryFilter || "all";

  const params = new URLSearchParams();
  if (rawQ) {
    if (scope === "have") params.set("have_q", rawQ);
    else if (scope === "need") params.set("need_q", rawQ);
    else params.set("q", rawQ);
  }
  if (cat && cat !== "all") params.set("filter", cat);
  if (state.hnOnlyMine) params.set("mine", "1");

  const guestCsv = _getAllGuestTokensCsv();
  const extraHeaders = guestCsv ? { "X-Guest-Manage-Tokens": guestCsv } : {};
  const qs = params.toString();

  try {
    const [data] = await Promise.all([
      apiFetch(`/api/have-need${qs ? `?${qs}` : ""}`, { headers: extraHeaders }),
      ensureCoursesCatalogLoaded(),
    ]);
    state.hnPosts = data.posts || [];
    if ("my_persistent_invite_link" in data) {
      state.hnPersistentInviteLink = data.my_persistent_invite_link || null;
      state.hnInviteInfoLoaded = true;
    }
    if (state.user && typeof data.is_bot_synced === "boolean") {
      state.user.is_bot_synced = data.is_bot_synced;
    }
    renderHaveNeedPosts();
    renderHaveNeedBuilderState();
  } catch (err) {
    showToast(err.message || "Failed to load listings.", true);
  }
}

function _renderHnSideItemHtml(it, accentVar) {
  const kind = it.kind || "section";
  const safeCode = it.course_code ? escapeHtml(it.course_code) : "";
  const copyCodeBtn =
    it.course_code && typeof copySchedulerCourseCode === "function"
      ? `<button type="button" class="sched-code-copy-btn" onclick="copySchedulerCourseCode('${encodeJsAttr(it.course_code)}', event)" title="Copy course code ${safeCode}"><span>${safeCode}</span><span class="sched-code-copy-icon">⧉</span></button>`
      : safeCode
      ? `<strong>${safeCode}</strong>`
      : "";

  if (kind === "section") {
    return `
      <div class="hn-v2-item-row">
        <div class="hn-v2-item-head">
          ${copyCodeBtn}
          <span class="hn-v2-sec-tag" style="color:${accentVar};">[Sec ${escapeHtml(it.section)}]</span>
        </div>
        <div class="hn-v2-item-title">${escapeHtml(it.title || "")}</div>
        <div class="hn-v2-item-meta">
          ${escapeHtml(it.instructor || "TBA")}${it.schedule_times ? ` &bull; ${escapeHtml(formatScheduleTimes(it.schedule_times))}` : ""}
        </div>
      </div>
    `;
  }
  if (kind === "course_any") {
    return `
      <div class="hn-v2-item-row">
        <div class="hn-v2-item-head">
          ${copyCodeBtn}
          <span class="hn-v2-sec-tag" style="color:${accentVar};">[Any Section${it.instructor ? " • " + escapeHtml(it.instructor) : ""}]</span>
        </div>
        <div class="hn-v2-item-title">${escapeHtml(it.title || "")}</div>
      </div>
    `;
  }
  return `
    <div class="hn-v2-item-row">
      <div class="hn-v2-item-title">${escapeHtml(it.label || it.title || "")}</div>
    </div>
  `;
}

function _renderHnNeedBoxContent(p) {
  const crit = p.need_criteria || {};
  const nItems = Array.isArray(p.need_items) ? p.need_items : [];

  if (crit.is_giveaway) {
    return `
      <div class="hn-giveaway-callout">
        <div class="hn-giveaway-title">🎁 Free Course Drop / Giveaway</div>
        <div class="hn-giveaway-sub">No course needed in return — contact to coordinate the drop time!</div>
      </div>
    `;
  }

  const pills = [];
  if (crit.any_gened) {
    const ar = (crit.gened_areas || []).join("/");
    const lv = crit.gened_level === "upper" ? " • 200-Lvl" : crit.gened_level === "lower" ? " • 100-Lvl" : "";
    pills.push(`<span class="hn-crit-badge badge-gened">🎓 Any ${ar ? escapeHtml(ar) + " " : ""}GenEd${lv}</span>`);
  }
  if (crit.open_to_suggestions) {
    pills.push(`<span class="hn-crit-badge badge-sugg">💡 Open to Suggestions</span>`);
  }
  if (crit.days_pattern && crit.days_pattern !== "any") {
    pills.push(`<span class="hn-crit-badge badge-time">📅 ${escapeHtml(crit.days_pattern.toUpperCase())}</span>`);
  }
  if (crit.time_from || crit.time_to) {
    const windowStr = crit.time_from && crit.time_to
      ? `${crit.time_from} – ${crit.time_to}`
      : crit.time_from
      ? `From ${crit.time_from}`
      : `Ends by ${crit.time_to}`;
    pills.push(`<span class="hn-crit-badge badge-time">🕒 ${escapeHtml(windowStr)}</span>`);
  }

  const pillsHtml = pills.length ? `<div class="hn-crit-badges-wrap">${pills.join("")}</div>` : "";
  const hasOpenMode = Boolean(crit.open_to_suggestions || crit.any_gened);
  const orDividerHtml =
    hasOpenMode && nItems.length > 0
      ? `<div class="hn-need-or-divider"><span>or specific course${nItems.length > 1 ? "s" : ""}</span></div>`
      : "";
  const itemsHtml = nItems.map((it) => _renderHnSideItemHtml(it, "var(--emerald)")).join("");
  return `${pillsHtml}${orDividerHtml}${itemsHtml}`;
}

async function copyHaveNeedForTelegram(postId) {
  const p = (state.hnPosts || []).find((x) => Number(x.id) === Number(postId));
  if (!p) return;
  const lines = [
    `Have: ${p.have_summary || "Course"}`,
    `Need: ${p.need_summary || "Open"}`,
  ];
  if (p.notes) lines.push(`Note: ${p.notes}`);
  lines.push(`auahub.am/#have-need`);
  const text = lines.join("\n");
  if (typeof _writeClipboardText === "function") {
    const ok = await _writeClipboardText(text);
    if (ok) showToast("Copied Telegram-ready swap post!");
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast("Copied Telegram-ready swap post!");
  } catch (_) {
    showToast("Could not access clipboard.", true);
  }
}

function _clientOfferedSatisfiesNeed(offeredItems, needItems, needCrit) {
  if (!Array.isArray(offeredItems) || !offeredItems.length || needCrit?.is_giveaway) return false;
  for (const off of offeredItems) {
    const offCid = Number(off.course_id || 0);
    const offCode = String(off.course_code || "").replace(/\s+/g, "").toUpperCase();
    const offInst = String(off.instructor || "").toLowerCase();
    for (const nd of needItems || []) {
      if (nd.kind === "section" && offCid && Number(nd.course_id) === offCid) return true;
      if (nd.kind === "course_any" && offCode && String(nd.course_code || "").replace(/\s+/g, "").toUpperCase() === offCode) {
        const reqInst = String(nd.instructor || "").trim().toLowerCase();
        if (!reqInst || offInst.includes(reqInst)) return true;
      }
    }
  }
  return false;
}

function _getClientMatchBannerLabel(cardPost, myPosts) {
  if (cardPost.is_owner || !myPosts.length) return "";
  const cHave = cardPost.have_items || [];
  const cNeed = cardPost.need_items || [];
  const cCrit = cardPost.need_criteria || {};

  for (const mine of myPosts) {
    const mHave = mine.have_items || [];
    const mNeed = mine.need_items || [];
    const mCrit = mine.need_criteria || {};

    if (cCrit.is_giveaway && _clientOfferedSatisfiesNeed(cHave, mNeed, mCrit)) {
      return "🎁 Free Drop Matches a Course You Need!";
    }
    const theyHaveWhatINeed = _clientOfferedSatisfiesNeed(cHave, mNeed, mCrit);
    const iHaveWhatTheyNeed = _clientOfferedSatisfiesNeed(mHave, cNeed, cCrit);
    if (theyHaveWhatINeed && (iHaveWhatTheyNeed || cCrit.open_to_suggestions)) {
      return "✨ Direct Match for Your Swap Listing";
    }
  }
  return "";
}

function renderHaveNeedPosts() {
  const container = document.getElementById("haveNeedList");
  if (!container) return;

  const posts = state.hnPosts || [];
  if (posts.length === 0) {
    container.innerHTML = `
      <div class="glass-card" style="text-align:center; padding:34px 20px; color:var(--text-secondary);">
        <div style="font-size:15px; font-weight:700; color:var(--text-white); margin-bottom:6px;">No matching course listings yet</div>
        <div style="font-size:13px;">Tap <b>+ Post a Swap or Giveaway</b> above — or post via <b>@aua_anonymous_bot</b> (<code>/swap</code>).</div>
      </div>
    `;
    return;
  }

  // Highlight client-side matches against current user's own active posts
  const myPosts = posts.filter((p) => p.is_owner);

  container.innerHTML = posts
    .map((p) => {
      const authorObj = p.author || { name: "AUA Student" };
      const isAnon = Boolean(p.is_anonymous || authorObj.is_anonymous);
      const isGuestPost = Boolean(authorObj.is_guest);
      const isTgSource = p.source === "telegram";
      const emailEnabled = p.notify_email !== false;
      const hItems = Array.isArray(p.have_items) && p.have_items.length
        ? p.have_items
        : p.have_course
        ? [{ kind: "section", course_id: p.have_course.id, course_code: p.have_course.course_code, section: p.have_course.section, title: p.have_course.course_title, instructor: p.have_course.instructor, schedule_times: p.have_course.schedule_times }]
        : [];

      const matchBannerLabel = _getClientMatchBannerLabel(p, myPosts);
      const matchBannerHtml = matchBannerLabel
        ? `<div class="hn-direct-match-banner">${escapeHtml(matchBannerLabel)}</div>`
        : "";

      const authorAvatarHtml = isAnon
        ? `<span class="user-avatar-circle user-avatar-md anon-mask-avatar" title="Anonymous Student"><span class="user-avatar-fallback">🎭</span></span>`
        : isGuestPost
        ? `<span class="user-avatar-circle user-avatar-md" title="${escapeHtml(authorObj.name)}"><span class="user-avatar-fallback">${escapeHtml((authorObj.name || "A").trim().charAt(0).toUpperCase())}</span></span>`
        : renderAvatarCircleHtml(authorObj, "user-avatar-md", true);

      const authorTitleHtml = isAnon
        ? `<div class="hn-card-author-title"><span class="hn-author-name hn-author-anon">Anonymous Student</span></div>`
        : isGuestPost
        ? `<div class="hn-card-author-title"><span class="hn-author-name">${escapeHtml(authorObj.name)}</span></div>`
        : `<div class="hn-card-author-title">${renderClickableUserNameHtml(authorObj, "hn-author-name")}</div>`;

      const subBadges = [
        isAnon ? `<span class="hn-meta-pill hn-meta-pill-anon">Anonymous</span>` : "",
        isTgSource ? `<span class="hn-meta-pill">via Bot</span>` : "",
        !isAnon && p.source === "web_guest" ? `<span class="hn-meta-pill">Guest</span>` : "",
        p.is_giveaway ? `<span class="hn-meta-pill hn-meta-pill-giveaway">🎁 Giveaway</span>` : "",
        p.is_owner ? `<span class="hn-meta-pill hn-meta-pill-owner">Your Listing</span>` : "",
      ].filter(Boolean).join("");

      const emailToggleHtml =
        p.is_owner && state.user && p.web_user_id === state.user.id
          ? `
            <label class="hn-card-email-pill ${emailEnabled ? "active" : ""}" title="Receive an email when another student matches this listing">
              <input type="checkbox" ${emailEnabled ? "checked" : ""} onchange="toggleHaveNeedEmailAlert(${p.id}, this.checked)" />
              <span>Email alerts</span>
            </label>
          `
          : "";

      const ownerControls = p.is_owner
        ? `
          ${emailToggleHtml}
          <button type="button" class="btn-glass hn-owner-btn" onclick="copyHaveNeedForTelegram(${p.id})" title="Copy formatted text for Telegram groups">Copy TG</button>
          <button type="button" class="btn-glass hn-owner-btn" onclick="startEditHaveNeed(${p.id})">Edit</button>
          <button type="button" class="btn-danger-glass hn-owner-btn" onclick="deleteHaveNeed(${p.id})" title="Mark as swapped &amp; remove">✓ Swapped</button>
        `
        : `
          <button type="button" class="btn-glass hn-owner-btn" onclick="copyHaveNeedForTelegram(${p.id})" title="Copy swap details">Copy</button>
        `;

      const haveRowsHtml = hItems.map((it) => _renderHnSideItemHtml(it, "var(--neon-blue-bright)")).join("");
      const needRowsHtml = _renderHnNeedBoxContent(p);

      return `
        <div class="glass-card hn-v2-card${p.is_giveaway ? " hn-card-giveaway" : ""}${matchBannerLabel ? " hn-card-matched" : ""}" id="hn-post-${p.id}" data-hn-post-id="${p.id}">
          ${matchBannerHtml}
          <div class="hn-card-author">
            ${authorAvatarHtml}
            <div class="hn-card-author-meta">
              ${authorTitleHtml}
              <div class="hn-card-author-sub">
                <span title="${escapeHtml(formatDateTime(p.created_at))}">${escapeHtml(_formatRelativeAge(p.created_at))}</span>
                ${subBadges}
              </div>
            </div>
          </div>

          <div class="hn-card-actions">
            ${formatContactLink(p.contact_dm)}
            ${ownerControls}
          </div>

          <div class="hn-exchange-row">
            <div class="hn-course-box have-box">
              <div class="hn-badge-label">📘 HAVE${hItems.length > 1 ? ` (${hItems.length} options)` : ""}</div>
              <div class="hn-v2-items-stack">${haveRowsHtml}</div>
            </div>

            <div class="hn-swap-arrow${p.is_giveaway ? " hn-swap-arrow-gift" : ""}">${p.is_giveaway ? "🎁" : "⇄"}</div>

            <div class="hn-course-box need-box">
              <div class="hn-badge-label">${p.is_giveaway ? "🎁 GIVEAWAY" : "📗 NEED"}</div>
              <div class="hn-v2-items-stack">${needRowsHtml}</div>
            </div>
          </div>

          ${
            p.notes
              ? `<div class="hn-note-bar"><b>Note:</b> ${escapeHtml(p.notes)}</div>`
              : ""
          }
        </div>
      `;
    })
    .join("");
}

/* --------------------------------------------------------------------------
   Submit, Edit & Delete (Works for Both Signed-In Accounts & Guests!)
   -------------------------------------------------------------------------- */

async function submitHaveNeedForm(e) {
  e.preventDefault();

  // Auto-commit any typed text still sitting in Have or Need input boxes!
  const leftoverHave = (document.getElementById("haveCourseSearch")?.value || "").trim();
  if (leftoverHave.length >= 2 && state.hnHaveItems.length === 0) {
    addHaveNeedCustomTextChip("have", leftoverHave);
  }
  const leftoverNeed = (document.getElementById("needCourseSearch")?.value || "").trim();
  if (leftoverNeed.length >= 2 && state.hnNeedItems.length === 0 && !state.hnNeedCriteria.is_giveaway) {
    addHaveNeedCustomTextChip("need", leftoverNeed);
  }

  if (state.hnHaveItems.length === 0) {
    showToast("Add at least one course you HAVE (search or type custom text).", true);
    document.getElementById("haveCourseSearch")?.focus();
    return;
  }

  const c = state.hnNeedCriteria;
  const hasOpenNeed = Boolean(c.is_giveaway || c.open_to_suggestions || c.any_gened);
  if (state.hnNeedItems.length === 0 && !hasOpenNeed) {
    showToast("Select what you NEED (add a course/text, or tap 'Open to Suggestions', 'Any GenEd', or 'Free Giveaway').", true);
    return;
  }

  const editingId = (document.getElementById("hnEditingPostId")?.value || "").trim();
  const contact_dm = (document.getElementById("hnContactDm")?.value || "").trim();
  const notes = (document.getElementById("hnNotes")?.value || "").trim();
  const guest_name = (document.getElementById("hnGuestNameInput")?.value || "").trim();
  const notify_email = Boolean(document.getElementById("hnNotifyEmailCheckbox")?.checked);
  const is_anonymous = Boolean(document.getElementById("hnAnonymousCheckbox")?.checked);

  if (!contact_dm) {
    showToast("Please enter a Telegram @username, /invite link, or contact method.", true);
    document.getElementById("hnContactDm")?.focus();
    return;
  }

  const payload = {
    have_items: state.hnHaveItems,
    need_items: c.is_giveaway ? [] : state.hnNeedItems,
    need_criteria: c,
    contact_dm,
    notes,
    guest_name,
    notify_email,
    is_anonymous,
  };

  if (!state.user && !editingId) {
    const turnstileToken =
      typeof _requireClientTurnstileToken === "function"
        ? _requireClientTurnstileToken("haveneed")
        : "";
    if (turnstileToken === null) return;
    payload.cf_turnstile_response = turnstileToken;
  }

  const extraHeaders = {};
  if (editingId && !state.user) {
    const tok = _getGuestTokenForPost(editingId);
    if (tok) {
      payload.manage_token = tok;
      extraHeaders["X-Manage-Token"] = tok;
    }
  }

  const submitBtn = document.getElementById("hnSubmitBtn");
  if (submitBtn) submitBtn.disabled = true;

  try {
    let resData = null;
    if (editingId) {
      resData = await apiFetch(`/api/have-need/${editingId}`, {
        method: "PUT",
        headers: extraHeaders,
        body: JSON.stringify(payload),
      });
      showToast("Your listing has been updated!");
    } else {
      resData = await apiFetch("/api/have-need", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (resData && resData.manage_token && resData.post?.id) {
        _saveGuestSwapToken(resData.post.id, resData.manage_token);
      }
      showToast(
        state.user
          ? "Course listing published!"
          : "Published as guest! You can edit or mark it swapped anytime from this browser."
      );
    }

    if (resData && Number(resData.matches_count) > 0) {
      showToast(`🎉 Matched with ${resData.matches_count} student listing(s)!`);
      if (state.user) loadNotifications();
    }
    const savedId = resData?.post?.id;
    resetHaveNeedForm();
    if (window.innerWidth <= 980 && typeof closeMobileFormPanel === "function") {
      closeMobileFormPanel("hnFormPanel", "hnMobileFormToggleBtn", "+ Post a Swap or Giveaway");
    }
    await loadHaveNeedPosts();
    if (savedId) {
      const cardEl = document.getElementById(`hn-post-${savedId}`);
      if (cardEl) {
        cardEl.classList.add("hn-card-highlighted");
        cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => cardEl.classList.remove("hn-card-highlighted"), 2600);
      }
    }
  } catch (err) {
    showToast(err.message || "Failed to publish listing.", true);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
    if (!state.user && state.turnstileSiteKey && typeof resetTurnstileWidget === "function") {
      resetTurnstileWidget("haveneed");
    }
  }
}

function startEditHaveNeed(postId) {
  const post = (state.hnPosts || []).find((p) => Number(p.id) === Number(postId));
  if (!post) return;
  openMobileFormPanel("hnFormPanel", "hnMobileFormToggleBtn", "Hide Swap Form");

  document.getElementById("hnEditingPostId").value = String(post.id);
  document.getElementById("hnFormTitle").textContent = "Edit Your Listing";
  document.getElementById("hnSubmitBtn").textContent = "Save Changes";
  document.getElementById("hnCancelEditBtn").style.display = "inline-flex";

  state.hnHaveItems = Array.isArray(post.have_items)
    ? post.have_items.map((x) => Object.assign({}, x))
    : post.have_course
    ? [{ kind: "section", course_id: post.have_course.id, course_code: post.have_course.course_code, section: post.have_course.section, title: post.have_course.course_title, instructor: post.have_course.instructor, schedule_times: post.have_course.schedule_times }]
    : [];

  state.hnNeedItems = Array.isArray(post.need_items)
    ? post.need_items.map((x) => Object.assign({}, x))
    : post.need_course
    ? [{ kind: "section", course_id: post.need_course.id, course_code: post.need_course.course_code, section: post.need_course.section, title: post.need_course.course_title, instructor: post.need_course.instructor, schedule_times: post.need_course.schedule_times }]
    : [];

  state.hnNeedCriteria = Object.assign(_emptyHnCriteria(), post.need_criteria || {});
  state.hnScheduleDrawerOpen = Boolean(
    state.hnNeedCriteria.days_pattern !== "any" ||
    state.hnNeedCriteria.time_from ||
    state.hnNeedCriteria.time_to
  );

  const isAnon = Boolean(post.is_anonymous || post.author?.is_anonymous);
  const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
  if (anonCheckbox) anonCheckbox.checked = isAnon;

  const guestNameInput = document.getElementById("hnGuestNameInput");
  if (guestNameInput && post.author?.is_guest && !isAnon) {
    guestNameInput.value = post.author.name === "AUA Student (Guest)" ? "" : (post.author.name || "");
  }

  document.getElementById("hnContactDm").value = post.contact_dm || "";
  document.getElementById("hnNotes").value = post.notes || "";
  const notifyCheckbox = document.getElementById("hnNotifyEmailCheckbox");
  if (notifyCheckbox) notifyCheckbox.checked = post.notify_email !== false;

  renderHaveNeedAnonInviteHelper(isAnon);
  renderHaveNeedBuilderState();
  const formPanel = document.getElementById("hnFormPanel");
  if (formPanel) {
    setTimeout(() => formPanel.scrollIntoView({ behavior: "smooth", block: "start" }), 40);
  } else {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function resetHaveNeedForm() {
  document.getElementById("hnEditingPostId").value = "";
  document.getElementById("hnFormTitle").textContent = "Post a Course Swap";
  document.getElementById("hnSubmitBtn").textContent = "Publish Listing";
  document.getElementById("hnCancelEditBtn").style.display = "none";

  state.hnHaveItems = [];
  state.hnNeedItems = [];
  state.hnNeedCriteria = _emptyHnCriteria();
  state.hnScheduleDrawerOpen = false;
  state.hnSavedNamedContactDm = "";

  _clearHnPickerInput("have");
  _clearHnPickerInput("need");

  const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
  if (anonCheckbox) anonCheckbox.checked = false;
  stopHaveNeedInviteWatcher();

  const dmEl = document.getElementById("hnContactDm");
  const notesEl = document.getElementById("hnNotes");
  const qfEl = document.getElementById("hnQuickFillTextarea");
  if (dmEl) dmEl.value = "";
  if (notesEl) notesEl.value = "";
  if (qfEl) qfEl.value = "";

  renderHaveNeedAnonInviteHelper(false);
  renderHaveNeedBuilderState();
}

async function deleteHaveNeed(postId) {
  if (!window.confirm("Mark this listing as swapped / remove it from the board?")) return;
  const tok = _getGuestTokenForPost(postId);
  const headers = tok ? { "X-Manage-Token": tok } : {};
  try {
    await apiFetch(`/api/have-need/${postId}`, { method: "DELETE", headers });
    _removeGuestSwapToken(postId);
    if (document.getElementById("hnEditingPostId")?.value === String(postId)) {
      resetHaveNeedForm();
    }
    showToast("Listing removed!");
    loadHaveNeedPosts();
  } catch (err) {
    showToast(err.message || "Could not remove listing.", true);
  }
}
