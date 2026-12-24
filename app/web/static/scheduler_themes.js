/* ==========================================================================
   Multi-Theme Switcher & Ultra-Optimized Winter Snowfall Engine
   ========================================================================== */
const AUAHUB_DEFAULT_THEME = "christmas";
const AUAHUB_THEME_STORAGE_KEY = "auahub_theme";
const AUAHUB_THEMES = {
  christmas: {
    label: "Winter",
    fullName: "Christmas & Winter",
    themeColor: "#050D09",
    icon: "❄",
    swatch: "#F5C451",
    snow: true,
  },
  midnight: {
    label: "Midnight",
    fullName: "Cyber Midnight",
    themeColor: "#050609",
    icon: "☾",
    swatch: "#38BDF8",
    snow: false,
  },
};

const winterSnowEngine = {
  rafId: null,
  active: false,
  canvas: null,
  ctx: null,
  width: 0,
  height: 0,
  dpr: 1,
  flakes: [],
  sprites: [],
  lastFrameTime: 0,
  resizeTimer: null,
  listenersAttached: false,
  motionMedia: null,
};

function _prefersReducedMotion() {
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (_) {
    return false;
  }
}

function _buildSnowSprites() {
  if (winterSnowEngine.sprites.length > 0) return winterSnowEngine.sprites;
  const radii = [5, 8, 11];
  const alphas = [0.62, 0.78, 0.92];
  winterSnowEngine.sprites = radii.map((r, idx) => {
    const off = document.createElement("canvas");
    const dim = r * 2;
    off.width = dim;
    off.height = dim;
    const octx = off.getContext("2d");
    if (octx) {
      const grad = octx.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, `rgba(255, 252, 245, ${alphas[idx]})`);
      grad.addColorStop(0.45, `rgba(240, 249, 255, ${(alphas[idx] * 0.55).toFixed(2)})`);
      grad.addColorStop(1, "rgba(255, 255, 255, 0)");
      octx.fillStyle = grad;
      octx.beginPath();
      octx.arc(r, r, r, 0, Math.PI * 2);
      octx.fill();
    }
    return off;
  });
  return winterSnowEngine.sprites;
}

function _computeSnowFlakeCount(w, h) {
  const areaFactor = Math.round((w * h) / 26000);
  const lowPower =
    (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
    (navigator.deviceMemory && navigator.deviceMemory <= 4);
  const maxCount = w < 640 ? 28 : w < 1024 ? 42 : 58;
  const minCount = w < 640 ? 18 : 28;
  let count = Math.max(minCount, Math.min(maxCount, areaFactor));
  if (lowPower) count = Math.max(16, Math.round(count * 0.72));
  return count;
}

function _seedSnowFlakes(count, w, h) {
  const flakes = new Array(count);
  for (let i = 0; i < count; i++) {
    const depth = Math.random(); // 0 = far/small/slow, 1 = near/larger/faster
    flakes[i] = {
      x: Math.random() * w,
      y: Math.random() * h,
      size: 3.2 + depth * 5.2,
      vy: 14 + depth * 26, // px/sec
      vx: -6 + Math.random() * 14,
      swayAmp: 6 + depth * 12,
      swayFreq: 0.45 + Math.random() * 0.65,
      phase: Math.random() * Math.PI * 2,
      opacity: 0.22 + depth * 0.48,
      spriteIdx: depth < 0.38 ? 0 : depth < 0.78 ? 1 : 2,
    };
  }
  return flakes;
}

function _resizeWinterSnowCanvas() {
  const canvas = winterSnowEngine.canvas;
  if (!canvas || !winterSnowEngine.active) return;
  const w = window.innerWidth || document.documentElement.clientWidth || 1024;
  const h = window.innerHeight || document.documentElement.clientHeight || 768;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  winterSnowEngine.width = w;
  winterSnowEngine.height = h;
  winterSnowEngine.dpr = dpr;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d", { alpha: true });
  winterSnowEngine.ctx = ctx;
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  const desired = _computeSnowFlakeCount(w, h);
  if (winterSnowEngine.flakes.length === 0 || Math.abs(winterSnowEngine.flakes.length - desired) > 8) {
    winterSnowEngine.flakes = _seedSnowFlakes(desired, w, h);
  } else {
    for (let i = 0; i < winterSnowEngine.flakes.length; i++) {
      if (winterSnowEngine.flakes[i].x > w) winterSnowEngine.flakes[i].x = Math.random() * w;
      if (winterSnowEngine.flakes[i].y > h) winterSnowEngine.flakes[i].y = Math.random() * h;
    }
  }
}

function _tickWinterSnow(now) {
  if (!winterSnowEngine.active || document.hidden) {
    winterSnowEngine.rafId = null;
    return;
  }
  winterSnowEngine.rafId = window.requestAnimationFrame(_tickWinterSnow);

  // Cap render rate to ~36 FPS (27.5ms) for silky motion with minimal CPU/GPU draw calls
  const elapsedMs = now - winterSnowEngine.lastFrameTime;
  if (elapsedMs < 27.5) return;
  const dt = Math.min(elapsedMs, 64) * 0.001;
  winterSnowEngine.lastFrameTime = now;

  const ctx = winterSnowEngine.ctx;
  if (!ctx) return;
  const w = winterSnowEngine.width;
  const h = winterSnowEngine.height;
  const flakes = winterSnowEngine.flakes;
  const sprites = winterSnowEngine.sprites;
  const tSec = now * 0.001;

  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < flakes.length; i++) {
    const f = flakes[i];
    f.y += f.vy * dt;
    f.x += (f.vx + Math.sin(tSec * f.swayFreq + f.phase) * f.swayAmp) * dt;

    if (f.y > h + f.size) {
      f.y = -f.size;
      f.x = Math.random() * w;
    } else if (f.x > w + f.size) {
      f.x = -f.size;
    } else if (f.x < -f.size) {
      f.x = w + f.size;
    }

    ctx.globalAlpha = f.opacity;
    ctx.drawImage(sprites[f.spriteIdx], f.x - f.size * 0.5, f.y - f.size * 0.5, f.size, f.size);
  }
  ctx.globalAlpha = 1;
}

function _handleSnowVisibilityChange() {
  if (!winterSnowEngine.active) return;
  if (document.hidden) {
    if (winterSnowEngine.rafId) {
      window.cancelAnimationFrame(winterSnowEngine.rafId);
      winterSnowEngine.rafId = null;
    }
  } else if (!winterSnowEngine.rafId && !_prefersReducedMotion()) {
    winterSnowEngine.lastFrameTime = performance.now();
    winterSnowEngine.rafId = window.requestAnimationFrame(_tickWinterSnow);
  }
}

function _handleSnowResize() {
  if (!winterSnowEngine.active) return;
  clearTimeout(winterSnowEngine.resizeTimer);
  winterSnowEngine.resizeTimer = setTimeout(() => {
    _resizeWinterSnowCanvas();
  }, 200);
}

function startWinterSnow() {
  if (_prefersReducedMotion()) {
    stopWinterSnow();
    return;
  }
  const canvas = document.getElementById("winterSnowCanvas");
  if (!canvas) return;
  winterSnowEngine.canvas = canvas;
  winterSnowEngine.active = true;
  _buildSnowSprites();
  _resizeWinterSnowCanvas();

  if (!winterSnowEngine.listenersAttached) {
    document.addEventListener("visibilitychange", _handleSnowVisibilityChange);
    window.addEventListener("resize", _handleSnowResize, { passive: true });
    if (window.matchMedia) {
      winterSnowEngine.motionMedia = window.matchMedia("(prefers-reduced-motion: reduce)");
      const onMotionChange = (e) => {
        if (e.matches) {
          stopWinterSnow();
        } else {
          const current = document.documentElement.getAttribute("data-theme") || AUAHUB_DEFAULT_THEME;
          if (AUAHUB_THEMES[current] && AUAHUB_THEMES[current].snow) startWinterSnow();
        }
      };
      if (winterSnowEngine.motionMedia.addEventListener) {
        winterSnowEngine.motionMedia.addEventListener("change", onMotionChange);
      }
    }
    winterSnowEngine.listenersAttached = true;
  }

  if (!document.hidden && !winterSnowEngine.rafId) {
    winterSnowEngine.lastFrameTime = performance.now();
    winterSnowEngine.rafId = window.requestAnimationFrame(_tickWinterSnow);
  }
}

function stopWinterSnow() {
  winterSnowEngine.active = false;
  if (winterSnowEngine.rafId) {
    window.cancelAnimationFrame(winterSnowEngine.rafId);
    winterSnowEngine.rafId = null;
  }
  clearTimeout(winterSnowEngine.resizeTimer);
  if (winterSnowEngine.ctx && winterSnowEngine.width && winterSnowEngine.height) {
    winterSnowEngine.ctx.clearRect(0, 0, winterSnowEngine.width, winterSnowEngine.height);
  }
  if (winterSnowEngine.canvas) {
    // Release GPU backing buffer when snow theme is not active
    winterSnowEngine.canvas.width = 0;
    winterSnowEngine.canvas.height = 0;
  }
  winterSnowEngine.flakes = [];
}

function closeThemeMenu() {
  const menu = document.getElementById("themeSwitcherMenu");
  const btn = document.getElementById("themeSwitcherBtn");
  if (menu) menu.classList.add("hidden");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function toggleThemeMenu(event) {
  if (event) event.stopPropagation();
  const menu = document.getElementById("themeSwitcherMenu");
  const btn = document.getElementById("themeSwitcherBtn");
  if (!menu || !btn) return;
  const opening = menu.classList.contains("hidden");
  if (opening) {
    menu.classList.remove("hidden");
    btn.setAttribute("aria-expanded", "true");
  } else {
    closeThemeMenu();
  }
}

function setSiteTheme(themeId, options = {}) {
  const persist = options.persist !== false;
  const resolved = AUAHUB_THEMES[themeId] ? themeId : AUAHUB_DEFAULT_THEME;
  const meta = AUAHUB_THEMES[resolved];

  document.documentElement.setAttribute("data-theme", resolved);

  const metaColor = document.getElementById("metaThemeColor") || document.querySelector('meta[name="theme-color"]');
  if (metaColor) {
    metaColor.setAttribute("content", meta.themeColor);
  }

  const iconEl = document.getElementById("themeSwitcherIcon");
  if (iconEl) iconEl.textContent = meta.icon;

  const labelEl = document.getElementById("themeSwitcherLabel");
  if (labelEl) labelEl.textContent = meta.label;

  const swatchEl = document.getElementById("themeSwitcherSwatch");
  if (swatchEl) swatchEl.style.background = meta.swatch;

  document.querySelectorAll(".theme-option-btn[data-theme-option]").forEach((btn) => {
    const isSelected = btn.getAttribute("data-theme-option") === resolved;
    btn.classList.toggle("active", isSelected);
    btn.setAttribute("aria-checked", isSelected ? "true" : "false");
  });

  if (persist) {
    try {
      localStorage.setItem(AUAHUB_THEME_STORAGE_KEY, resolved);
    } catch (_) {}
  }

  if (meta.snow) {
    startWinterSnow();
  } else {
    stopWinterSnow();
  }

  closeThemeMenu();
}

function initSiteTheme() {
  let theme = AUAHUB_DEFAULT_THEME;
  try {
    const saved = localStorage.getItem(AUAHUB_THEME_STORAGE_KEY);
    if (saved && AUAHUB_THEMES[saved]) {
      theme = saved;
    }
  } catch (_) {}

  setSiteTheme(theme, { persist: false });

  document.addEventListener("click", (e) => {
    const wrap = document.getElementById("themeSwitcherWrap");
    if (wrap && !wrap.contains(e.target)) {
      closeThemeMenu();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeThemeMenu();
    }
  });
}


/* ==========================================================================
   Course & Week Scheduler (#view-scheduler)
   - Live Jenzabar Courses Search + MWF / TTH / Weekend-Mixed Sections
   - Exact Per-Day Time Collision Detection (Red Highlight on Collisions)
   - Personal Custom Weekly Plans (Mon–Sun) + Multiple Plans (Plan A/B/C)
   - 1-Tap Click-to-Copy Course Code (Code Only for Jenzabar Fast Registration)
   - 7-Day Mon–Sun Calendar (Desktop Grid + Mobile Day/Week Switcher) + .ics Export
   ========================================================================== */

const SCHED_PLAN_KEYS = ["plan_a", "plan_b", "plan_c"];
const SCHED_PLAN_LABELS = { plan_a: "Plan A", plan_b: "Plan B", plan_c: "Plan C" };
const SCHED_DAYS_ORDER = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const SCHED_DAY_SHORT = {
  MON: "M",
  TUE: "T",
  WED: "W",
  THU: "TH",
  FRI: "F",
  SAT: "SA",
  SUN: "SU",
};
const SCHED_DAY_READABLE = {
  MON: "Mon",
  TUE: "Tue",
  WED: "Wed",
  THU: "Thu",
  FRI: "Fri",
  SAT: "Sat",
  SUN: "Sun",
};
const SCHED_DAY_ICS = {
  MON: "MO",
  TUE: "TU",
  WED: "WE",
  THU: "TH",
  FRI: "FR",
  SAT: "SA",
  SUN: "SU",
};

function _createEmptySchedulerPlans() {
  return {
    plan_a: { name: "Plan A", course_ids: [], custom_items: [] },
    plan_b: { name: "Plan B", course_ids: [], custom_items: [] },
    plan_c: { name: "Plan C", course_ids: [], custom_items: [] },
  };
}

state.schedulerSemester = "";
state.schedulerCoursesBySem = {};
state.schedulerPlans = _createEmptySchedulerPlans();
state.schedulerActivePlan = "plan_a";
state.schedulerGuestChosen = false;
state.schedulerGuestDirty = false;
state.schedulerServerLoadedForSem = "";
state.schedulerServerLoadedForUid = null;
state.schedulerSaveTimer = null;
state.schedulerSaveStatus = "saved"; // "saved" | "saving" | "guest"
state.schedulerDayFilter = "all"; // "all" | "mwf" | "tth" | "other"
state.schedulerCustomDays = new Set(["TUE", "THU"]);
state.schedulerCustomColor = "emerald";
state.schedulerMobileCalMode = "day"; // "day" | "week"
state.schedulerMobileActiveDay = "MON";
state._schedCourseMeetingsCache = new Map();

function _schedulerPlansHaveItems(plansObj) {
  if (!plansObj || typeof plansObj !== "object") return false;
  return SCHED_PLAN_KEYS.some((k) => {
    const p = plansObj[k];
    return p && ((Array.isArray(p.course_ids) && p.course_ids.length > 0) || (Array.isArray(p.custom_items) && p.custom_items.length > 0));
  });
}

function _cloneSchedulerPlans(plansObj) {
  const out = _createEmptySchedulerPlans();
  if (!plansObj || typeof plansObj !== "object") return out;
  SCHED_PLAN_KEYS.forEach((k) => {
    const src = plansObj[k];
    if (!src || typeof src !== "object") return;
    out[k] = {
      name: String(src.name || SCHED_PLAN_LABELS[k]),
      course_ids: Array.isArray(src.course_ids) ? src.course_ids.map((n) => Number(n)).filter((n) => n > 0) : [],
      custom_items: Array.isArray(src.custom_items) ? src.custom_items.map((it) => Object.assign({}, it, {
        days: Array.isArray(it.days) ? it.days.slice() : [],
      })) : [],
    };
  });
  return out;
}

/* --------------------------------------------------------------------------
   Schedule String Time & Day Parser (Handles Raw Sonis & Formatted Strings)
   -------------------------------------------------------------------------- */

function _expandScheduleDayToken(rawTok) {
  const tok = String(rawTok || "").trim().toUpperCase().replace(/\./g, "");
  if (!tok) return [];
  const compound = {
    MWF: ["MON", "WED", "FRI"],
    TTH: ["TUE", "THU"],
    TR: ["TUE", "THU"],
    MW: ["MON", "WED"],
    MF: ["MON", "FRI"],
    WF: ["WED", "FRI"],
    MTWTHF: ["MON", "TUE", "WED", "THU", "FRI"],
    "M-F": ["MON", "TUE", "WED", "THU", "FRI"],
  };
  if (compound[tok]) return compound[tok].slice();

  const single = {
    M: "MON", MON: "MON", MONDAY: "MON",
    T: "TUE", TU: "TUE", TUE: "TUE", TUES: "TUE", TUESDAY: "TUE",
    W: "WED", WED: "WED", WEDNESDAY: "WED",
    TH: "THU", THU: "THU", THUR: "THU", THURS: "THU", THURSDAY: "THU", R: "THU",
    F: "FRI", FRI: "FRI", FRIDAY: "FRI",
    SA: "SAT", SAT: "SAT", SATURDAY: "SAT", S: "SAT",
    SU: "SUN", SUN: "SUN", SUNDAY: "SUN",
  };
  if (single[tok]) return [single[tok]];

  if (tok.includes("/")) {
    const acc = [];
    tok.split("/").forEach((part) => {
      _expandScheduleDayToken(part).forEach((d) => {
        if (!acc.includes(d)) acc.push(d);
      });
    });
    return acc;
  }
  return [];
}

function _parseClockToMinutes(hourStr, minStr, ampmStr, fallbackAmPm = "") {
  let h = parseInt(hourStr, 10);
  const m = minStr ? parseInt(minStr, 10) : 0;
  if (!Number.isFinite(h) || !Number.isFinite(m) || m < 0 || m >= 60) return null;
  const mer = (ampmStr || fallbackAmPm || "").toLowerCase();
  if (mer === "am") {
    if (h === 12) h = 0;
  } else if (mer === "pm") {
    if (h < 12) h += 12;
  }
  if (h < 0 || h > 23) return null;
  return h * 60 + m;
}

function _formatMinutes12h(totalMin) {
  const clamped = Math.max(0, Math.min(1439, Math.round(totalMin)));
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const mer = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")}${mer}`;
}

function parseCourseScheduleMeetings(course) {
  if (!course) return [];
  const cacheKey = `${course.id}:${course.raw_schedule_times || ""}:${course.schedule_times || ""}`;
  if (state._schedCourseMeetingsCache.has(cacheKey)) {
    return state._schedCourseMeetingsCache.get(cacheKey);
  }

  const raw = String(course.raw_schedule_times || course.schedule_times || "").trim();
  if (!raw || /^(TBA|TBD|ARR|ARRANGED|ONLINE|N\/A)$/i.test(raw)) {
    state._schedCourseMeetingsCache.set(cacheKey, []);
    return [];
  }

  const normalizedRaw = raw.replace(
    /(\d\s*(?:am|pm)?)\s+(?=(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY|MON|TUE|TUES|WED|THU|THUR|THURS|FRI|SAT|SUN|MWF|TTH|TR|MW|MF|WF|MTWTHF)\b)/gi,
    "$1, "
  );
  const segments = normalizedRaw.split(/[;,]+/).map((s) => s.trim()).filter(Boolean);
  const meetings = [];
  let pendingDays = [];
  const timeRe = /^([A-Za-z/\s]+?)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-–—]\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i;

  for (const seg of segments) {
    const m = seg.match(timeRe);
    if (!m) {
      const onlyDays = [];
      seg.split(/[\s/]+/).forEach((tok) => {
        _expandScheduleDayToken(tok).forEach((d) => {
          if (!onlyDays.includes(d)) onlyDays.push(d);
        });
      });
      if (onlyDays.length > 0) {
        onlyDays.forEach((d) => {
          if (!pendingDays.includes(d)) pendingDays.push(d);
        });
      }
      continue;
    }

    const segDays = pendingDays.slice();
    pendingDays = [];
    m[1].trim().split(/[\s/]+/).forEach((tok) => {
      _expandScheduleDayToken(tok).forEach((d) => {
        if (!segDays.includes(d)) segDays.push(d);
      });
    });

    const endMer = (m[7] || "").toLowerCase();
    const startMer = (m[4] || endMer || "").toLowerCase();
    const startMin = _parseClockToMinutes(m[2], m[3], startMer);
    const endMin = _parseClockToMinutes(m[5], m[6], endMer || startMer);
    if (startMin === null || endMin === null || endMin <= startMin) continue;

    for (const day of segDays) {
      if (!meetings.some((x) => x.day === day && x.startMin === startMin && x.endMin === endMin)) {
        meetings.push({ day, startMin, endMin });
      }
    }
  }

  meetings.sort((a, b) => {
    const dDiff = SCHED_DAYS_ORDER.indexOf(a.day) - SCHED_DAYS_ORDER.indexOf(b.day);
    return dDiff !== 0 ? dDiff : a.startMin - b.startMin;
  });

  state._schedCourseMeetingsCache.set(cacheKey, meetings);
  return meetings;
}

function parseCustomItemMeetings(customItem) {
  if (!customItem || !Array.isArray(customItem.days)) return [];
  const sm = String(customItem.start_time || "").match(/^(\d{1,2}):(\d{2})$/);
  const em = String(customItem.end_time || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!sm || !em) return [];
  const startMin = parseInt(sm[1], 10) * 60 + parseInt(sm[2], 10);
  const endMin = parseInt(em[1], 10) * 60 + parseInt(em[2], 10);
  if (endMin <= startMin) return [];
  const days = customItem.days
    .filter((d) => SCHED_DAYS_ORDER.includes(d))
    .slice()
    .sort((a, b) => SCHED_DAYS_ORDER.indexOf(a) - SCHED_DAYS_ORDER.indexOf(b));
  return days.map((day) => ({ day, startMin, endMin }));
}

function classifyScheduleBucket(meetings) {
  if (!meetings || meetings.length === 0) return "other";
  const days = new Set(meetings.map((m) => m.day));
  let allMwf = true;
  let allTth = true;
  for (const d of days) {
    if (d !== "MON" && d !== "WED" && d !== "FRI") allMwf = false;
    if (d !== "TUE" && d !== "THU") allTth = false;
  }
  if (allMwf) return "mwf";
  if (allTth) return "tth";
  return "other";
}

function _earliestMeetingStart(meetings) {
  if (!meetings || meetings.length === 0) return 9999;
  let best = 9999;
  for (const m of meetings) {
    if (m.startMin < best) best = m.startMin;
  }
  return best;
}

function _formatCustomItemScheduleLabel(customItem) {
  const days = (customItem.days || [])
    .slice()
    .sort((a, b) => SCHED_DAYS_ORDER.indexOf(a) - SCHED_DAYS_ORDER.indexOf(b))
    .map((d) => SCHED_DAY_SHORT[d] || d)
    .join(", ");
  const meetings = parseCustomItemMeetings(customItem);
  if (!meetings.length) return days;
  return `${days} ${_formatMinutes12h(meetings[0].startMin)}-${_formatMinutes12h(meetings[0].endMin)}`;
}

/* --------------------------------------------------------------------------
   Active Semester & Unified Schedule Items + Exact Per-Day Collision Engine
   -------------------------------------------------------------------------- */

function _getActiveSchedulerCoursesCatalog() {
  const sem = state.schedulerSemester || state.semesterLabel;
  if (sem && Array.isArray(state.schedulerCoursesBySem[sem])) {
    return state.schedulerCoursesBySem[sem];
  }
  return state.courses || [];
}

function _getActiveSchedulerPlanObj() {
  const key = SCHED_PLAN_KEYS.includes(state.schedulerActivePlan) ? state.schedulerActivePlan : "plan_a";
  if (!state.schedulerPlans[key]) {
    state.schedulerPlans[key] = { name: SCHED_PLAN_LABELS[key], course_ids: [], custom_items: [] };
  }
  return state.schedulerPlans[key];
}

function buildActivePlanAnalyzedModel() {
  const plan = _getActiveSchedulerPlanObj();
  const catalog = _getActiveSchedulerCoursesCatalog();
  const courseMap = new Map(catalog.map((c) => [Number(c.id), c]));

  const items = [];
  for (const rawCid of plan.course_ids || []) {
    const cid = Number(rawCid);
    const course = courseMap.get(cid);
    if (!course) continue;
    const meetings = parseCourseScheduleMeetings(course);
    const cr = parseFloat(course.credits);
    items.push({
      uid: `course:${course.id}`,
      kind: "course",
      courseId: course.id,
      code: course.course_code,
      section: course.section,
      credits: Number.isFinite(cr) ? cr : 0,
      creditsRaw: course.credits || "0",
      title: course.course_title,
      instructor: course.instructor || "TBA",
      location: course.location || "",
      seatsTaken: course.seats_taken ?? null,
      seatsTotal: course.seats_total ?? null,
      seatsAvailable: course.seats_available ?? null,
      seatsWaiting: course.seats_waiting ?? null,
      isFull: Boolean(course.is_full),
      timeLabel: course.schedule_times || "TBD",
      meetings,
      bucket: classifyScheduleBucket(meetings),
      sortMin: _earliestMeetingStart(meetings),
      conflicts: [],
    });
  }

  for (const cust of plan.custom_items || []) {
    const meetings = parseCustomItemMeetings(cust);
    items.push({
      uid: `custom:${cust.id}`,
      kind: "custom",
      customId: cust.id,
      title: cust.title,
      location: cust.location || "",
      color: cust.color || "emerald",
      timeLabel: _formatCustomItemScheduleLabel(cust),
      rawCustom: cust,
      meetings,
      bucket: classifyScheduleBucket(meetings),
      sortMin: _earliestMeetingStart(meetings),
      conflicts: [],
    });
  }

  // Exact day + minute-interval overlap check across all scheduled items
  let conflictPairCount = 0;
  const conflictDays = new Set();

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      const sharedDays = [];
      let overlapWindow = "";
      for (const ma of a.meetings) {
        for (const mb of b.meetings) {
          if (ma.day === mb.day && ma.startMin < mb.endMin && mb.startMin < ma.endMin) {
            if (!sharedDays.includes(ma.day)) sharedDays.push(ma.day);
            conflictDays.add(ma.day);
            if (!overlapWindow) {
              const ovStart = Math.max(ma.startMin, mb.startMin);
              const ovEnd = Math.min(ma.endMin, mb.endMin);
              overlapWindow = `${_formatMinutes12h(ovStart)}–${_formatMinutes12h(ovEnd)}`;
            }
          }
        }
      }
      if (sharedDays.length > 0) {
        conflictPairCount += 1;
        const dayText = sharedDays.map((d) => SCHED_DAY_READABLE[d] || d).join(", ");
        const labelA = a.kind === "course" ? `${a.code} (${a.section})` : a.title;
        const labelB = b.kind === "course" ? `${b.code} (${b.section})` : b.title;
        a.conflicts.push({ withUid: b.uid, withLabel: labelB, days: sharedDays, summary: `${labelB} on ${dayText} (${overlapWindow})` });
        b.conflicts.push({ withUid: a.uid, withLabel: labelA, days: sharedDays, summary: `${labelA} on ${dayText} (${overlapWindow})` });
      }
    }
  }

  const totalCredits = items
    .filter((it) => it.kind === "course")
    .reduce((acc, it) => acc + (it.credits || 0), 0);
  const courseCount = items.filter((it) => it.kind === "course").length;

  return {
    items,
    totalCredits: Math.round(totalCredits * 100) / 100,
    courseCount,
    conflictPairCount,
    conflictDays,
  };
}

function _findConflictsForCandidateMeetings(candidateMeetings, excludeUid = "") {
  if (!candidateMeetings || candidateMeetings.length === 0) return [];
  const analyzed = buildActivePlanAnalyzedModel();
  const hits = [];
  for (const existing of analyzed.items) {
    if (excludeUid && existing.uid === excludeUid) continue;
    const sharedDays = [];
    for (const mc of candidateMeetings) {
      for (const me of existing.meetings) {
        if (mc.day === me.day && mc.startMin < me.endMin && me.startMin < mc.endMin) {
          if (!sharedDays.includes(mc.day)) sharedDays.push(mc.day);
        }
      }
    }
    if (sharedDays.length > 0) {
      const label = existing.kind === "course" ? `${existing.code} (${existing.section})` : existing.title;
      hits.push(`${label} [${sharedDays.map((d) => SCHED_DAY_SHORT[d]).join("/")}]`);
    }
  }
  return hits;
}

/* --------------------------------------------------------------------------
   Initialization, Auth Gate & Persistent Auto-Save
   -------------------------------------------------------------------------- */

async function initSchedulerView() {
  renderSchedulerAuthGateState();

  await ensureCoursesCatalogLoaded();
  const activeSem = state.schedulerSemester || state.semesterLabel || "Upcoming Semester";
  state.schedulerSemester = activeSem;
  if (!state.schedulerCoursesBySem[activeSem] && state.semesterLabel === activeSem) {
    state.schedulerCoursesBySem[activeSem] = state.courses || [];
  }

  renderSchedulerSemesterControls();

  if (state.user) {
    if (
      state.schedulerServerLoadedForUid !== state.user.id ||
      state.schedulerServerLoadedForSem !== state.schedulerSemester
    ) {
      await loadUserSchedulerStateFromServer(state.schedulerSemester);
    }
  } else {
    state.schedulerSaveStatus = "guest";
  }

  renderSchedulerAll();
}

function renderSchedulerAuthGateState() {
  const gate = document.getElementById("schedulerAuthChoiceGate");
  const ws = document.getElementById("schedulerWorkspace");
  const guestBanner = document.getElementById("schedulerGuestBanner");
  if (!gate || !ws) return;

  if (state.user) {
    gate.classList.add("hidden");
    ws.classList.remove("hidden");
    if (guestBanner) guestBanner.classList.add("hidden");
  } else if (state.schedulerGuestChosen) {
    gate.classList.add("hidden");
    ws.classList.remove("hidden");
    if (guestBanner) guestBanner.classList.remove("hidden");
  } else {
    gate.classList.remove("hidden");
    ws.classList.add("hidden");
    if (guestBanner) guestBanner.classList.add("hidden");
  }
}

function enterSchedulerGuestMode() {
  state.schedulerGuestChosen = true;
  state.schedulerSaveStatus = "guest";
  renderSchedulerAuthGateState();
  renderSchedulerAll();
}

function clearLocalSchedulerState() {
  if (state.schedulerSaveTimer) {
    clearTimeout(state.schedulerSaveTimer);
    state.schedulerSaveTimer = null;
  }
  state.schedulerPlans = _createEmptySchedulerPlans();
  state.schedulerActivePlan = "plan_a";
  state.schedulerGuestChosen = false;
  state.schedulerGuestDirty = false;
  state.schedulerServerLoadedForSem = "";
  state.schedulerServerLoadedForUid = null;
  state.schedulerSaveStatus = "saved";
  renderSchedulerAuthGateState();
}

async function handleSchedulerAuthTransition() {
  if (!state.user) return;
  const hadGuestDraft = state.schedulerGuestChosen && state.schedulerGuestDirty && _schedulerPlansHaveItems(state.schedulerPlans);
  const guestDraftCopy = hadGuestDraft ? _cloneSchedulerPlans(state.schedulerPlans) : null;
  const guestActivePlan = state.schedulerActivePlan;

  const targetSem = state.schedulerSemester || state.semesterLabel || "";
  if (hadGuestDraft || state.activeView === "scheduler") {
    await ensureCoursesCatalogLoaded();
    const sem = targetSem || state.semesterLabel || "Upcoming Semester";
    state.schedulerSemester = sem;
    await loadUserSchedulerStateFromServer(sem, guestDraftCopy, guestActivePlan);
    state.schedulerGuestChosen = false;
    state.schedulerGuestDirty = false;
    if (state.activeView === "scheduler") {
      renderSchedulerAuthGateState();
      renderSchedulerAll();
    }
  }
}

async function loadUserSchedulerStateFromServer(semesterLabel, guestDraftToMerge = null, guestActivePlan = "plan_a") {
  if (!state.user) return;
  try {
    const res = await apiFetch(`/api/scheduler/state?semester=${encodeURIComponent(semesterLabel)}`);
    if (res && res.ok) {
      if (Array.isArray(res.available_semesters) && res.available_semesters.length) {
        state.availableSemesters = res.available_semesters;
      }
      const serverPlans = _cloneSchedulerPlans(res.plans);
      const serverHasItems = _schedulerPlansHaveItems(serverPlans);

      if (guestDraftToMerge && _schedulerPlansHaveItems(guestDraftToMerge)) {
        if (!serverHasItems) {
          state.schedulerPlans = guestDraftToMerge;
          state.schedulerActivePlan = SCHED_PLAN_KEYS.includes(guestActivePlan) ? guestActivePlan : "plan_a";
          state.schedulerServerLoadedForUid = state.user.id;
          state.schedulerServerLoadedForSem = res.semester || semesterLabel;
          await persistSchedulerStateToServer(true);
          showToast("Saved your draft schedule to your AUA Hub account!");
          return;
        }
        // Server already has plans: place guest draft into first empty plan slot if available
        const emptySlot = SCHED_PLAN_KEYS.find(
          (k) => serverPlans[k].course_ids.length === 0 && serverPlans[k].custom_items.length === 0
        );
        const guestPrimary = guestDraftToMerge[guestActivePlan] || guestDraftToMerge.plan_a;
        if (emptySlot && guestPrimary && (guestPrimary.course_ids.length || guestPrimary.custom_items.length)) {
          serverPlans[emptySlot].course_ids = guestPrimary.course_ids.slice();
          serverPlans[emptySlot].custom_items = guestPrimary.custom_items.slice();
          state.schedulerPlans = serverPlans;
          state.schedulerActivePlan = emptySlot;
          state.schedulerServerLoadedForUid = state.user.id;
          state.schedulerServerLoadedForSem = res.semester || semesterLabel;
          await persistSchedulerStateToServer(true);
          showToast(`Imported your guest draft into ${SCHED_PLAN_LABELS[emptySlot]}!`);
          return;
        }
      }

      state.schedulerPlans = serverPlans;
      state.schedulerActivePlan = SCHED_PLAN_KEYS.includes(res.active_plan_key) ? res.active_plan_key : "plan_a";
      state.schedulerServerLoadedForUid = state.user.id;
      state.schedulerServerLoadedForSem = res.semester || semesterLabel;
      state.schedulerSaveStatus = "saved";
    }
  } catch (err) {
    if (state.activeView === "scheduler") {
      showToast(err.message || "Could not load saved schedule.", true);
    }
  }
}

function scheduleSchedulerAutoSave() {
  if (!state.user) {
    state.schedulerGuestDirty = true;
    state.schedulerSaveStatus = "guest";
    renderSchedulerSaveStatusPill();
    return;
  }

  state.schedulerSaveStatus = "saving";
  renderSchedulerSaveStatusPill();
  if (state.schedulerSaveTimer) {
    clearTimeout(state.schedulerSaveTimer);
  }
  state.schedulerSaveTimer = setTimeout(() => {
    state.schedulerSaveTimer = null;
    persistSchedulerStateToServer(false);
  }, 420);
}

async function persistSchedulerStateToServer(silent = false) {
  if (!state.user) return;
  const sem = state.schedulerSemester || state.semesterLabel || "Upcoming Semester";
  try {
    const res = await apiFetch("/api/scheduler/state", {
      method: "PUT",
      body: JSON.stringify({
        semester: sem,
        active_plan_key: state.schedulerActivePlan,
        plans: state.schedulerPlans,
      }),
    });
    if (res && res.ok) {
      state.schedulerSaveStatus = "saved";
      renderSchedulerSaveStatusPill();
    }
  } catch (err) {
    state.schedulerSaveStatus = "saving";
    renderSchedulerSaveStatusPill();
    if (!silent) {
      showToast(err.message || "Failed to save schedule changes.", true);
    }
  }
}

async function handleSchedulerSemesterChange(newSemester) {
  const sem = String(newSemester || "").trim();
  if (!sem || sem === state.schedulerSemester) return;
  state.schedulerSemester = sem;

  if (!state.schedulerCoursesBySem[sem]) {
    try {
      const data = await apiFetch(`/api/courses?limit=1500&semester=${encodeURIComponent(sem)}`);
      state.schedulerCoursesBySem[sem] = data.courses || [];
      if (Array.isArray(data.available_semesters) && data.available_semesters.length) {
        state.availableSemesters = data.available_semesters;
      }
    } catch (err) {
      showToast(err.message || "Failed to load semester courses.", true);
      return;
    }
  }

  if (state.user) {
    await loadUserSchedulerStateFromServer(sem);
  } else {
    state.schedulerPlans = _createEmptySchedulerPlans();
    state.schedulerActivePlan = "plan_a";
  }
  renderSchedulerSemesterControls();
  renderSchedulerAll();
}

/* --------------------------------------------------------------------------
   User Actions: Switch Plan, Add/Remove Courses, Add/Edit/Remove Custom Plans
   -------------------------------------------------------------------------- */

function switchSchedulerPlan(planKey) {
  if (!SCHED_PLAN_KEYS.includes(planKey) || planKey === state.schedulerActivePlan) return;
  state.schedulerActivePlan = planKey;
  resetSchedulerCustomForm();
  renderSchedulerAll();
  scheduleSchedulerAutoSave();
}

function addCourseToSchedule(courseId) {
  const cid = Number(courseId);
  if (!cid) return;
  const plan = _getActiveSchedulerPlanObj();
  if (plan.course_ids.includes(cid)) return;
  if (plan.course_ids.length >= 25) {
    showToast("Maximum of 25 courses per plan reached.", true);
    return;
  }
  plan.course_ids.push(cid);
  renderSchedulerAll();
  scheduleSchedulerAutoSave();
}

function removeCourseFromSchedule(courseId) {
  const cid = Number(courseId);
  const plan = _getActiveSchedulerPlanObj();
  const next = plan.course_ids.filter((id) => Number(id) !== cid);
  if (next.length === plan.course_ids.length) return;
  plan.course_ids = next;
  renderSchedulerAll();
  scheduleSchedulerAutoSave();
}

function toggleSchedulerCustomFormMobile() {
  const panel = document.querySelector(".sched-custom-panel");
  const btn = document.getElementById("schedCustomMobileToggleBtn");
  if (!panel) return;
  const expanded = panel.classList.toggle("mobile-expanded");
  if (btn) {
    btn.textContent = expanded ? "Hide Form" : "+ New Plan";
  }
}

function toggleSchedulerCustomDay(dayCode) {
  if (!SCHED_DAYS_ORDER.includes(dayCode)) return;
  if (state.schedulerCustomDays.has(dayCode)) {
    state.schedulerCustomDays.delete(dayCode);
  } else {
    state.schedulerCustomDays.add(dayCode);
  }
  renderSchedulerCustomFormControls();
}

function selectSchedulerCustomColor(colorKey) {
  state.schedulerCustomColor = colorKey;
  renderSchedulerCustomFormControls();
}

function renderSchedulerCustomFormControls() {
  document.querySelectorAll("#schedCustomDaysGroup .sched-day-chip").forEach((btn) => {
    const d = btn.getAttribute("data-day");
    btn.classList.toggle("active", state.schedulerCustomDays.has(d));
  });
  document.querySelectorAll("#schedCustomColorGroup .sched-color-btn").forEach((btn) => {
    const c = btn.getAttribute("data-color");
    btn.classList.toggle("active", c === state.schedulerCustomColor);
  });
}

function editSchedulerCustomItem(customId) {
  const plan = _getActiveSchedulerPlanObj();
  const item = (plan.custom_items || []).find((x) => x.id === customId);
  if (!item) return;

  const panel = document.querySelector(".sched-custom-panel");
  const mobBtn = document.getElementById("schedCustomMobileToggleBtn");
  if (panel) panel.classList.add("mobile-expanded");
  if (mobBtn) mobBtn.textContent = "Hide Form";

  document.getElementById("schedCustomEditId").value = item.id;
  document.getElementById("schedCustomTitle").value = item.title || "";
  document.getElementById("schedCustomStart").value = item.start_time || "17:00";
  document.getElementById("schedCustomEnd").value = item.end_time || "19:00";
  document.getElementById("schedCustomLocation").value = item.location || "";
  state.schedulerCustomDays = new Set(Array.isArray(item.days) ? item.days : []);
  state.schedulerCustomColor = item.color || "emerald";
  renderSchedulerCustomFormControls();

  const titleEl = document.getElementById("schedCustomPanelTitle");
  const submitBtn = document.getElementById("schedCustomSubmitBtn");
  const cancelBtn = document.getElementById("schedCustomCancelBtn");
  if (titleEl) titleEl.textContent = "Edit Personal Plan";
  if (submitBtn) submitBtn.textContent = "Save Changes";
  if (cancelBtn) cancelBtn.classList.remove("hidden");
  document.getElementById("schedCustomTitle")?.focus();
}

function resetSchedulerCustomForm() {
  const editEl = document.getElementById("schedCustomEditId");
  const titleIn = document.getElementById("schedCustomTitle");
  const locIn = document.getElementById("schedCustomLocation");
  if (editEl) editEl.value = "";
  if (titleIn) titleIn.value = "";
  if (locIn) locIn.value = "";
  state.schedulerCustomDays = new Set(["TUE", "THU"]);
  state.schedulerCustomColor = "emerald";
  renderSchedulerCustomFormControls();

  const titleEl = document.getElementById("schedCustomPanelTitle");
  const submitBtn = document.getElementById("schedCustomSubmitBtn");
  const cancelBtn = document.getElementById("schedCustomCancelBtn");
  if (titleEl) titleEl.textContent = "Add Personal Plan";
  if (submitBtn) submitBtn.textContent = "+ Add Personal Plan";
  if (cancelBtn) cancelBtn.classList.add("hidden");
}

function submitSchedulerCustomItem(e) {
  e.preventDefault();
  const title = (document.getElementById("schedCustomTitle")?.value || "").trim();
  const startTime = (document.getElementById("schedCustomStart")?.value || "").trim();
  const endTime = (document.getElementById("schedCustomEnd")?.value || "").trim();
  const location = (document.getElementById("schedCustomLocation")?.value || "").trim();
  const editId = (document.getElementById("schedCustomEditId")?.value || "").trim();

  if (!title) {
    showToast("Please enter a name for your personal plan.", true);
    return;
  }
  const days = SCHED_DAYS_ORDER.filter((d) => state.schedulerCustomDays.has(d));
  if (days.length === 0) {
    showToast("Select at least one day of the week (M–SU).", true);
    return;
  }
  const sm = startTime.match(/^(\d{1,2}):(\d{2})$/);
  const em = endTime.match(/^(\d{1,2}):(\d{2})$/);
  if (!sm || !em) {
    showToast("Please select valid start and end times.", true);
    return;
  }
  const sMin = parseInt(sm[1], 10) * 60 + parseInt(sm[2], 10);
  const eMin = parseInt(em[1], 10) * 60 + parseInt(em[2], 10);
  if (eMin <= sMin) {
    showToast("End time must be after start time.", true);
    return;
  }

  const plan = _getActiveSchedulerPlanObj();
  const normalizedStart = `${String(parseInt(sm[1], 10)).padStart(2, "0")}:${sm[2]}`;
  const normalizedEnd = `${String(parseInt(em[1], 10)).padStart(2, "0")}:${em[2]}`;

  if (editId) {
    const idx = plan.custom_items.findIndex((x) => x.id === editId);
    if (idx !== -1) {
      plan.custom_items[idx] = {
        id: editId,
        title,
        days,
        start_time: normalizedStart,
        end_time: normalizedEnd,
        location,
        color: state.schedulerCustomColor,
      };
    }
  } else {
    if (plan.custom_items.length >= 30) {
      showToast("Maximum of 30 personal plans per schedule reached.", true);
      return;
    }
    plan.custom_items.push({
      id: `cust_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      days,
      start_time: normalizedStart,
      end_time: normalizedEnd,
      location,
      color: state.schedulerCustomColor,
    });
  }

  resetSchedulerCustomForm();
  renderSchedulerAll();
  scheduleSchedulerAutoSave();
}

function removeSchedulerCustomItem(customId) {
  const plan = _getActiveSchedulerPlanObj();
  plan.custom_items = (plan.custom_items || []).filter((x) => x.id !== customId);
  const editEl = document.getElementById("schedCustomEditId");
  if (editEl && editEl.value === customId) {
    resetSchedulerCustomForm();
  }
  renderSchedulerAll();
  scheduleSchedulerAutoSave();
}

function clearActiveSchedulePlan() {
  const plan = _getActiveSchedulerPlanObj();
  if (plan.course_ids.length === 0 && plan.custom_items.length === 0) {
    showToast("This plan is already empty.");
    return;
  }
  if (!window.confirm(`Clear all courses and personal plans from ${plan.name || SCHED_PLAN_LABELS[state.schedulerActivePlan]}?`)) {
    return;
  }
  plan.course_ids = [];
  plan.custom_items = [];
  resetSchedulerCustomForm();
  renderSchedulerAll();
  scheduleSchedulerAutoSave();
}

/* --------------------------------------------------------------------------
   Fast Jenzabar Registration Copy (Copies ONLY Course Code Without Section)
   & RFC 5545 .ics Weekly Calendar Export
   -------------------------------------------------------------------------- */

async function _writeClipboardText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (_) {}
  document.body.removeChild(ta);
  return ok;
}

async function copySchedulerCourseCode(courseCode, event) {
  if (event) {
    event.stopPropagation();
    event.preventDefault();
  }
  const cleanCode = String(courseCode || "").trim();
  if (!cleanCode) return;

  const ok = await _writeClipboardText(cleanCode);
  if (ok) {
    const btn = event && event.currentTarget;
    if (btn) {
      const prevHtml = btn.innerHTML;
      btn.classList.add("copied");
      btn.textContent = `✓ ${cleanCode}`;
      setTimeout(() => {
        btn.classList.remove("copied");
        btn.innerHTML = prevHtml;
      }, 1150);
    }
    showToast(`Copied course code "${cleanCode}"`);
  } else {
    showToast("Could not access clipboard.", true);
  }
}

async function copyAllScheduledCourseCodes() {
  const analyzed = buildActivePlanAnalyzedModel();
  const codes = [];
  for (const it of analyzed.items) {
    if (it.kind === "course" && it.code) {
      const clean = String(it.code).trim();
      if (clean && !codes.includes(clean)) codes.push(clean);
    }
  }
  if (codes.length === 0) {
    showToast("Add at least one course to copy codes.", true);
    return;
  }
  const ok = await _writeClipboardText(codes.join("\n"));
  if (ok) {
    showToast(`Copied ${codes.length} course code(s): ${codes.join(", ")}`);
  } else {
    showToast("Could not copy to clipboard.", true);
  }
}

function _escapeIcsText(val) {
  return String(val || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function _formatIcsLocalDateTime(dateObj, minutesFromMidnight) {
  const y = dateObj.getFullYear();
  const mo = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  const hh = String(Math.floor(minutesFromMidnight / 60)).padStart(2, "0");
  const mm = String(minutesFromMidnight % 60).padStart(2, "0");
  return `${y}${mo}${d}T${hh}${mm}00`;
}

function _nextDateForWeekday(dayCode) {
  // JS getDay(): 0=Sun, 1=Mon, ..., 6=Sat
  const targetJsDay = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 }[dayCode] ?? 1;
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  const diff = (targetJsDay - base.getDay() + 7) % 7;
  base.setDate(base.getDate() + diff);
  return base;
}

function exportActiveScheduleIcs() {
  const analyzed = buildActivePlanAnalyzedModel();
  const timedItems = analyzed.items.filter((it) => it.meetings && it.meetings.length > 0);
  if (timedItems.length === 0) {
    showToast("Add at least one scheduled course or personal plan with set times to export.", true);
    return;
  }

  const nowStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const sem = state.schedulerSemester || state.semesterLabel || "AUA";
  const planName = SCHED_PLAN_LABELS[state.schedulerActivePlan] || "Schedule";

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AUA Hub//Course & Week Scheduler//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${_escapeIcsText(`AUA Hub — ${sem} (${planName})`)}`,
    "X-WR-TIMEZONE:Asia/Yerevan",
  ];

  for (const item of timedItems) {
    // Group meetings with identical startMin & endMin into one RRULE VEVENT
    const groups = new Map();
    for (const m of item.meetings) {
      const gKey = `${m.startMin}-${m.endMin}`;
      if (!groups.has(gKey)) groups.set(gKey, { startMin: m.startMin, endMin: m.endMin, days: [] });
      groups.get(gKey).days.push(m.day);
    }

    let gIdx = 0;
    for (const grp of groups.values()) {
      gIdx += 1;
      grp.days.sort((a, b) => SCHED_DAYS_ORDER.indexOf(a) - SCHED_DAYS_ORDER.indexOf(b));
      const firstDate = _nextDateForWeekday(grp.days[0]);
      const byDay = grp.days.map((d) => SCHED_DAY_ICS[d]).join(",");
      const summary = item.kind === "course"
        ? `${item.code} (Sec ${item.section}) — ${item.title}`
        : item.title;
      const desc = item.kind === "course"
        ? `Course Code: ${item.code}\nSection: ${item.section}\nInstructor: ${item.instructor}\nCredits: ${item.creditsRaw}\nExported from auahub.am`
        : `Personal Plan (${planName})\nExported from auahub.am`;

      lines.push(
        "BEGIN:VEVENT",
        `UID:auahub-${item.uid.replace(/[^A-Za-z0-9_-]/g, "-")}-${gIdx}@auahub.am`,
        `DTSTAMP:${nowStamp}`,
        `DTSTART;TZID=Asia/Yerevan:${_formatIcsLocalDateTime(firstDate, grp.startMin)}`,
        `DTEND;TZID=Asia/Yerevan:${_formatIcsLocalDateTime(firstDate, grp.endMin)}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${byDay};COUNT=16`,
        `SUMMARY:${_escapeIcsText(summary)}`,
        `DESCRIPTION:${_escapeIcsText(desc)}`,
      );
      if (item.location) {
        lines.push(`LOCATION:${_escapeIcsText(item.location)}`);
      }
      lines.push("END:VEVENT");
    }
  }

  lines.push("END:VCALENDAR");
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const slug = `${sem}-${planName}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  a.href = url;
  a.download = `auahub-${slug || "schedule"}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast("Downloaded .ics calendar file!");
}

/* --------------------------------------------------------------------------
   Search Filtering & Full UI Rendering
   -------------------------------------------------------------------------- */

function handleSchedulerSearchInput() {
  const input = document.getElementById("schedCourseSearchInput");
  const clearBtn = document.getElementById("schedSearchClearBtn");
  if (clearBtn && input) {
    clearBtn.classList.toggle("hidden", !input.value.trim());
  }
  renderSchedulerSearchResults();
}

function clearSchedulerSearch() {
  const input = document.getElementById("schedCourseSearchInput");
  const clearBtn = document.getElementById("schedSearchClearBtn");
  if (input) {
    input.value = "";
    input.focus();
  }
  if (clearBtn) clearBtn.classList.add("hidden");
  renderSchedulerSearchResults();
}

function setSchedulerDayFilter(filterKey) {
  state.schedulerDayFilter = filterKey;
  document.querySelectorAll(".sched-filter-chip[data-sched-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-sched-filter") === filterKey);
  });
  renderSchedulerSearchResults();
}

function setSchedulerMobileCalMode(mode) {
  state.schedulerMobileCalMode = mode === "week" ? "week" : "day";
  document.getElementById("schedCalModeDayBtn")?.classList.toggle("active", state.schedulerMobileCalMode === "day");
  document.getElementById("schedCalModeWeekBtn")?.classList.toggle("active", state.schedulerMobileCalMode === "week");
  renderSchedulerCalendar(buildActivePlanAnalyzedModel());
}

function selectSchedulerMobileDay(dayCode) {
  if (!SCHED_DAYS_ORDER.includes(dayCode)) return;
  state.schedulerMobileActiveDay = dayCode;
  renderSchedulerCalendar(buildActivePlanAnalyzedModel());
}

function renderSchedulerSemesterControls() {
  const selectEl = document.getElementById("schedSemesterSelect");
  const pillEl = document.getElementById("schedSemesterPill");
  const catalog = _getActiveSchedulerCoursesCatalog();
  const sem = state.schedulerSemester || state.semesterLabel || "Upcoming Semester";
  const sems = Array.isArray(state.availableSemesters) && state.availableSemesters.length
    ? state.availableSemesters
    : [sem];

  if (selectEl && sems.length > 1) {
    selectEl.classList.remove("hidden");
    selectEl.innerHTML = sems
      .map((s) => `<option value="${escapeHtml(s)}"${s === sem ? " selected" : ""}>${escapeHtml(s)}</option>`)
      .join("");
  } else if (selectEl) {
    selectEl.classList.add("hidden");
  }

  if (pillEl) {
    pillEl.textContent = `${sem} (${catalog.length} sections)`;
  }
}

function renderSchedulerSaveStatusPill() {
  const el = document.getElementById("schedSaveStatusPill");
  if (!el) return;
  if (!state.user && !state.schedulerGuestChosen) {
    el.classList.add("hidden");
    return;
  }
  el.classList.remove("hidden", "is-saving", "is-guest");
  if (!state.user) {
    el.classList.add("is-guest");
    el.textContent = "Guest Session";
  } else if (state.schedulerSaveStatus === "saving") {
    el.classList.add("is-saving");
    el.textContent = "Saving...";
  } else {
    el.textContent = "✓ Saved";
  }
}

function renderSchedulerAll() {
  renderSchedulerSaveStatusPill();
  renderSchedulerCustomFormControls();
  const analyzed = buildActivePlanAnalyzedModel();
  renderSchedulerHud(analyzed);
  renderSchedulerSearchResults(analyzed);
  renderSchedulerBuckets(analyzed);
  renderSchedulerCalendar(analyzed);
}

function renderSchedulerHud(analyzed) {
  const tabsEl = document.getElementById("schedPlanTabs");
  if (tabsEl) {
    tabsEl.innerHTML = SCHED_PLAN_KEYS.map((key) => {
      const p = state.schedulerPlans[key] || { course_ids: [], custom_items: [] };
      const count = (p.course_ids?.length || 0) + (p.custom_items?.length || 0);
      const isAct = key === state.schedulerActivePlan;
      return `
        <button type="button" class="sched-plan-tab${isAct ? " active" : ""}" role="tab"
          aria-selected="${isAct ? "true" : "false"}" onclick="switchSchedulerPlan('${key}')">
          <span>${escapeHtml(p.name || SCHED_PLAN_LABELS[key])}</span>
          <span class="sched-plan-count">${count}</span>
        </button>
      `;
    }).join("");
  }

  const crEl = document.getElementById("schedCreditsBadge");
  if (crEl) {
    const overload = analyzed.totalCredits > 18;
    crEl.classList.toggle("is-overload", overload);
    crEl.textContent = `${analyzed.totalCredits} Credits • ${analyzed.courseCount} Course${analyzed.courseCount === 1 ? "" : "s"}${overload ? " (Overload)" : ""}`;
  }

  const confEl = document.getElementById("schedConflictBadge");
  if (confEl) {
    if (analyzed.conflictPairCount > 0) {
      confEl.className = "sched-stat-pill sched-stat-conflict";
      confEl.textContent = `⚠ ${analyzed.conflictPairCount} Collision${analyzed.conflictPairCount === 1 ? "" : "s"}`;
    } else {
      confEl.className = "sched-stat-pill sched-stat-ok";
      confEl.textContent = "✓ Conflict-Free";
    }
  }
}

function _renderSchedulerSeatsPillHtml(seatsTaken, seatsTotal, seatsWaiting) {
  if (seatsTotal === null || seatsTotal === undefined || seatsTaken === null || seatsTaken === undefined) {
    return "";
  }
  const taken = Math.max(0, Number(seatsTaken) || 0);
  const total = Math.max(0, Number(seatsTotal) || 0);
  if (total === 0 && taken === 0) return "";
  const left = Math.max(0, total - taken);
  const wait = Math.max(0, Number(seatsWaiting) || 0);
  const isFull = total > 0 && taken >= total;
  const isLow = !isFull && total > 0 && (left <= 3 || taken / total >= 0.85);
  const stateCls = isFull ? "is-full" : isLow ? "is-low" : "is-open";
  const waitSuffix = wait > 0 ? ` • ${wait} wait` : "";
  const label = isFull
    ? `Full ${taken}/${total}${waitSuffix}`
    : `${taken}/${total} reserved • ${left} left${waitSuffix}`;
  const title = `${taken} reserved out of ${total} total seats (${left} available)${wait > 0 ? ` • ${wait} on waitlist` : ""}`;
  return `<span class="sched-seats-pill ${stateCls}" title="${escapeHtml(title)}">${escapeHtml(label)}</span>`;
}

function renderSchedulerSearchResults(precomputedAnalyzed = null) {
  const box = document.getElementById("schedSearchResults");
  if (!box) return;
  const catalog = _getActiveSchedulerCoursesCatalog();
  if (!catalog || catalog.length === 0) {
    box.innerHTML = `<div class="sched-empty-slot">Loading Jenzabar course sections...</div>`;
    return;
  }

  const analyzed = precomputedAnalyzed || buildActivePlanAnalyzedModel();
  const plan = _getActiveSchedulerPlanObj();
  const addedSet = new Set((plan.course_ids || []).map((n) => Number(n)));
  const addedCodes = new Set(
    analyzed.items.filter((it) => it.kind === "course").map((it) => String(it.code || "").toUpperCase())
  );

  const q = (document.getElementById("schedCourseSearchInput")?.value || "").trim().toLowerCase();
  const hideConflicts = !!document.getElementById("schedHideConflictsCheckbox")?.checked;
  const hideFull = !!document.getElementById("schedHideFullCheckbox")?.checked;
  const dayFilter = state.schedulerDayFilter || "all";

  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const matched = [];

  for (const c of catalog) {
    const meetings = parseCourseScheduleMeetings(c);
    const bucket = classifyScheduleBucket(meetings);
    if (dayFilter !== "all" && bucket !== dayFilter) continue;

    if (tokens.length > 0) {
      const hay = `${c.course_code} ${c.section} ${c.course_title} ${c.instructor || ""} ${c.schedule_times || ""} ${c.location || ""}`.toLowerCase();
      let ok = true;
      for (const tok of tokens) {
        if (!hay.includes(tok)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }

    const isAdded = addedSet.has(Number(c.id));
    if (hideFull && !isAdded && c.is_full) continue;
    const conflictHits = isAdded ? [] : _findConflictsForCandidateMeetings(meetings);
    if (hideConflicts && !isAdded && conflictHits.length > 0) continue;

    matched.push({ course: c, isAdded, conflictHits, bucket });
    if (matched.length >= 45) break;
  }

  if (matched.length === 0) {
    const extraHint = hideConflicts || hideFull ? " matching your active filters" : "";
    box.innerHTML = `<div class="sched-empty-slot">No matching Jenzabar sections found${extraHint}.</div>`;
    return;
  }

  box.innerHTML = matched
    .map(({ course: c, isAdded, conflictHits }) => {
      const codeUpper = String(c.course_code || "").toUpperCase();
      const sameCourseOtherSec = !isAdded && addedCodes.has(codeUpper);
      const rowCls = isAdded
        ? "sched-search-row is-added"
        : conflictHits.length > 0
        ? "sched-search-row has-conflict"
        : c.is_full
        ? "sched-search-row is-full-section"
        : "sched-search-row";
      const safeCodeJs = encodeJsAttr(c.course_code);
      const crText = c.credits ? `${escapeHtml(c.credits)} cr` : "";
      const seatsPillHtml = _renderSchedulerSeatsPillHtml(c.seats_taken, c.seats_total, c.seats_waiting);

      const warnBadge = conflictHits.length > 0
        ? `<span class="sched-search-warn">⚠ Collides with ${escapeHtml(conflictHits.join(", "))}</span>`
        : sameCourseOtherSec
        ? `<span class="sched-search-same-warn">Other section added</span>`
        : "";

      const actionBtn = isAdded
        ? `<button type="button" class="btn-danger-glass btn-sm" onclick="removeCourseFromSchedule(${Number(c.id)})">Remove</button>`
        : `<button type="button" class="${conflictHits.length > 0 || c.is_full ? "btn-glass" : "btn-illuminated"} btn-sm" onclick="addCourseToSchedule(${Number(c.id)})">+ Add</button>`;

      return `
        <div class="${rowCls}">
          <div class="sched-search-info">
            <div class="sched-search-top">
              <button type="button" class="sched-code-copy-btn"
                onclick="copySchedulerCourseCode('${safeCodeJs}', event)"
                title="Click to copy course code ${escapeHtml(c.course_code)}">
                <span>${escapeHtml(c.course_code)}</span>
                <span class="sched-code-copy-icon" aria-hidden="true">⧉</span>
              </button>
              <span class="sched-sec-pill">Sec ${escapeHtml(c.section)}</span>
              ${crText ? `<span class="sched-cr-pill">${crText}</span>` : ""}
              ${seatsPillHtml}
              ${warnBadge}
            </div>
            <div class="sched-search-title">${escapeHtml(c.course_title)}</div>
            <div class="sched-search-meta">
              <span class="sched-search-time">${escapeHtml(c.schedule_times || "TBD")}</span>
              <span>&bull; ${escapeHtml(c.instructor || "TBA")}</span>
              ${c.location ? `<span>&bull; ${escapeHtml(c.location)}</span>` : ""}
            </div>
          </div>
          <div class="sched-search-row-actions">
            ${actionBtn}
          </div>
        </div>
      `;
    })
    .join("");
}

function _renderScheduledItemCardHtml(item, options = {}) {
  const hidePlaces = Boolean(options.hidePlaces);
  const hasConflict = item.conflicts && item.conflicts.length > 0;
  const clsParts = ["sched-item-card"];
  if (item.kind === "custom") {
    clsParts.push(`custom-color-${escapeHtml(item.color || "emerald")}`);
  }
  if (hasConflict) {
    clsParts.push("is-conflict");
  }

  const conflictHtml = hasConflict
    ? item.conflicts
        .map((cf) => `<div class="sched-conflict-alert">⚠ Time collision with ${escapeHtml(cf.summary)}</div>`)
        .join("")
    : "";

  if (item.kind === "course") {
    const safeCodeJs = encodeJsAttr(item.code);
    const seatsPillHtml = hidePlaces
      ? ""
      : _renderSchedulerSeatsPillHtml(item.seatsTaken, item.seatsTotal, item.seatsWaiting);
    return `
      <div class="${clsParts.join(" ")}">
        <div class="sched-item-top">
          <div class="sched-item-badges">
            <button type="button" class="sched-code-copy-btn"
              onclick="copySchedulerCourseCode('${safeCodeJs}', event)"
              title="Click to copy ${escapeHtml(item.code)} for Jenzabar registration">
              <span>${escapeHtml(item.code)}</span>
              <span class="sched-code-copy-icon" aria-hidden="true">⧉</span>
            </button>
            <span class="sched-sec-pill">Sec ${escapeHtml(item.section)}</span>
            <span class="sched-cr-pill">${escapeHtml(String(item.creditsRaw || item.credits))} cr</span>
            ${seatsPillHtml}
          </div>
          <div class="sched-item-controls">
            <button type="button" class="sched-icon-btn btn-remove"
              onclick="removeCourseFromSchedule(${Number(item.courseId)})"
              title="Remove course from schedule" aria-label="Remove course">&times;</button>
          </div>
        </div>
        <div class="sched-item-title">${escapeHtml(item.title)}</div>
        <div class="sched-item-time-row">
          <span class="sched-time-badge">${escapeHtml(item.timeLabel)}</span>
        </div>
        <div class="sched-item-submeta">
          <span>${escapeHtml(item.instructor)}</span>
          ${!hidePlaces && item.location ? `<span>&bull; ${escapeHtml(item.location)}</span>` : ""}
        </div>
        ${conflictHtml}
      </div>
    `;
  }

  const safeCustIdJs = encodeJsAttr(item.customId);
  return `
    <div class="${clsParts.join(" ")}">
      <div class="sched-item-top">
        <div class="sched-item-badges">
          <span class="sched-custom-tag">Personal Plan</span>
          <span class="sched-time-badge">${escapeHtml(item.timeLabel)}</span>
        </div>
        <div class="sched-item-controls">
          <button type="button" class="sched-icon-btn"
            onclick="editSchedulerCustomItem('${safeCustIdJs}')"
            title="Edit personal plan" aria-label="Edit personal plan">✎</button>
          <button type="button" class="sched-icon-btn btn-remove"
            onclick="removeSchedulerCustomItem('${safeCustIdJs}')"
            title="Remove personal plan" aria-label="Remove personal plan">&times;</button>
        </div>
      </div>
      <div class="sched-item-title">${escapeHtml(item.title)}</div>
      ${!hidePlaces && item.location ? `<div class="sched-item-submeta"><span>${escapeHtml(item.location)}</span></div>` : ""}
      ${conflictHtml}
    </div>
  `;
}

function renderSchedulerBuckets(analyzed) {
  const mwfItems = analyzed.items.filter((x) => x.bucket === "mwf").sort((a, b) => a.sortMin - b.sortMin);
  const tthItems = analyzed.items.filter((x) => x.bucket === "tth").sort((a, b) => a.sortMin - b.sortMin);
  const otherItems = analyzed.items.filter((x) => x.bucket === "other").sort((a, b) => a.sortMin - b.sortMin);

  const mwfList = document.getElementById("schedListMWF");
  const tthList = document.getElementById("schedListTTH");
  const otherList = document.getElementById("schedListOther");
  const otherPanel = document.getElementById("schedOtherPanel");

  const countMWF = document.getElementById("schedCountMWF");
  const countTTH = document.getElementById("schedCountTTH");
  const countOther = document.getElementById("schedCountOther");

  if (countMWF) countMWF.textContent = `${mwfItems.length} item${mwfItems.length === 1 ? "" : "s"}`;
  if (countTTH) countTTH.textContent = `${tthItems.length} item${tthItems.length === 1 ? "" : "s"}`;
  if (countOther) countOther.textContent = `${otherItems.length} item${otherItems.length === 1 ? "" : "s"}`;

  if (mwfList) {
    mwfList.innerHTML = mwfItems.length
      ? mwfItems.map(_renderScheduledItemCardHtml).join("")
      : `<div class="sched-empty-slot">No MWF courses or plans reserved yet. Search above to add one!</div>`;
  }
  if (tthList) {
    tthList.innerHTML = tthItems.length
      ? tthItems.map(_renderScheduledItemCardHtml).join("")
      : `<div class="sched-empty-slot">No TTH courses or plans reserved yet. Search above to add one!</div>`;
  }
  if (otherPanel && otherList) {
    if (otherItems.length === 0) {
      otherPanel.classList.add("hidden");
      otherList.innerHTML = "";
    } else {
      otherPanel.classList.remove("hidden");
      otherList.innerHTML = otherItems.map(_renderScheduledItemCardHtml).join("");
    }
  }
}

/* --------------------------------------------------------------------------
   Bottom 7-Day Weekly Calendar (Mon – Sun) with Side-by-Side Collision Columns
   -------------------------------------------------------------------------- */

function _layoutOverlappingDayBlocks(dayBlocks) {
  if (!dayBlocks.length) return [];
  const sorted = dayBlocks.slice().sort((a, b) => (a.startMin - b.startMin) || (b.endMin - a.endMin));
  const positioned = [];

  let cluster = [];
  let clusterEnd = -1;

  const flushCluster = (grp) => {
    if (!grp.length) return;
    const colEnds = [];
    for (const ev of grp) {
      let placedCol = -1;
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= ev.startMin) {
          placedCol = c;
          colEnds[c] = ev.endMin;
          break;
        }
      }
      if (placedCol === -1) {
        placedCol = colEnds.length;
        colEnds.push(ev.endMin);
      }
      ev._col = placedCol;
    }
    const totalCols = Math.max(1, colEnds.length);
    for (const ev of grp) {
      ev._totalCols = totalCols;
      positioned.push(ev);
    }
  };

  for (const ev of sorted) {
    if (!cluster.length || ev.startMin < clusterEnd) {
      cluster.push(ev);
      if (ev.endMin > clusterEnd) clusterEnd = ev.endMin;
    } else {
      flushCluster(cluster);
      cluster = [ev];
      clusterEnd = ev.endMin;
    }
  }
  flushCluster(cluster);
  return positioned;
}

function renderSchedulerCalendar(precomputedAnalyzed = null) {
  const viewport = document.getElementById("schedCalendarViewport");
  const mobileTabs = document.getElementById("schedMobileDayTabs");
  if (!viewport) return;

  const analyzed = precomputedAnalyzed || buildActivePlanAnalyzedModel();
  const byDay = {};
  SCHED_DAYS_ORDER.forEach((d) => { byDay[d] = []; });

  let minMin = null;
  let maxMin = null;

  for (const item of analyzed.items) {
    const hasConflictOnDay = new Set();
    (item.conflicts || []).forEach((cf) => (cf.days || []).forEach((d) => hasConflictOnDay.add(d)));

    for (const m of item.meetings) {
      if (minMin === null || m.startMin < minMin) minMin = m.startMin;
      if (maxMin === null || m.endMin > maxMin) maxMin = m.endMin;
      byDay[m.day].push({
        item,
        day: m.day,
        startMin: m.startMin,
        endMin: m.endMin,
        isConflict: hasConflictOnDay.has(m.day),
      });
    }
  }

  let startHour = 8;
  let endHour = 18;
  if (minMin !== null && maxMin !== null) {
    startHour = Math.max(0, Math.min(8, Math.floor(minMin / 60)));
    if (Math.floor(minMin / 60) >= 10) {
      startHour = Math.max(8, Math.floor(minMin / 60) - 1);
    }
    endHour = Math.min(24, Math.max(Math.ceil(maxMin / 60) + 1, startHour + 6));
  }
  const calStartMin = startHour * 60;
  const totalHours = endHour - startHour;
  const PX_PER_HOUR = 84;
  const PX_PER_MIN = PX_PER_HOUR / 60;
  const gridHeight = totalHours * PX_PER_HOUR;

  const isMobileViewport = (window.innerWidth || document.documentElement.clientWidth || 1024) <= 768;
  const showMobileDayMode = isMobileViewport && state.schedulerMobileCalMode === "day";

  if (mobileTabs) {
    if (showMobileDayMode) {
      mobileTabs.classList.remove("hidden");
      mobileTabs.innerHTML = SCHED_DAYS_ORDER.map((d) => {
        const list = byDay[d];
        const hasConf = list.some((b) => b.isConflict);
        const isAct = d === state.schedulerMobileActiveDay;
        const ind = hasConf ? `⚠ ${list.length}` : list.length > 0 ? `${list.length}` : "—";
        return `
          <button type="button" class="sched-mob-day-btn${isAct ? " active" : ""}${hasConf ? " has-conflict" : ""}"
            onclick="selectSchedulerMobileDay('${d}')">
            <span>${SCHED_DAY_SHORT[d]}</span>
            <span class="sched-mob-day-indicator">${ind}</span>
          </button>
        `;
      }).join("");
    } else {
      mobileTabs.classList.add("hidden");
    }
  }

  if (showMobileDayMode) {
    const activeDay = SCHED_DAYS_ORDER.includes(state.schedulerMobileActiveDay)
      ? state.schedulerMobileActiveDay
      : "MON";
    const dayBlocks = byDay[activeDay].slice().sort((a, b) => a.startMin - b.startMin);
    if (!dayBlocks.length) {
      viewport.innerHTML = `<div class="sched-empty-slot">No classes or personal plans on <strong>${SCHED_DAY_READABLE[activeDay]}</strong>. Tap "Full Week" above to see all 7 days at once.</div>`;
      return;
    }
    viewport.innerHTML = `
      <div class="sched-mobile-day-timeline">
        ${dayBlocks.map((b) => _renderScheduledItemCardHtml(b.item, { hidePlaces: true })).join("")}
      </div>
    `;
    return;
  }

  // Full 7-Day (Mon–Sun) Time Grid
  let gutterLabelsHtml = "";
  let hourLinesHtml = "";
  for (let h = 0; h < totalHours; h++) {
    const hr24 = startHour + h;
    const topPx = h * PX_PER_HOUR;
    const mer = hr24 >= 12 ? "PM" : "AM";
    const hr12 = hr24 % 12 === 0 ? 12 : hr24 % 12;
    if (h > 0) {
      gutterLabelsHtml += `<div class="sched-hour-label" style="top:${topPx}px;">${hr12} ${mer}</div>`;
    } else {
      gutterLabelsHtml += `<div class="sched-hour-label" style="top:10px;">${hr12} ${mer}</div>`;
    }
    hourLinesHtml += `<div class="sched-hour-line" style="top:${topPx}px;"></div>`;
    hourLinesHtml += `<div class="sched-halfhour-line" style="top:${topPx + PX_PER_HOUR / 2}px;"></div>`;
  }

  const headerColsHtml = SCHED_DAYS_ORDER.map((d) => {
    const isWeekend = d === "SAT" || d === "SUN";
    const hasConf = byDay[d].some((b) => b.isConflict);
    return `
      <div class="sched-week-day-head${isWeekend ? " is-weekend" : ""}">
        <span>${SCHED_DAY_READABLE[d]}</span>
        ${hasConf ? `<span class="sched-day-conflict-dot" title="Time collision on ${SCHED_DAY_READABLE[d]}"></span>` : ""}
      </div>
    `;
  }).join("");

  const dayColumnsHtml = SCHED_DAYS_ORDER.map((d) => {
    const isWeekend = d === "SAT" || d === "SUN";
    const laidOut = _layoutOverlappingDayBlocks(byDay[d]);
    const blocksHtml = laidOut.map((b) => {
      const it = b.item;
      const topPx = Math.max(0, (b.startMin - calStartMin) * PX_PER_MIN);
      const heightPx = Math.max(32, (b.endMin - b.startMin) * PX_PER_MIN - 3);
      const widthPct = 100 / b._totalCols;
      const leftPct = b._col * widthPct;
      const densityCls = heightPx < 52 ? "is-tiny" : heightPx < 84 ? "is-short" : "";
      const cls = [
        "sched-cal-event",
        densityCls,
        it.kind === "custom" ? `custom-color-${escapeHtml(it.color || "emerald")}` : "",
        b.isConflict ? "is-conflict" : "",
      ].filter(Boolean).join(" ");

      const timeRange = `${_formatMinutes12h(b.startMin)}-${_formatMinutes12h(b.endMin)}`;
      const topBadgeHtml = it.kind === "course"
        ? `<button type="button" class="sched-cal-code-btn"
             onclick="copySchedulerCourseCode('${encodeJsAttr(it.code)}', event)"
             title="Click to copy ${escapeHtml(it.code)}">${escapeHtml(it.code)} <span style="opacity:0.75;">(${escapeHtml(it.section)})</span></button>`
        : `<span class="sched-cal-code-btn" style="cursor:default;">Personal</span>`;

      const removeCall = it.kind === "course"
        ? `removeCourseFromSchedule(${Number(it.courseId)})`
        : `removeSchedulerCustomItem('${encodeJsAttr(it.customId)}')`;

      return `
        <div class="${cls}"
          style="--ev-h:${heightPx.toFixed(1)}px; top:${topPx.toFixed(1)}px; height:${heightPx.toFixed(1)}px; left:calc(${leftPct.toFixed(2)}% + 2px); width:calc(${widthPct.toFixed(2)}% - 4px);"
          title="${escapeHtml(it.title)} (${escapeHtml(timeRange)})">
          <div class="sched-cal-ev-top">
            ${topBadgeHtml}
            <button type="button" class="sched-cal-remove-btn" onclick="${removeCall}" title="Remove">&times;</button>
          </div>
          <div class="sched-cal-ev-title">${escapeHtml(it.title)}</div>
          <div class="sched-cal-ev-time">${escapeHtml(timeRange)}</div>
        </div>
      `;
    }).join("");

    return `
      <div class="sched-day-column${isWeekend ? " is-weekend" : ""}" style="height:${gridHeight}px;">
        ${hourLinesHtml}
        ${blocksHtml}
      </div>
    `;
  }).join("");

  viewport.innerHTML = `
    <div class="sched-week-grid-wrap">
      <div class="sched-week-header-row">
        <div class="sched-week-corner">TIME</div>
        ${headerColsHtml}
      </div>
      <div class="sched-week-body">
        <div class="sched-time-gutter" style="height:${gridHeight}px;">
          ${gutterLabelsHtml}
        </div>
        ${dayColumnsHtml}
      </div>
    </div>
  `;
}


/* ==========================================================================
   Desktop Navbar Horizontal Scroll Controls (Wheel + Smart < / > Arrows)
   ========================================================================== */

function updateDesktopNavScrollButtons() {
  const nav = document.getElementById("mainNavTabs") || document.querySelector(".nav-tabs");
  const leftBtn = document.getElementById("navScrollLeftBtn");
  const rightBtn = document.getElementById("navScrollRightBtn");
  if (!nav || !leftBtn || !rightBtn) return;

  const isDesktop = (window.innerWidth || document.documentElement.clientWidth || 1024) > 768;
  const maxScroll = Math.max(0, nav.scrollWidth - nav.clientWidth);
  if (!isDesktop || maxScroll <= 4) {
    leftBtn.classList.add("hidden");
    rightBtn.classList.add("hidden");
    return;
  }

  leftBtn.classList.toggle("hidden", nav.scrollLeft <= 4);
  rightBtn.classList.toggle("hidden", nav.scrollLeft >= maxScroll - 4);
}

function scrollDesktopNavTabs(direction) {
  const nav = document.getElementById("mainNavTabs") || document.querySelector(".nav-tabs");
  if (!nav) return;
  const step = Math.max(160, Math.round(nav.clientWidth * 0.45));
  nav.scrollBy({ left: direction * step, behavior: "smooth" });
  setTimeout(updateDesktopNavScrollButtons, 220);
}

function initDesktopNavScrollControls() {
  const nav = document.getElementById("mainNavTabs") || document.querySelector(".nav-tabs");
  if (!nav) return;

  // Convert vertical mouse-wheel over the desktop nav strip into smooth horizontal scroll when overflowing
  nav.addEventListener(
    "wheel",
    (e) => {
      if ((window.innerWidth || 1024) <= 768) return;
      if (nav.scrollWidth <= nav.clientWidth + 4) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        nav.scrollLeft += e.deltaY;
        updateDesktopNavScrollButtons();
      }
    },
    { passive: false }
  );

  nav.addEventListener("scroll", updateDesktopNavScrollButtons, { passive: true });
  window.addEventListener("resize", updateDesktopNavScrollButtons, { passive: true });
  setTimeout(updateDesktopNavScrollButtons, 120);
  setTimeout(updateDesktopNavScrollButtons, 600);
}
