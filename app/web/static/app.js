/* ==========================================================================
   AUA Hub — Client-Side Single-Page Application Logic
   ========================================================================== */

function getCachedUser() {
  try {
    const raw = localStorage.getItem("aua_hub_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getCachedAiHistory() {
  try {
    const raw = localStorage.getItem("aua_hub_ai_history");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof item.prompt === "string" &&
        item.prompt.trim().length > 0 &&
        typeof item.answer === "string"
    );
  } catch {
    return [];
  }
}

const initialAiHistory = getCachedAiHistory();

const state = {
  user: getCachedUser(),
  token: localStorage.getItem("aua_hub_token") || null,
  activeView: "home",
  pendingRegEmail: "",
  pendingResetEmail: "",
  turnstileSiteKey: "",
  turnstileWidgetIds: {},
  turnstileTokens: {},
  _turnstileScriptPromise: null,
  // Have-Need state
  courses: [],
  semesterLabel: "Upcoming Semester",
  selectedHaveCourse: null,
  selectedNeedCourse: null,
  hnOnlyMine: false,
  hnPosts: [],
  hnPersistentInviteLink: null,
  hnSavedNamedContactDm: "",
  hnInviteInfoLoaded: false,
  // Feedbacks state
  fbType: "instructor",
  fbCatalogLoaded: false,
  fbInstructors: [],
  fbCourses: [],
  fbSelectedTarget: null,
  fbRating: 5,
  fbFilterTarget: null,
  fbItems: [],
  fbSummary: { total_reviews: 0, avg_rating: 0 },
  // Anonymous state
  anonSubtab: "posts",
  anonPostsPage: 1,
  anonPostsSearch: "",
  inboxSearch: "",
  syncCodeInfo: null,
  anonGroupsList: [],
  anonGroupsSearch: "",
  anonGroupsCategory: "all",
  anonGroupsCategories: [],
  anonGroupsCategoryCounts: {},
  anonGroupsOpenOnly: false,
  anonGroupsBotUsername: "aua_anonymous_bot",
  anonGroupsAutoRefreshTimer: null,
  // Free Rooms state
  freeRoomsPayload: null,
  selectedBuilding: "all",
  roomAvailFilter: "all",
  // Telegram Groups state
  groupsPage: 1,
  groupsList: [],
  editingGroupId: null,
  // AI Assistant state
  aiSessionId: localStorage.getItem("aua_hub_ai_session_id") || "",
  aiHistory: initialAiHistory,
  aiPromptsUsed:
    initialAiHistory.length > 0
      ? Math.max(initialAiHistory.length, Number(localStorage.getItem("aua_hub_ai_prompts_used") || 0))
      : Number(localStorage.getItem("aua_hub_ai_prompts_used") || 0),
  aiMaxPrompts: 5,
  aiIsGenerating: false,
  // Campus Chat state
  unreadSpamCount: 0,
  chatPendingMediaUrl: "",
  chatPendingMediaType: "image",
  chatPendingMediaName: "",
  chatPendingImageUrl: "",
  chatReplyTo: null,
  chatEditingMsgId: null,
  activeMenuMsgId: null,
  pendingDeleteMsgId: null,
  chatMessagesMap: new Map(),
  chatIsScrolledUp: false,
  chatUnreadSinceScroll: 0,
  chatLastReadId: 0,
  chatLastSyncedReadId: 0,
  chatUnreadDividerMsgId: null,
  chatUnreadDividerCount: 0,
  chatUserScrolledManually: false,
  chatAutoAnchorActive: false,
  chatReadSyncTimer: null,
  chatInitialAnchorTimer: null,
  homeHeroAnimatedOnce: false,
  homeHeroSettleTimer: null,
  activeEmojiCategory: "smileys",
  emojiSearchQuery: "",
  ws: null,
  deferredPwaPrompt: null,
  // Public user cache for instant hover avatar preview & profile modal
  knownUsers: {},
  // Real-time In-App Notifications
  notifications: [],
  unreadNotificationCount: 0,
  seenNotificationIds: new Set(),
  notifBaselineLoaded: false,
};

const BROWSER_NOTIF_PREF_KEY = "aua_hub_browser_notif_enabled";
const BASE_DOCUMENT_TITLE =
  (typeof document !== "undefined" && document.title) ||
  "AUA Hub — American University of Armenia Student Ecosystem";

/* --------------------------------------------------------------------------
   API Helper & Toast Notifications
   -------------------------------------------------------------------------- */

function showToast(message, isError = false) {
  const stack = document.getElementById("toastStack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = "toast-item" + (isError ? " error" : "");
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 220);
  }, 3800);
}

async function apiFetch(path, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (state.token) {
    headers["Authorization"] = `Bearer ${state.token}`;
  }
  const resp = await fetch(path, {
    ...options,
    headers,
    credentials: "same-origin",
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

function trackWebEvent(eventType, metaInfo = "") {
  try {
    apiFetch("/api/analytics/event", {
      method: "POST",
      body: JSON.stringify({
        event_type: eventType,
        meta_info: typeof metaInfo === "string" ? metaInfo.slice(0, 256) : "",
      }),
    }).catch(() => { });
  } catch (e) { }
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function encodeJsAttr(str) {
  return encodeURIComponent(String(str || "")).replace(/'/g, "%27");
}

function formatDateTime(isoStr) {
  if (!isoStr) return "";
  try {
    const d = new Date(isoStr);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return isoStr;
  }
}

/* --------------------------------------------------------------------------
   Universal User Avatar Circle, Hover Image Preview & Public Profile Modal
   -------------------------------------------------------------------------- */

function registerKnownUser(u) {
  if (!u || !u.id) return null;
  const uid = Number(u.id);
  if (!uid) return null;
  const prev = state.knownUsers[uid] || {};
  const merged = {
    id: uid,
    name: u.name || u.author_name || prev.name || "AUA Student",
    avatar_url:
      u.avatar_url !== undefined
        ? u.avatar_url
        : u.author_avatar !== undefined
          ? u.author_avatar
          : prev.avatar_url || "",
    bio:
      u.bio !== undefined
        ? u.bio
        : u.author_bio !== undefined
          ? u.author_bio
          : prev.bio || "",
    inbox_link:
      u.inbox_link !== undefined
        ? u.inbox_link
        : u.author_inbox_link !== undefined
          ? u.author_inbox_link
          : prev.inbox_link || "",
    is_bot_synced:
      u.is_bot_synced !== undefined ? Boolean(u.is_bot_synced) : Boolean(prev.is_bot_synced),
    is_alumni:
      u.is_alumni !== undefined ? Boolean(u.is_alumni) : Boolean(prev.is_alumni),
    created_at: u.created_at || prev.created_at || null,
  };
  state.knownUsers[uid] = merged;
  return merged;
}

function getUserInitial(name) {
  return ((name || "A").trim().charAt(0) || "A").toUpperCase();
}

function renderAvatarCircleHtml(userObj, sizeClass = "user-avatar-sm", interactive = true) {
  const u = registerKnownUser(userObj) || userObj || {};
  const uid = Number(u.id) || 0;
  const isDeleted = Boolean(u.is_deleted || u.name === "Deleted Account");
  const name = isDeleted ? "Deleted Account" : (u.name || "AUA Student");
  const avatarUrl = isDeleted ? "/static/bot-logo.svg" : (u.avatar_url || "").trim();
  const initial = isDeleted ? "🎭" : getUserInitial(name);

  const shouldBeInteractive = interactive && uid && !isDeleted;
  const interactiveAttrs = shouldBeInteractive
    ? `onclick="event.stopPropagation(); openUserProfileModal(${uid})" onmouseenter="showAvatarHoverPreview(event, ${uid})" onmousemove="moveAvatarHoverPreview(event)" onmouseleave="hideAvatarHoverPreview()" title="View ${escapeHtml(name)}'s profile"`
    : (isDeleted ? `title="Deleted Account"` : "");
  const interactiveClass = shouldBeInteractive ? " avatar-interactive" : (isDeleted ? " avatar-deleted" : "");

  if (avatarUrl) {
    return `<span class="user-avatar-circle ${sizeClass}${interactiveClass}" ${interactiveAttrs}><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" class="user-avatar-img" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><span class="user-avatar-fallback" style="display:none;">${escapeHtml(initial)}</span></span>`;
  }
  return `<span class="user-avatar-circle ${sizeClass}${interactiveClass}" ${interactiveAttrs}><span class="user-avatar-fallback">${escapeHtml(initial)}</span></span>`;
}

function renderClickableUserNameHtml(userObj, extraClass = "") {
  const u = registerKnownUser(userObj) || userObj || {};
  const uid = Number(u.id) || 0;
  const isDeleted = Boolean(u.is_deleted || u.name === "Deleted Account");
  const name = isDeleted ? "Deleted Account" : (u.name || "AUA Student");
  if (!uid || isDeleted) {
    return `<span class="${escapeClass(extraClass)}${isDeleted ? ' deleted-user-label' : ''}">${escapeHtml(name)}</span>`;
  }
  return `<button type="button" class="user-name-link ${escapeHtml(extraClass)}" onclick="event.stopPropagation(); openUserProfileModal(${uid})" onmouseenter="showAvatarHoverPreview(event, ${uid})" onmousemove="moveAvatarHoverPreview(event)" onmouseleave="hideAvatarHoverPreview()">${escapeHtml(name)}</button>`;
}

function escapeClass(str) {
  return escapeHtml(str || "");
}

function showAvatarHoverPreview(ev, userId) {
  const popover = document.getElementById("avatarHoverPopover");
  if (!popover) return;
  const uid = Number(userId);
  const u = state.knownUsers[uid] || (state.user && Number(state.user.id) === uid ? state.user : null);
  if (!u) return;

  const initial = getUserInitial(u.name);
  const avatarUrl = (u.avatar_url || "").trim();

  popover.innerHTML = `
    <div class="avatar-hover-wrapper">
      <div class="avatar-hover-frame">
        ${avatarUrl
      ? `<img
                src="${escapeHtml(avatarUrl)}"
                alt="${escapeHtml(u.name)}"
                class="avatar-hover-img"
                onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';"
              />
              <div class="avatar-hover-fallback" style="display:none;">${escapeHtml(initial)}</div>`
      : `<div class="avatar-hover-fallback">${escapeHtml(initial)}</div>`
    }
      </div>
      <div class="avatar-hover-name-pill">
        <span class="avatar-hover-pill-dot"></span>
        <span class="avatar-hover-pill-name">${escapeHtml(u.name)}</span>
      </div>
    </div>
  `;

  popover.classList.add("visible");
  moveAvatarHoverPreview(ev);
}

function moveAvatarHoverPreview(ev) {
  const popover = document.getElementById("avatarHoverPopover");
  if (!popover || !popover.classList.contains("visible") || !ev) return;

  const pad = 16;
  const popW = 150;
  const popH = 150;
  let x = (ev.clientX || 0) + 16;
  let y = (ev.clientY || 0) - popH - 12;

  if (x + popW + pad > window.innerWidth) {
    x = Math.max(pad, (ev.clientX || 0) - popW - 16);
  }
  if (y < pad) {
    y = Math.min(window.innerHeight - popH - pad, (ev.clientY || 0) + 24);
  }

  popover.style.left = `${Math.round(x)}px`;
  popover.style.top = `${Math.round(y)}px`;
}

function hideAvatarHoverPreview() {
  const popover = document.getElementById("avatarHoverPopover");
  if (popover) {
    popover.classList.remove("visible");
  }
}

async function openUserProfileModal(userId) {
  hideAvatarHoverPreview();
  const uid = Number(userId);
  if (!uid) return;

  const modal = document.getElementById("userProfileModal");
  const body = document.getElementById("userProfileModalBody");
  if (!modal || !body) return;

  const cached =
    state.knownUsers[uid] ||
    (state.user && state.user.id === uid ? registerKnownUser(state.user) : null);
  if (cached && (cached.is_deleted || cached.name === "Deleted Account")) {
    showToast("This account has been deleted.", true);
    return;
  }

  modal.classList.add("open");

  if (cached) {
    renderUserProfileModalContent(cached, Boolean(state.user && state.user.id === uid), [], []);
  } else {
    body.innerHTML = `
      <div style="text-align:center; padding:44px 20px;">
        <div style="font-size:28px; margin-bottom:10px;">⏳</div>
        <div style="font-size:15px; font-weight:700; color:var(--text-ice);">Loading Student Profile...</div>
      </div>
    `;
  }

  try {
    const data = await apiFetch(`/api/users/${uid}/profile`);
    if (data && data.user) {
      const freshUser = registerKnownUser(data.user);
      renderUserProfileModalContent(
        freshUser,
        Boolean(data.is_self),
        data.have_need_posts || [],
        data.telegram_groups || []
      );
    }
  } catch (err) {
    if (!cached) {
      body.innerHTML = `
        <div style="text-align:center; padding:36px 20px; color:var(--danger);">
          ${escapeHtml(err.message || "Could not load user profile.")}
        </div>
      `;
    }
  }
}

function closeUserProfileModal() {
  closeProfileAvatarViewer();
  const modal = document.getElementById("userProfileModal");
  if (modal) modal.classList.remove("open");
}

function openProfileAvatarViewer() {
  const viewer = document.getElementById("profileAvatarModalViewer");
  const u = state.modalProfileUser;
  if (!viewer || !u) return;

  const avatarUrl = (u.avatar_url || "").trim();
  const name = u.name || "AUA Student";
  const initial = getUserInitial(name);

  const imgEl = document.getElementById("profileAvatarViewerImg");
  const fallbackEl = document.getElementById("profileAvatarViewerFallback");
  const nameEl = document.getElementById("profileAvatarViewerName");

  if (nameEl) nameEl.textContent = name;

  if (avatarUrl && imgEl) {
    imgEl.src = avatarUrl;
    imgEl.style.display = "block";
    if (fallbackEl) fallbackEl.style.display = "none";
  } else {
    if (imgEl) imgEl.style.display = "none";
    if (fallbackEl) {
      fallbackEl.textContent = initial;
      fallbackEl.style.display = "flex";
    }
  }

  viewer.classList.remove("hidden");
}

function closeProfileAvatarViewer() {
  const viewer = document.getElementById("profileAvatarModalViewer");
  if (viewer) viewer.classList.add("hidden");
}

async function copyUserInboxLink(url) {
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    showToast("Anonymous inbox link copied! 📋");
  } catch {
    showToast("Could not copy link automatically.", true);
  }
}

function jumpToUserSwapCourse(courseCode) {
  closeUserProfileModal();
  switchView("have-need");
  const searchInput = document.getElementById("hnFeedSearch");
  if (searchInput && courseCode) {
    searchInput.value = courseCode;
    loadHaveNeedPosts();
  }
}

function renderUserProfileModalContent(u, isSelf, haveNeedPosts = [], telegramGroups = []) {
  const body = document.getElementById("userProfileModalBody");
  if (!body || !u) return;

  state.modalProfileUser = u;

  const roleBadge = u.is_alumni ? "🎓 AUA Alumni" : "🎓 AUA Student";
  const syncedBadge = u.is_bot_synced
    ? `<span class="profile-modal-badge synced-badge">⚡ Bot Synced</span>`
    : "";
  const joinedLabel = u.created_at
    ? `Joined ${new Date(u.created_at).toLocaleDateString("en-US", { month: "short", year: "numeric" })}`
    : "";

  const bioHtml = u.bio
    ? `<div class="profile-modal-bio">${escapeHtml(u.bio)}</div>`
    : `<div class="profile-modal-bio empty">No bio added yet.</div>`;

  const statsHtml = `
      <div class="profile-modal-stats-row">
        <div class="profile-stat-box">
          <div class="profile-stat-val">${haveNeedPosts.length}</div>
          <div class="profile-stat-lbl">Active Swaps</div>
        </div>
        <div class="profile-stat-box">
          <div class="profile-stat-val">${telegramGroups.length}</div>
          <div class="profile-stat-lbl">Shared Groups</div>
        </div>
        <div class="profile-stat-box">
          <div class="profile-stat-val" style="font-size:13px; color:${u.is_bot_synced ? "#34d399" : "var(--neon-blue-bright)"};">
            ${u.is_bot_synced ? "⚡ Synced" : "✅ Verified"}
          </div>
          <div class="profile-stat-lbl">Account Status</div>
        </div>
      </div>
    `;

  const actions = [];
  if (u.inbox_link) {
    actions.push(`
      <a
        href="${escapeHtml(u.inbox_link)}"
        target="_blank"
        rel="noopener noreferrer"
        class="btn-illuminated"
        style="flex:1.4; min-width:170px;"
      >
        ✉️ Anonymous Message
      </a>
      <button
        type="button"
        class="btn-glass"
        style="padding:10px 13px;"
        onclick="copyUserInboxLink('${escapeHtml(u.inbox_link)}')"
        title="Copy Anonymous Inbox Link"
      >
        📋
      </button>
    `);
  }
  if (isSelf) {
    actions.push(`
      <button
        type="button"
        class="btn-glass"
        style="flex:1; min-width:140px;"
        onclick="closeUserProfileModal(); switchView('profile');"
      >
        ✏️ Edit My Profile
      </button>
    `);
  }

  let activityHtml = "";
  if (haveNeedPosts.length > 0) {
    const swapsItems = haveNeedPosts
      .slice(0, 4)
      .map((p) => {
        const hc = p.have_course || {};
        const nc = p.need_course || {};
        const hCode = hc.course_code || "Course";
        const nCode = nc.course_code || "Course";
        const hSec = hc.section ? ` (${hc.section})` : "";
        const nSec = nc.section ? ` (${nc.section})` : "";
        return `
            <div
              class="profile-activity-item"
              onclick="jumpToUserSwapCourse('${escapeHtml(hCode)}')"
              role="button"
              tabindex="0"
              title="Click to view in Have-Need"
            >
              <div style="min-width:0;">
                <div class="profile-activity-swap-codes">
                  <span style="color:#34d399;">HAVE ${escapeHtml(hCode)}${escapeHtml(hSec)}</span>
                  <span style="color:var(--text-secondary); margin:0 4px;">↔</span>
                  <span style="color:var(--neon-blue-bright);">NEED ${escapeHtml(nCode)}${escapeHtml(nSec)}</span>
                </div>
                <div class="profile-activity-sub">
                  ${escapeHtml(hc.course_title || "")}
                </div>
              </div>
              <span style="font-size:12px; color:var(--neon-blue-bright); font-weight:700; flex-shrink:0;">View &rarr;</span>
            </div>
          `;
      })
      .join("");

    activityHtml += `
        <div class="profile-modal-section">
          <div class="profile-modal-section-title">
            <span>🔄 Active Course Swaps</span>
            <span class="profile-modal-section-count">${haveNeedPosts.length}</span>
          </div>
          <div class="profile-modal-activity-list">
            ${swapsItems}
          </div>
        </div>
      `;
  }

  if (telegramGroups.length > 0) {
    const groupItems = telegramGroups
      .slice(0, 4)
      .map((g) => {
        const initial = getUserInitial(g.name || "G");
        const thumb = g.image_url
          ? `<img src="${escapeHtml(g.image_url)}" alt="" style="width:32px; height:32px; border-radius:9px; object-fit:cover; flex-shrink:0; border:1px solid rgba(56,189,248,0.28);" />`
          : `<div style="width:32px; height:32px; border-radius:9px; background:linear-gradient(135deg,#0284c7,#2563eb); display:flex; align-items:center; justify-content:center; font-weight:800; font-size:13px; color:#fff; flex-shrink:0;">${escapeHtml(initial)}</div>`;
        return `
            <a
              href="${escapeHtml(g.invite_link)}"
              target="_blank"
              rel="noopener noreferrer"
              class="profile-activity-item"
              style="text-decoration:none;"
            >
              <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                ${thumb}
                <div style="min-width:0;">
                  <div style="font-size:13px; font-weight:800; color:var(--text-white); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                    ${escapeHtml(g.name)}
                  </div>
                  <div class="profile-activity-sub">
                    ${escapeHtml(g.description || "Telegram community group")}
                  </div>
                </div>
              </div>
              <span style="font-size:12px; color:var(--neon-blue-bright); font-weight:700; flex-shrink:0;">Join ↗</span>
            </a>
          `;
      })
      .join("");

    activityHtml += `
        <div class="profile-modal-section">
          <div class="profile-modal-section-title">
            <span>✈️ Shared Telegram Groups</span>
            <span class="profile-modal-section-count">${telegramGroups.length}</span>
          </div>
          <div class="profile-modal-activity-list">
            ${groupItems}
          </div>
        </div>
      `;
  }

  body.innerHTML = `
    <div class="profile-modal-hero">
      <div class="profile-modal-banner"></div>
      <div
        class="profile-modal-avatar-holder"
        onclick="openProfileAvatarViewer()"
        title="Click to view larger photo"
        role="button"
        tabindex="0"
        onkeydown="if(event.key==='Enter'||event.key===' ') openProfileAvatarViewer()"
      >
        ${renderAvatarCircleHtml(u, "user-avatar-xl", false)}
        <span class="avatar-zoom-pill" title="Click to enlarge">🔍</span>
      </div>
      <h2 class="profile-modal-name">${escapeHtml(u.name)}</h2>
      <div class="profile-modal-badges">
        <span class="profile-modal-badge">${roleBadge}</span>
        ${syncedBadge}
        ${joinedLabel ? `<span class="profile-modal-joined">${escapeHtml(joinedLabel)}</span>` : ""}
      </div>
    </div>

    ${statsHtml}

    ${bioHtml}

    ${actions.length > 0
      ? `<div class="profile-modal-actions">${actions.join("")}</div>`
      : ""
    }

    ${activityHtml}
  `;
}

/* --------------------------------------------------------------------------
   Navigation & View Switching (with Full Browser History / Back-Button Routing)
   -------------------------------------------------------------------------- */

const VALID_VIEWS = [
  "home",
  "ai-assistant",
  "gpa-tracker",
  "scheduler",
  "have-need",
  "feedbacks",
  "anonymous",
  "free-rooms",
  "groups",
  "spam-chat",
  "chat",
  "profile",
];

function scheduleHomeHeroSettle() {
  const wrapper = document.getElementById("homeHeroWrapper");
  if (!wrapper) return;
  state.homeHeroAnimatedOnce = true;
  if (state.homeHeroSettleTimer) {
    clearTimeout(state.homeHeroSettleTimer);
  }
  state.homeHeroSettleTimer = setTimeout(() => {
    wrapper.classList.remove("hero-animate-active");
    state.homeHeroSettleTimer = null;
  }, 1550);
}

function replayHomeHeroAnimation() {
  const wrapper = document.getElementById("homeHeroWrapper");
  if (!wrapper) return;
  if (state.homeHeroAnimatedOnce) {
    wrapper.classList.remove("hero-animate-active");
    return;
  }
  wrapper.classList.add("hero-animate-active");
  scheduleHomeHeroSettle();
}

function switchView(viewName, pushHistory = true) {
  if (viewName === "chat") {
    viewName = "spam-chat";
  }
  if (!VALID_VIEWS.includes(viewName)) {
    viewName = "home";
  }

  // Close modals when switching views
  closeUserProfileModal();
  closeAuthModal();
  closeGroupModal();
  if (typeof closeEmojiPicker === "function") closeEmojiPicker();
  if (typeof closeProfileMenu === "function") closeProfileMenu();

  const prevView = state.activeView;
  if (prevView === "spam-chat" && viewName !== "spam-chat") {
    if (typeof flushChatReadOnLeave === "function") flushChatReadOnLeave();
  }

  state.activeView = viewName;
  let activeBtn = null;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    const isAct = btn.getAttribute("data-view") === viewName;
    btn.classList.toggle("active", isAct);
    if (isAct) activeBtn = btn;
  });
  if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
    try {
      activeBtn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    } catch { }
  }
  const profileBtn = document.getElementById("navbarProfileBtn") || document.querySelector(".user-pill");
  if (profileBtn) {
    profileBtn.classList.toggle("active", viewName === "profile");
  }
  document.querySelectorAll(".view-section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `view-${viewName}`);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });

  // Update browser history so Back button returns to previous view / Home instead of closing site
  if (pushHistory) {
    const targetHash = viewName === "home" ? "" : `#${viewName}`;
    const currentHash = window.location.hash || "";
    if (currentHash !== targetHash) {
      const targetUrl = targetHash || window.location.pathname;
      history.pushState({ view: viewName }, "", targetUrl);
    }
  }

  if (viewName === "home") {
    const navStrip = document.querySelector(".nav-tabs");
    if (navStrip) {
      try { navStrip.scrollLeft = 0; } catch { }
    }
    replayHomeHeroAnimation();
  } else if (viewName === "ai-assistant") {
    trackWebEvent("click_ai_assistant");
    initAiAssistantView();
  } else if (viewName === "gpa-tracker") {
    trackWebEvent("click_gpa_tracker");
    initGpaTrackerView();
  } else if (viewName === "scheduler") {
    trackWebEvent("click_scheduler");
    initSchedulerView();
  } else if (viewName === "have-need") {
    trackWebEvent("click_have_need");
    loadHaveNeedPosts();
  } else if (viewName === "feedbacks") {
    trackWebEvent("view_feedbacks");
    initFeedbacksView();
  } else if (viewName === "anonymous") {
    trackWebEvent("click_anonymous");
    stopAnonGroupsAutoRefresh();
    if (state.anonSubtab === "posts") {
      loadAnonymousPosts(state.anonPostsPage);
      loadAnonymousGroupChats(false, true);
    } else if (state.anonSubtab === "inbox") {
      loadAnonymousInbox();
      loadAnonymousGroupChats(false, true);
    } else if (state.anonSubtab === "groups") {
      loadAnonymousGroupChats(false);
      startAnonGroupsAutoRefresh();
    }
  } else if (viewName === "free-rooms") {
    trackWebEvent("click_free_rooms");
    if (!state.freeRoomsPayload) {
      loadFreeRooms(false);
    } else {
      renderFreeRooms();
    }
  } else if (viewName === "groups") {
    trackWebEvent("click_groups");
    loadTelegramGroups(state.groupsPage);
  } else if (viewName === "spam-chat") {
    trackWebEvent("click_chat");
    loadSpamChatMessages();
  } else if (viewName === "profile") {
    renderProfileView();
  }
}

function initNavigationHistory() {
  const rawHash = (window.location.hash || "").replace(/^#/, "").trim();
  const initialView = VALID_VIEWS.includes(rawHash) ? rawHash : "home";

  if (initialView !== "home") {
    // If user arrived via direct link/bookmark with hash (e.g. auahub.am#have-need),
    // initialize 'home' as root history state first, then push the target view.
    // That way, pressing browser/mouse Back will navigate back to Home instead of exiting!
    history.replaceState({ view: "home" }, "", window.location.pathname);
    history.pushState({ view: initialView }, "", `#${initialView}`);
    switchView(initialView, false);
  } else {
    history.replaceState({ view: "home" }, "", window.location.pathname);
    switchView("home", false);
  }

  window.addEventListener("popstate", (e) => {
    // 1. Close open modals if any
    closeUserProfileModal();
    closeAuthModal();
    closeGroupModal();

    // 2. Close mobile panels if open
    document.querySelectorAll(".mobile-form-panel.mobile-open").forEach((p) => {
      p.classList.remove("mobile-open");
    });

    // 3. Determine destination view
    let target = (e.state && e.state.view) || null;
    if (!target) {
      const h = (window.location.hash || "").replace(/^#/, "").trim();
      target = VALID_VIEWS.includes(h) ? h : "home";
    }

    switchView(target, false);
  });
}

function toggleMobileFormPanel(panelId, btnId, closedLabel, openLabel) {
  const panel = document.getElementById(panelId);
  const btn = document.getElementById(btnId);
  if (!panel) return;
  const isOpen = panel.classList.toggle("mobile-open");
  if (btn) {
    btn.textContent = isOpen ? openLabel : closedLabel;
    btn.classList.toggle("btn-glass", isOpen);
    btn.classList.toggle("btn-illuminated", !isOpen);
  }
}

function openMobileFormPanel(panelId, btnId, openLabel) {
  const panel = document.getElementById(panelId);
  const btn = document.getElementById(btnId);
  if (!panel) return;
  panel.classList.add("mobile-open");
  if (btn) {
    btn.textContent = openLabel;
    btn.classList.add("btn-glass");
    btn.classList.remove("btn-illuminated");
  }
}

function closeMobileFormPanel(panelId, btnId, closedLabel) {
  const panel = document.getElementById(panelId);
  const btn = document.getElementById(btnId);
  if (!panel) return;
  panel.classList.remove("mobile-open");
  if (btn) {
    btn.textContent = closedLabel;
    btn.classList.remove("btn-glass");
    btn.classList.add("btn-illuminated");
  }
}

function updateUnreadBadge(count) {
  state.unreadSpamCount = Math.max(0, Number(count) || 0);
  const badge = document.getElementById("navUnreadBadge");
  if (!badge) return;
  if (state.unreadSpamCount > 0 && state.activeView !== "spam-chat") {
    badge.textContent = state.unreadSpamCount > 99 ? "99+" : String(state.unreadSpamCount);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

/* --------------------------------------------------------------------------
   1. Authentication & OTP Registration
   -------------------------------------------------------------------------- */

async function checkCurrentSession() {
  const prevUid = state.user?.id || null;
  try {
    const data = await apiFetch("/api/auth/me");
    applyPublicAuthConfig(data);
    if (data.authenticated && data.user) {
      state.user = data.user;
      try { localStorage.setItem("aua_hub_user", JSON.stringify(data.user)); } catch { }
      updateUnreadBadge(data.unread_spam_count || 0);
      loadNotifications();
      if (state._pendingGoogleToast) {
        state._pendingGoogleToast = false;
        syncAiSessionWithServer(true);
        showToast("Signed in with your AUA Google account! ✨");
      }
    } else if (data && data.authenticated === false) {
      state.user = null;
      state.token = null;
      state.notifications = [];
      state.unreadNotificationCount = 0;
      state.seenNotificationIds = new Set();
      state.notifBaselineLoaded = false;
      updateNotificationBadge();
      clearLocalAiSessionState();
      try {
        localStorage.removeItem("aua_hub_user");
        localStorage.removeItem("aua_hub_token");
      } catch { }
    }
  } catch {
    // Transient network error or server restart: preserve existing cached state.user
    // and retry session verification shortly instead of logging the user out.
    if (!state._sessionRetryTimer) {
      state._sessionRetryTimer = setTimeout(() => {
        state._sessionRetryTimer = null;
        checkCurrentSession();
      }, 3000);
    }
  }
  renderNavbarAuth();
  renderAiAssistantAuthState();
  if (state.user && state.activeView === "ai-assistant") {
    syncAiSessionWithServer(true);
  }
  if ((state.user?.id || null) !== prevUid) {
    if (typeof handleSchedulerAuthTransition === "function") {
      handleSchedulerAuthTransition();
    }
    if (state.activeView === "profile") renderProfileView();
    else if (state.activeView === "have-need") loadHaveNeedPosts();
    else if (state.activeView === "ai-assistant") initAiAssistantView();
    else if (state.activeView === "scheduler") initSchedulerView();
  }
  const stream = document.getElementById("spamMessagesStream");
  if (stream && (state.activeView === "spam-chat" || state.activeView === "chat")) {
    loadSpamChatMessages();
  }
}

function renderNavbarAuth() {
  const container = document.getElementById("navbarAuthArea");
  if (!container) return;

  if (!state.user) {
    container.innerHTML = `
      <button class="btn-glass" onclick="openAuthModal('login')">Sign In</button>
      <button class="btn-illuminated" onclick="openAuthModal('register')">Register</button>
    `;
    if (typeof updateDesktopNavScrollButtons === "function") {
      requestAnimationFrame(updateDesktopNavScrollButtons);
    }
    return;
  }

  registerKnownUser(state.user);
  const avatarHtml = renderAvatarCircleHtml(state.user, "user-avatar-sm", false);
  const isProfileActive = state.activeView === "profile" ? " active" : "";
  const unreadCount = state.unreadNotificationCount || 0;
  const badgeCls = unreadCount > 0 ? "" : " hidden";
  const badgeTxt = unreadCount > 99 ? "99+" : String(unreadCount);
  const stataBtnHtml = state.user?.is_stata_admin
    ? `<a href="/stata" class="btn-glass btn-sm navbar-stata-btn" title="Platform &amp; Bot Telemetry (/stata)"><span class="navbar-stata-icon" aria-hidden="true">📊</span><span>/stata</span></a>`
    : "";

  container.innerHTML = `
    ${stataBtnHtml}
    <button
      id="navbarNotifBtn"
      class="navbar-notif-btn"
      onclick="toggleNotificationPopover(event)"
      title="Notifications"
      aria-label="View notifications"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
        <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
      </svg>
      <span id="navbarNotifBadge" class="navbar-notif-badge${badgeCls}">
        ${badgeTxt}
      </span>
    </button>
    <button
      id="navbarProfileBtn"
      class="navbar-profile-btn${isProfileActive}"
      onclick="toggleProfileMenu(event)"
      title="${escapeHtml(state.user.name)} - Account Menu"
      aria-label="User account menu"
      aria-haspopup="true"
    >
      ${avatarHtml}
    </button>
  `;
  if (typeof updateDesktopNavScrollButtons === "function") {
    requestAnimationFrame(updateDesktopNavScrollButtons);
  }
}

function setAuthModalAlert(message = "") {
  const alertEl = document.getElementById("authModalAlert");
  if (!alertEl) return;
  if (message) {
    alertEl.textContent = message;
    alertEl.style.display = "block";
  } else {
    alertEl.textContent = "";
    alertEl.style.display = "none";
  }
}

function openAuthModal(tab = "login") {
  setAuthModalAlert("");
  document.getElementById("authModal").classList.add("open");
  switchAuthTab(tab);
}

function closeAuthModal() {
  setAuthModalAlert("");
  document.getElementById("authModal").classList.remove("open");
}

const _AUTH_MODAL_FORMS = {
  login: "loginForm",
  register: "registerForm",
  otp: "otpForm",
  forgot: "forgotForm",
  reset: "resetPasswordForm",
};

function applyPublicAuthConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  const key = typeof cfg.turnstile_site_key === "string" ? cfg.turnstile_site_key.trim() : "";
  if (key) {
    state.turnstileSiteKey = key;
  } else if (cfg.turnstile_enabled === false) {
    state.turnstileSiteKey = "";
  }
}

async function ensureAuthSecurityConfig() {
  if (state.turnstileSiteKey) return state.turnstileSiteKey;
  try {
    const cfg = await apiFetch("/api/auth/config");
    applyPublicAuthConfig(cfg);
  } catch { }
  return state.turnstileSiteKey;
}

function loadTurnstileScript() {
  if (window.turnstile && typeof window.turnstile.render === "function") {
    return Promise.resolve(window.turnstile);
  }
  if (state._turnstileScriptPromise) return state._turnstileScriptPromise;
  state._turnstileScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile && typeof window.turnstile.ready === "function") {
        window.turnstile.ready(() => resolve(window.turnstile));
      } else {
        resolve(window.turnstile);
      }
    };
    script.onerror = () => {
      state._turnstileScriptPromise = null;
      reject(new Error("Failed to load Cloudflare Turnstile verification script."));
    };
    document.head.appendChild(script);
  });
  return state._turnstileScriptPromise;
}

function getTurnstileTokenForTab(tab) {
  const cached = (state.turnstileTokens?.[tab] || "").trim();
  if (cached) return cached;
  const input = document.querySelector(`#turnstileSlot_${tab} input[name="cf-turnstile-response"]`);
  return (input?.value || "").trim();
}

function resetTurnstileWidget(tab) {
  if (state.turnstileTokens) state.turnstileTokens[tab] = "";
  const widgetId = state.turnstileWidgetIds?.[tab];
  if (widgetId !== undefined && window.turnstile && typeof window.turnstile.reset === "function") {
    try { window.turnstile.reset(widgetId); } catch { }
  }
}

function _requireClientTurnstileToken(tab) {
  if (!state.turnstileSiteKey) return "";
  const token = getTurnstileTokenForTab(tab);
  if (!token) {
    showToast("Please complete the human verification challenge first.", true);
    return null;
  }
  return token;
}

async function renderTurnstileWidgetForTab(tab) {
  const slot = document.getElementById(`turnstileSlot_${tab}`);
  if (!slot) return;
  const siteKey = await ensureAuthSecurityConfig();
  if (!siteKey) {
    slot.style.display = "none";
    return;
  }
  slot.style.display = "flex";
  try {
    const turnstile = await loadTurnstileScript();
    if (!turnstile || typeof turnstile.render !== "function") return;
    if (state.turnstileWidgetIds[tab] !== undefined) {
      resetTurnstileWidget(tab);
      return;
    }
    slot.innerHTML = "";
    state.turnstileWidgetIds[tab] = turnstile.render(slot, {
      sitekey: siteKey,
      theme: "dark",
      callback: (token) => {
        state.turnstileTokens[tab] = token || "";
      },
      "expired-callback": () => {
        state.turnstileTokens[tab] = "";
      },
      "error-callback": () => {
        state.turnstileTokens[tab] = "";
      },
    });
  } catch { }
}

function switchAuthTab(tab, clearAlert = true) {
  if (clearAlert) setAuthModalAlert("");
  const isRegisterSide = tab === "register" || tab === "otp";
  document.getElementById("authTabLogin").classList.toggle("active", !isRegisterSide);
  document.getElementById("authTabRegister").classList.toggle("active", isRegisterSide);
  for (const [key, formId] of Object.entries(_AUTH_MODAL_FORMS)) {
    const el = document.getElementById(formId);
    if (el) el.style.display = tab === key ? "block" : "none";
  }
  const googleSection = document.getElementById("authGoogleSection");
  if (googleSection) {
    googleSection.style.display = tab === "login" || tab === "register" ? "block" : "none";
  }
  if (tab === "login" || tab === "register" || tab === "forgot") {
    renderTurnstileWidgetForTab(tab);
  }
}

function startGoogleSignIn() {
  setAuthModalAlert("");
  window.location.href = "/api/auth/google";
}

function handleOAuthCallbackQuery() {
  try {
    const params = new URLSearchParams(window.location.search);
    const authError = (params.get("auth_error") || "").trim();
    const authSuccess = (params.get("auth_success") || "").trim();
    if (!authError && !authSuccess) return null;

    params.delete("auth_error");
    params.delete("auth_success");
    const cleanQs = params.toString();
    const nextUrl = window.location.pathname + (cleanQs ? `?${cleanQs}` : "") + (window.location.hash || "");
    history.replaceState(null, "", nextUrl);

    if (authError) {
      openAuthModal("login");
      setAuthModalAlert(authError);
      showToast(authError, true);
      return { authError };
    }

    if (authSuccess === "google") {
      state.token = null;
      try { localStorage.removeItem("aua_hub_token"); } catch { }
      state._pendingGoogleToast = true;
      return { authSuccess: "google" };
    }
  } catch { }
  return null;
}

function openForgotPasswordStep() {
  const loginEmail = (document.getElementById("loginEmail")?.value || "").trim();
  const forgotInput = document.getElementById("forgotEmail");
  if (forgotInput && loginEmail) {
    forgotInput.value = loginEmail;
  }
  switchAuthTab("forgot");
  forgotInput?.focus();
}

function _applySignedInAuthSession(res) {
  state.token = res.token;
  localStorage.setItem("aua_hub_token", res.token);
  state.user = res.user;
  try { localStorage.setItem("aua_hub_user", JSON.stringify(res.user)); } catch { }
  try {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "auth", token: res.token }));
    }
  } catch { }
  updateUnreadBadge(res.unread_spam_count || 0);
  loadNotifications();
  renderAiAssistantAuthState();
  syncAiSessionWithServer(true);
  if (typeof renderGpaTrackerAuthState === "function") {
    renderGpaTrackerAuthState();
    loadGpaUserCourses(true);
  }
  if (typeof handleSchedulerAuthTransition === "function") {
    handleSchedulerAuthTransition();
  }
  renderNavbarAuth();
  closeAuthModal();
  refreshActiveViewData();
}

async function submitLogin(e) {
  e.preventDefault();
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;
  const cf_turnstile_response = _requireClientTurnstileToken("login");
  if (cf_turnstile_response === null) return;
  try {
    const res = await apiFetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, cf_turnstile_response }),
    });
    _applySignedInAuthSession(res);
    showToast(`Welcome back, ${res.user.name}!`);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    if (state.turnstileSiteKey) resetTurnstileWidget("login");
  }
}

async function submitRegister(e) {
  e.preventDefault();
  const name = document.getElementById("regName").value.trim();
  const email = document.getElementById("regEmail").value.trim();
  const password = document.getElementById("regPassword").value;
  const confirm_password = document.getElementById("regConfirmPassword").value;
  const cf_turnstile_response = _requireClientTurnstileToken("register");
  if (cf_turnstile_response === null) return;

  const btn = document.getElementById("regSubmitBtn");
  btn.disabled = true;
  btn.textContent = "Sending OTP...";

  try {
    const res = await apiFetch("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password, confirm_password, cf_turnstile_response }),
    });
    state.pendingRegEmail = res.email || email;
    const subtext = res.message || `If ${state.pendingRegEmail} is eligible for registration, a 6-digit verification code has been sent.`;
    document.getElementById("otpSentSubtext").textContent = subtext;
    switchAuthTab("otp");
    showToast(res.message || "If eligible, an OTP was sent to your AUA email.");
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Send 6-Digit Verification OTP 📧";
    if (state.turnstileSiteKey) resetTurnstileWidget("register");
  }
}

async function submitVerifyOtp(e) {
  e.preventDefault();
  const code = document.getElementById("otpCodeInput").value.trim();
  try {
    const res = await apiFetch("/api/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({ email: state.pendingRegEmail, code }),
    });
    _applySignedInAuthSession(res);
    showToast("Account verified and signed in! Welcome to AUA Hub ✨");
  } catch (err) {
    showToast(err.message, true);
  }
}

async function submitForgotPassword(e) {
  e.preventDefault();
  const email = document.getElementById("forgotEmail").value.trim().toLowerCase();
  const cf_turnstile_response = _requireClientTurnstileToken("forgot");
  if (cf_turnstile_response === null) return;
  const btn = document.getElementById("forgotSubmitBtn");
  btn.disabled = true;
  btn.textContent = "Sending Reset Code...";

  try {
    const res = await apiFetch("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email, cf_turnstile_response }),
    });
    state.pendingResetEmail = res.email || email;
    const subtext =
      res.message ||
      `If an active AUA Hub account exists for ${state.pendingResetEmail}, a 6-digit password reset code has been sent.`;
    document.getElementById("resetSentSubtext").textContent = subtext;
    document.getElementById("resetOtpInput").value = "";
    document.getElementById("resetNewPassword").value = "";
    document.getElementById("resetConfirmPassword").value = "";
    switchAuthTab("reset");
    document.getElementById("resetOtpInput")?.focus();
    showToast("If an account exists for that email, a 6-digit reset code was sent.");
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Send 6-Digit Reset Code 📧";
    if (state.turnstileSiteKey) resetTurnstileWidget("forgot");
  }
}

async function submitResetPassword(e) {
  e.preventDefault();
  const email = (state.pendingResetEmail || document.getElementById("forgotEmail").value).trim().toLowerCase();
  const code = document.getElementById("resetOtpInput").value.trim();
  const new_password = document.getElementById("resetNewPassword").value;
  const confirm_password = document.getElementById("resetConfirmPassword").value;

  if (new_password !== confirm_password) {
    showToast("Passwords do not match.", true);
    return;
  }

  const btn = document.getElementById("resetSubmitBtn");
  btn.disabled = true;
  btn.textContent = "Resetting Password...";

  try {
    const res = await apiFetch("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ email, code, new_password, confirm_password }),
    });
    const loginEmailEl = document.getElementById("loginEmail");
    const loginPwdEl = document.getElementById("loginPassword");
    if (loginEmailEl) loginEmailEl.value = email;
    if (loginPwdEl) loginPwdEl.value = "";
    state.pendingResetEmail = "";
    _applySignedInAuthSession(res);
    showToast("Password reset successful! You are now signed in.");
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Reset Password & Sign In ✨";
  }
}

async function logoutUser() {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch { }
  state.token = null;
  state.user = null;
  try {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "auth", token: "" }));
    }
  } catch { }
  state.notifications = [];
  state.unreadNotificationCount = 0;
  state.seenNotificationIds = new Set();
  state.notifBaselineLoaded = false;
  updateNotificationBadge();
  closeNotificationPopover();
  closeProfileMenu();
  localStorage.removeItem("aua_hub_token");
  try { localStorage.removeItem("aua_hub_user"); } catch { }
  clearLocalAiSessionState();
  if (typeof clearLocalGpaTrackerState === "function") {
    clearLocalGpaTrackerState();
  }
  if (typeof clearLocalSchedulerState === "function") {
    clearLocalSchedulerState();
  }
  updateUnreadBadge(0);
  renderNavbarAuth();
  renderAiAssistantAuthState();
  refreshActiveViewData();
  showToast("Signed out of AUA Hub.");
}

function refreshActiveViewData() {
  switchView(state.activeView);
}

/* --------------------------------------------------------------------------
   1b. In-App Real-Time Notifications
   -------------------------------------------------------------------------- */

async function loadNotifications() {
  if (!state.user) return;
  try {
    const res = await apiFetch("/api/notifications");
    if (res && res.ok) {
      const incoming = res.notifications || [];
      const hadBaseline = state.notifBaselineLoaded;
      const newlyArrived = [];

      for (const n of incoming) {
        const nid = Number(n.id);
        if (!state.seenNotificationIds.has(nid)) {
          state.seenNotificationIds.add(nid);
          if (hadBaseline && !n.is_read) {
            newlyArrived.push(n);
          }
        }
      }
      state.notifBaselineLoaded = true;
      state.notifications = incoming;
      state.unreadNotificationCount = res.unread_count || 0;
      updateNotificationBadge();
      const popover = document.getElementById("notificationsPopover");
      if (popover && !popover.classList.contains("hidden") && popover.style.display !== "none") {
        renderNotificationsList();
      }
      if (newlyArrived.length > 0) {
        for (const n of newlyArrived.slice(0, 3)) {
          dispatchBrowserNotification(n);
        }
      }
    }
  } catch (err) {
    // Non-fatal if temporary network glitch
  }
}

function updateNotificationBadge() {
  const badge = document.getElementById("navbarNotifBadge");
  const unreadPill = document.getElementById("notifUnreadBadgePill");
  const count = state.unreadNotificationCount || 0;

  if (typeof document !== "undefined") {
    document.title = count > 0
      ? `(${count > 99 ? "99+" : count}) ${BASE_DOCUMENT_TITLE}`
      : BASE_DOCUMENT_TITLE;
  }

  if (badge) {
    if (count > 0) {
      badge.textContent = count > 99 ? "99+" : String(count);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }

  if (unreadPill) {
    if (count > 0) {
      unreadPill.textContent = `${count} new`;
      unreadPill.classList.remove("hidden");
    } else {
      unreadPill.classList.add("hidden");
    }
  }
}

function renderNotificationsList() {
  const listEl = document.getElementById("notificationsList");
  if (!listEl) return;

  if (!state.notifications || state.notifications.length === 0) {
    listEl.innerHTML = `<div class="notif-empty-state">No notifications yet</div>`;
    return;
  }

  listEl.innerHTML = state.notifications
    .map((n) => {
      let iconClass = "chat-reply";
      let iconContent = "💬";

      if (n.category === "chat_reply") {
        iconClass = "chat-reply";
        iconContent = "💬";
      } else if (n.category === "chat_reaction") {
        iconClass = "chat-reply";
        iconContent = (n.extra_data && n.extra_data.emoji) ? escapeHtml(n.extra_data.emoji) : "❤️";
      } else if (n.category === "have_need_match") {
        iconClass = "have-need-match";
        iconContent = "🔄";
      } else if (n.category === "inbox_message") {
        iconClass = "inbox-message";
        iconContent = "📬";
      }

      const unreadClass = n.is_read ? "" : " unread";
      const timeStr = typeof formatRelativeTime === "function" ? formatRelativeTime(n.created_at) : "";

      return `
        <div class="notif-item${unreadClass}" onclick="handleNotificationClick(${n.id})">
          <div class="notif-item-icon-wrap ${iconClass}">
            ${iconContent}
          </div>
          <div class="notif-item-body">
            <div class="notif-item-title">${escapeHtml(n.title)}</div>
            <div class="notif-item-content">${escapeHtml(n.content)}</div>
            <div class="notif-item-time">${escapeHtml(timeStr)}</div>
          </div>
        </div>
      `;
    })
    .join("");
}

function toggleNotificationPopover(e) {
  if (e) e.stopPropagation();
  const popover = document.getElementById("notificationsPopover");
  const backdrop = document.getElementById("notificationsBackdrop");
  if (!popover) return;

  const isOpen = !popover.classList.contains("hidden") && popover.style.display !== "none";
  if (isOpen) {
    closeNotificationPopover();
  } else {
    // Dismiss open hover preview or menus
    if (typeof hideAvatarHoverPreview === "function") hideAvatarHoverPreview();
    if (typeof closeTelegramMessageMenu === "function") closeTelegramMessageMenu();
    if (typeof closeProfileMenu === "function") closeProfileMenu();

    popover.style.display = "flex";
    popover.classList.remove("hidden");
    if (backdrop) {
      backdrop.style.display = "block";
      backdrop.classList.remove("hidden");
    }

    // Position desktop popover relative to bell button
    const btn = document.getElementById("navbarNotifBtn");
    if (btn && window.innerWidth > 768) {
      const rect = btn.getBoundingClientRect();
      popover.style.top = `${rect.bottom + 8}px`;
      popover.style.right = `${Math.max(12, window.innerWidth - rect.right)}px`;
      popover.style.left = "auto";
    }

    syncBrowserNotifToggleUI();
    renderNotificationsList();
    loadNotifications();
  }
}

function closeNotificationPopover() {
  const popover = document.getElementById("notificationsPopover");
  const backdrop = document.getElementById("notificationsBackdrop");
  if (popover) {
    popover.classList.add("hidden");
    popover.style.display = "none";
  }
  if (backdrop) {
    backdrop.classList.add("hidden");
    backdrop.style.display = "none";
  }
}

async function markAllNotificationsAsRead() {
  if (!state.user || state.unreadNotificationCount === 0) return;
  try {
    const res = await apiFetch("/api/notifications/read-all", { method: "POST" });
    if (res && res.ok) {
      state.notifications.forEach((n) => { n.is_read = true; });
      state.unreadNotificationCount = 0;
      updateNotificationBadge();
      renderNotificationsList();
    }
  } catch (err) {
    showToast(err.message || "Failed to mark all as read", true);
  }
}

function _navigateToNotificationTarget(targetType, targetId, extraData = {}) {
  if (targetType === "chat_message") {
    switchView("spam-chat");
    setTimeout(() => {
      if (targetId) {
        scrollToMessage(targetId);
      }
    }, 280);
  } else if (targetType === "have_need") {
    state.hnOnlyMine = false;
    const tabAll = document.getElementById("hnTabAll");
    const tabMine = document.getElementById("hnTabMine");
    if (tabAll) tabAll.classList.add("active");
    if (tabMine) tabMine.classList.remove("active");

    const searchInput = document.getElementById("hnFeedSearch");
    if (searchInput) {
      searchInput.value = "";
    }
    switchView("have-need");
    const targetPostId = Number(
      extraData?.matched_post_id || targetId || extraData?.post_id || 0
    );
    setTimeout(() => {
      if (targetPostId) {
        const cardEl = document.getElementById(`hn-post-${targetPostId}`);
        if (cardEl) {
          cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
          cardEl.classList.add("hn-card-highlighted");
          setTimeout(() => cardEl.classList.remove("hn-card-highlighted"), 3600);
          return;
        }
      }
      const code =
        extraData?.have_course_code ||
        extraData?.have_code ||
        extraData?.need_course_code ||
        extraData?.need_code;
      if (code && searchInput) {
        searchInput.value = code;
        loadHaveNeedPosts();
      }
    }, 320);
  } else if (targetType === "inbox") {
    switchView("anonymous");
    switchAnonymousSubtab("inbox");
  } else if (targetType === "anon_post") {
    switchView("anonymous");
    switchAnonymousSubtab("posts");
    const pid = Number(targetId || extraData?.post_id || 0);
    if (pid) {
      setTimeout(() => {
        const card = document.getElementById(`anon-post-card-${pid}`);
        if (card) {
          card.scrollIntoView({ behavior: "smooth", block: "center" });
          card.classList.add("hn-card-highlighted");
          setTimeout(() => card.classList.remove("hn-card-highlighted"), 3200);
        }
        toggleAnonPostComments(pid, true);
      }, 320);
    }
  }
}

async function handleNotificationClick(notifId) {
  const notif = (state.notifications || []).find((n) => Number(n.id) === Number(notifId));
  if (!notif) return;

  // Mark as read locally immediately for responsiveness
  if (!notif.is_read) {
    notif.is_read = true;
    state.unreadNotificationCount = Math.max(0, state.unreadNotificationCount - 1);
    updateNotificationBadge();
    renderNotificationsList();
    apiFetch(`/api/notifications/${notifId}/read`, { method: "POST" }).catch(() => { });
  }

  closeNotificationPopover();
  _navigateToNotificationTarget(notif.target_type, notif.target_id, notif.extra_data || {});
}

/* --------------------------------------------------------------------------
   1b-ii. Browser Notifications Toggle & Native Alert Dispatch
   -------------------------------------------------------------------------- */

function isBrowserNotificationSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

function getBrowserNotificationPref() {
  try {
    return localStorage.getItem(BROWSER_NOTIF_PREF_KEY) !== "0";
  } catch {
    return true;
  }
}

function isBrowserNotificationEnabled() {
  return (
    isBrowserNotificationSupported() &&
    Notification.permission === "granted" &&
    getBrowserNotificationPref()
  );
}

function syncBrowserNotifToggleUI() {
  const row = document.getElementById("browserNotifToggleRow");
  const toggle = document.getElementById("browserNotifToggle");
  const sub = document.getElementById("browserNotifSub");
  if (!row || !toggle || !sub) return;

  row.classList.remove("is-active", "is-blocked", "is-unsupported");

  if (!isBrowserNotificationSupported()) {
    toggle.checked = false;
    toggle.disabled = true;
    row.classList.add("is-unsupported");
    const isAppleMobile = /iphone|ipad|ipod/i.test(navigator.userAgent || "");
    sub.textContent = isAppleMobile
      ? "Add AUA Hub to Home Screen on iOS to enable browser notifications"
      : "Browser notifications are not supported in this browser";
    return;
  }

  const perm = Notification.permission;
  if (perm === "denied") {
    toggle.checked = false;
    toggle.disabled = false;
    row.classList.add("is-blocked");
    sub.textContent = "Blocked in browser settings — allow notifications for this site to enable";
    return;
  }

  const isOn = perm === "granted" && getBrowserNotificationPref();
  toggle.disabled = false;
  toggle.checked = isOn;
  if (isOn) {
    row.classList.add("is-active");
    sub.textContent = "On — browser alerts active whenever you get a notification";
  } else {
    sub.textContent = "Pop up alerts in this browser for new notifications (not email)";
  }
}

async function _showRawBrowserNotification(title, options = {}, onFallbackClick = null) {
  if (!isBrowserNotificationSupported() || Notification.permission !== "granted") return;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/");
      if (reg && reg.active && typeof reg.showNotification === "function") {
        await reg.showNotification(title, options);
        return;
      }
    }
  } catch { }

  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      try { window.focus(); } catch { }
      try { n.close(); } catch { }
      if (typeof onFallbackClick === "function") {
        onFallbackClick();
      }
    };
  } catch { }
}

async function handleBrowserNotifToggleChange(checkboxEl) {
  if (!checkboxEl) return;

  if (!isBrowserNotificationSupported()) {
    checkboxEl.checked = false;
    syncBrowserNotifToggleUI();
    showToast("Browser notifications are not supported in this browser.", true);
    return;
  }

  if (Notification.permission === "denied") {
    checkboxEl.checked = false;
    syncBrowserNotifToggleUI();
    showToast(
      "Notifications are blocked by your browser. Click the site settings icon in the address bar and set Notifications to Allow.",
      true
    );
    return;
  }

  if (!checkboxEl.checked) {
    try { localStorage.setItem(BROWSER_NOTIF_PREF_KEY, "0"); } catch { }
    syncBrowserNotifToggleUI();
    showToast("Browser notifications paused (in-app 🔔 alerts remain active).");
    return;
  }

  if (Notification.permission === "granted") {
    try { localStorage.setItem(BROWSER_NOTIF_PREF_KEY, "1"); } catch { }
    syncBrowserNotifToggleUI();
    showToast("🔔 Browser notifications enabled!");
    return;
  }

  try {
    const result = await Notification.requestPermission();
    if (result === "granted") {
      try { localStorage.setItem(BROWSER_NOTIF_PREF_KEY, "1"); } catch { }
      syncBrowserNotifToggleUI();
      showToast("🔔 Browser notifications enabled!");
      _showRawBrowserNotification("🔔 AUA Hub Notifications Enabled", {
        body: "You will now see browser alerts whenever you receive a new notification.",
        icon: "/static/favicon-192x192.png?v=20261113_1",
        badge: "/static/favicon-192x192.png?v=20261113_1",
        tag: "aua-hub-notif-welcome",
      });
    } else {
      checkboxEl.checked = false;
      try { localStorage.setItem(BROWSER_NOTIF_PREF_KEY, "0"); } catch { }
      syncBrowserNotifToggleUI();
      showToast(
        result === "denied"
          ? "Notifications blocked in browser settings."
          : "Browser notification permission was not granted.",
        true
      );
    }
  } catch {
    checkboxEl.checked = false;
    syncBrowserNotifToggleUI();
    showToast("Could not request browser notification permission.", true);
  }
}

function dispatchBrowserNotification(notif) {
  if (!notif || !isBrowserNotificationEnabled()) return;
  const nid = Number(notif.id || 0);
  const title = (notif.title || "AUA Hub Notification").trim();
  const body = (notif.content || "You have a new notification.").trim();

  _showRawBrowserNotification(
    title,
    {
      body,
      icon: "/static/favicon-192x192.png?v=20261113_1",
      badge: "/static/favicon-192x192.png?v=20261113_1",
      tag: nid ? `aua-hub-notif-${nid}` : undefined,
      renotify: false,
      data: {
        notifId: nid,
        targetType: notif.target_type,
        targetId: notif.target_id,
        extraData: notif.extra_data || {},
      },
    },
    () => {
      if (nid) {
        handleNotificationClick(nid);
      } else {
        _navigateToNotificationTarget(notif.target_type, notif.target_id, notif.extra_data || {});
      }
    }
  );
}

async function handleSwNotificationOpen(payload) {
  if (!payload) return;
  const nid = Number(payload.notifId || 0);
  if (nid) {
    let exists = (state.notifications || []).some((n) => Number(n.id) === nid);
    if (!exists && state.user) {
      await loadNotifications();
      exists = (state.notifications || []).some((n) => Number(n.id) === nid);
    }
    if (exists) {
      await handleNotificationClick(nid);
      return;
    }
  }
  _navigateToNotificationTarget(payload.targetType, payload.targetId, payload.extraData || {});
}

function initBrowserNotificationBridge() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data && event.data.type === "AUA_HUB_OPEN_NOTIFICATION") {
        handleSwNotificationOpen(event.data.data || {});
      }
    });
  }
  syncBrowserNotifToggleUI();
}

/* --------------------------------------------------------------------------
   1c. User Profile Dropdown Menu & Popover
   -------------------------------------------------------------------------- */

function renderProfileMenu() {
  const popover = document.getElementById("profileMenuPopover");
  if (!popover || !state.user) return;

  const u = state.user;
  registerKnownUser(u);
  const avatarHtml = renderAvatarCircleHtml(u, "user-avatar-md", false);
  const isAlumni = Boolean(u.email && u.email.endsWith("@alumni.aua.am"));
  const roleBadge = isAlumni
    ? `<span class="badge-alumni" style="font-size:10.5px; padding:2px 7px;">Alumni</span>`
    : `<span class="badge-bot-synced" style="font-size:10.5px; padding:2px 7px;">Student</span>`;

  popover.innerHTML = `
    <div class="profile-menu-header" onclick="closeProfileMenu(); switchView('profile');" title="Open Full Profile">
      ${avatarHtml}
      <div class="profile-menu-user-info">
        <div class="profile-menu-name-row">
          <span class="profile-menu-user-name">${escapeHtml(u.name)}</span>
          ${roleBadge}
        </div>
        <div class="profile-menu-user-email">${escapeHtml(u.email)}</div>
      </div>
    </div>

    <div class="profile-menu-divider"></div>

    <div class="profile-menu-items">
      <button type="button" class="profile-menu-item" onclick="closeProfileMenu(); switchView('profile');">
        <span class="profile-menu-icon">👤</span>
        <div class="profile-menu-item-text">
          <div class="profile-menu-item-title">My Profile</div>
          <div class="profile-menu-item-desc">Customize picture, bio &amp; info</div>
        </div>
      </button>

      <button type="button" class="profile-menu-item" onclick="closeProfileMenu(); switchView('anonymous'); switchAnonymousSubtab('inbox');">
        <span class="profile-menu-icon">📬</span>
        <div class="profile-menu-item-text">
          <div class="profile-menu-item-title">Anonymous Inbox</div>
          <div class="profile-menu-item-desc">Synced Telegram replies</div>
        </div>
      </button>

      <button type="button" class="profile-menu-item" onclick="closeProfileMenu(); switchView('have-need'); setHaveNeedFilter(true);">
        <span class="profile-menu-icon">🔄</span>
        <div class="profile-menu-item-text">
          <div class="profile-menu-item-title">My Course Swaps</div>
          <div class="profile-menu-item-desc">Manage your Have-Need listings</div>
        </div>
      </button>
    </div>

    <div class="profile-menu-divider"></div>

    <div class="profile-menu-footer">
      <button type="button" class="profile-menu-item profile-menu-logout" onclick="closeProfileMenu(); logoutUser();">
        <span class="profile-menu-icon">🚪</span>
        <div class="profile-menu-item-text">
          <div class="profile-menu-item-title">Sign Out</div>
        </div>
      </button>
      <button type="button" class="profile-menu-item profile-menu-delete-account" onclick="closeProfileMenu(); promptDeleteAccount();">
        <span class="profile-menu-icon">🗑️</span>
        <div class="profile-menu-item-text">
          <div class="profile-menu-item-title">Delete Account</div>
        </div>
      </button>
    </div>
  `;
}

function toggleProfileMenu(e) {
  if (e) e.stopPropagation();
  const popover = document.getElementById("profileMenuPopover");
  const backdrop = document.getElementById("profileMenuBackdrop");
  if (!popover) return;

  const isOpen = !popover.classList.contains("hidden") && popover.style.display !== "none";
  if (isOpen) {
    closeProfileMenu();
  } else {
    // Dismiss other open menus
    if (typeof hideAvatarHoverPreview === "function") hideAvatarHoverPreview();
    if (typeof closeTelegramMessageMenu === "function") closeTelegramMessageMenu();
    if (typeof closeNotificationPopover === "function") closeNotificationPopover();

    renderProfileMenu();

    popover.style.display = "flex";
    popover.classList.remove("hidden");
    if (backdrop) {
      backdrop.style.display = "block";
      backdrop.classList.remove("hidden");
    }

    const btn = document.getElementById("navbarProfileBtn");
    if (btn) btn.classList.add("active");

    // Position desktop popover relative to profile button
    if (btn && window.innerWidth > 768) {
      const rect = btn.getBoundingClientRect();
      popover.style.top = `${rect.bottom + 8}px`;
      popover.style.right = `${Math.max(12, window.innerWidth - rect.right)}px`;
      popover.style.left = "auto";
    }
  }
}

function closeProfileMenu() {
  const popover = document.getElementById("profileMenuPopover");
  const backdrop = document.getElementById("profileMenuBackdrop");
  const btn = document.getElementById("navbarProfileBtn");
  if (btn) btn.classList.remove("active");
  if (popover) {
    popover.classList.add("hidden");
    popover.style.display = "none";
  }
  if (backdrop) {
    backdrop.classList.add("hidden");
    backdrop.style.display = "none";
  }
}

function promptDeleteAccount() {
  closeProfileMenu();
  const modal = document.getElementById("deleteAccountModal");
  if (modal) {
    modal.classList.remove("hidden");
    modal.style.display = "flex";
  }
}

function closeDeleteAccountModal() {
  const modal = document.getElementById("deleteAccountModal");
  if (modal) {
    modal.classList.add("hidden");
    modal.style.display = "none";
  }
}

async function confirmDeleteAccount() {
  const btn = document.getElementById("confirmDeleteAccountBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Deleting Account...";
  }

  try {
    const res = await apiFetch("/api/profile/delete-account", {
      method: "DELETE",
    });

    closeDeleteAccountModal();
    localStorage.removeItem("aua_hub_token");
    localStorage.removeItem("aua_hub_user");
    state.user = null;
    state.unreadNotificationCount = 0;
    renderNavbarAuth();
    showToast("Your account, anonymous inbox, and all account data have been deleted.", false);
    switchView("home");
  } catch (err) {
    showToast(err.message || "Failed to delete account.", true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Yes, Delete Account";
    }
  }
}

/* --------------------------------------------------------------------------
   2. <Have-Need> Course Section Exchange
   -------------------------------------------------------------------------- */

let coursesCatalogPromise = null;

async function loadCoursesCatalog(refresh = false, requestedSemester = "") {
  if (!refresh && !requestedSemester && coursesCatalogPromise) {
    return coursesCatalogPromise;
  }
  const run = (async () => {
    try {
      const semQuery = requestedSemester ? `&semester=${encodeURIComponent(requestedSemester)}` : "";
      const url = refresh
        ? `/api/courses?refresh=1&limit=1500${semQuery}`
        : `/api/courses?limit=1500${semQuery}`;
      const data = await apiFetch(url);
      state.courses = data.courses || [];
      state.semesterLabel = data.semester || "Upcoming Semester";
      state.availableSemesters = Array.isArray(data.available_semesters) && data.available_semesters.length
        ? data.available_semesters
        : [state.semesterLabel];
      const pill = document.getElementById("activeSemesterPill");
      if (pill) {
        pill.textContent = `${state.semesterLabel} (${state.courses.length} sections)`;
      }
      return state.courses;
    } catch (err) {
      if (refresh || state.activeView === "have-need" || state.activeView === "scheduler") {
        showToast("Could not load courses catalog: " + err.message, true);
      }
      coursesCatalogPromise = null;
      return state.courses;
    }
  })();
  coursesCatalogPromise = run;
  return run;
}

function ensureCoursesCatalogLoaded() {
  if (state.courses && state.courses.length > 0) {
    return Promise.resolve(state.courses);
  }
  return loadCoursesCatalog(false);
}

async function refreshCoursesFromSonis() {
  showToast("Syncing latest course sections from Jenzabar Sonis...");
  await loadCoursesCatalog(true);
  showToast(`Synced ${state.courses.length} sections for ${state.semesterLabel}!`);
}

const DAY_MAP_SHORT = {
  MON: "M", MONDAY: "M",
  TUE: "T", TUES: "T", TUESDAY: "T",
  WED: "W", WEDNESDAY: "W",
  THU: "TH", THUR: "TH", THURS: "TH", THURSDAY: "TH",
  FRI: "F", FRIDAY: "F",
  SAT: "SAT", SATURDAY: "SAT",
  SUN: "SUN", SUNDAY: "SUN",
};
const DAY_ORDER_LIST = ["M", "T", "W", "TH", "F", "SAT", "SUN"];
const SINGLE_DAY_LABEL = { M: "MON", T: "TUE", W: "WED", TH: "THU", F: "FRI", SAT: "SAT", SUN: "SUN" };

function formatScheduleTimes(raw) {
  if (!raw || typeof raw !== "string" || !raw.trim() || raw.trim().toUpperCase() === "TBA") {
    return "TBA";
  }
  let text = raw.trim();
  text = text.replace(/TUE\/THU\b/gi, "TTH");
  text = text.replace(/MON\/WED\/FRI\b/gi, "MWF");
  text = text.replace(/MON\/WED\b/gi, "MW");
  if (text.includes("MWF") || text.includes("TTH")) {
    return text;
  }

  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  const parsed = [];
  for (const p of parts) {
    const match = p.match(/^([A-Za-z/]+)\s+(.+)$/);
    if (match) {
      const dayStr = match[1].toUpperCase();
      const timeStr = match[2].trim();
      const rawDays = dayStr.split(/[/,\s]+/).map((d) => d.trim()).filter(Boolean);
      const days = [];
      for (const d of rawDays) {
        if (DAY_MAP_SHORT[d]) {
          days.push(DAY_MAP_SHORT[d]);
        } else if (d) {
          days.push(d);
        }
      }
      parsed.push({ days, timeStr });
    } else {
      return text;
    }
  }

  const timeGroups = new Map();
  for (const { days, timeStr } of parsed) {
    const tNorm = timeStr.replace(/\s*-\s*/g, "-");
    if (!timeGroups.has(tNorm)) {
      timeGroups.set(tNorm, []);
    }
    const currentList = timeGroups.get(tNorm);
    for (const d of days) {
      if (!currentList.includes(d)) {
        currentList.push(d);
      }
    }
  }

  const formattedGroups = [];
  for (const [tNorm, dList] of timeGroups.entries()) {
    dList.sort((a, b) => {
      const idxA = DAY_ORDER_LIST.indexOf(a);
      const idxB = DAY_ORDER_LIST.indexOf(b);
      return (idxA !== -1 ? idxA : 99) - (idxB !== -1 ? idxB : 99);
    });

    let dayCode = "";
    const key = dList.join(",");
    if (key === "M,W,F") {
      dayCode = "MWF";
    } else if (key === "T,TH") {
      dayCode = "TTH";
    } else if (key === "M,W") {
      dayCode = "MW";
    } else if (key === "M,F") {
      dayCode = "MF";
    } else if (key === "W,F") {
      dayCode = "WF";
    } else if (key === "M,T,W,TH,F") {
      dayCode = "MTWTHF";
    } else if (dList.length === 1) {
      dayCode = SINGLE_DAY_LABEL[dList[0]] || dList[0];
    } else {
      dayCode = dList.map((d) => SINGLE_DAY_LABEL[d] || d).join(", ");
    }
    formattedGroups.push(`${dayCode} ${tNorm}`);
  }

  return formattedGroups.join(", ");
}

function openCourseDropdown(kind) {
  const inputVal = document.getElementById(`${kind}CourseSearch`)?.value || "";
  filterCourseDropdown(kind, inputVal);
}

function filterCourseDropdown(kind, query) {
  const dropdown = document.getElementById(`${kind}CourseDropdown`);
  if (!dropdown) return;

  if (!state.courses || state.courses.length === 0) {
    dropdown.innerHTML = `<div style="padding:12px; color:var(--text-secondary); font-size:13px;">Loading course sections...</div>`;
    dropdown.classList.add("open");
    ensureCoursesCatalogLoaded().then((loaded) => {
      if (!loaded || loaded.length === 0) {
        dropdown.innerHTML = `<div style="padding:12px; color:var(--text-secondary); font-size:13px;">No course sections available right now.</div>`;
        return;
      }
      const latestQ = document.getElementById(`${kind}CourseSearch`)?.value ?? query ?? "";
      filterCourseDropdown(kind, latestQ);
    });
    return;
  }

  const q = (query || "").trim().toLowerCase();
  const matches = state.courses
    .filter((c) => {
      if (!q) return true;
      const hay = `${c.course_code} ${c.course_title} ${c.section} ${c.instructor} ${c.schedule_times}`.toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 40);

  if (matches.length === 0) {
    dropdown.innerHTML = `<div style="padding:12px; color:var(--text-secondary); font-size:13px;">No matching course sections found.</div>`;
  } else {
    dropdown.innerHTML = matches
      .map(
        (c) => `
        <div class="course-option" onclick="selectCourseOption('${kind}', ${c.id})">
          <div class="course-option-title">
            <span style="color:var(--neon-blue-bright);">${escapeHtml(c.course_code)}</span>
            <span style="opacity:0.85;">[Sec ${escapeHtml(c.section)}]</span> — ${escapeHtml(c.course_title)}
          </div>
          <div class="course-option-meta">
            ${escapeHtml(c.instructor)} &bull; 🕒 ${escapeHtml(formatScheduleTimes(c.schedule_times))}
          </div>
        </div>
      `
      )
      .join("");
  }
  dropdown.classList.add("open");
}

function selectCourseOption(kind, courseId) {
  const course = state.courses.find((c) => c.id === courseId);
  if (!course) return;
  if (kind === "have") {
    state.selectedHaveCourse = course;
  } else {
    state.selectedNeedCourse = course;
  }
  const dropdown = document.getElementById(`${kind}CourseDropdown`);
  if (dropdown) dropdown.classList.remove("open");
  document.getElementById(`${kind}CourseSearch`).value = "";
  renderSelectedCourseChip(kind);
}

function clearSelectedCourse(kind) {
  if (kind === "have") {
    state.selectedHaveCourse = null;
  } else {
    state.selectedNeedCourse = null;
  }
  renderSelectedCourseChip(kind);
}

function renderSelectedCourseChip(kind) {
  const container = document.getElementById(`${kind}SelectedContainer`);
  if (!container) return;
  const c = kind === "have" ? state.selectedHaveCourse : state.selectedNeedCourse;
  if (!c) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `
    <div class="selected-course-chip">
      <div>
        <div style="font-size:13.5px; font-weight:800; color:var(--text-white);">
          <span style="color:var(--neon-blue-bright);">${escapeHtml(c.course_code)}</span> (Sec ${escapeHtml(c.section)}) — ${escapeHtml(c.course_title)}
        </div>
        <div style="font-size:12px; color:var(--text-secondary); margin-top:2px;">
          ${escapeHtml(c.instructor)} &bull; 🕒 ${escapeHtml(formatScheduleTimes(c.schedule_times))}
        </div>
      </div>
      <button type="button" class="btn-glass" style="padding:3px 9px; font-size:12px;" onclick="clearSelectedCourse('${kind}')">&times;</button>
    </div>
  `;
}

// Close course dropdowns when clicking outside
document.addEventListener("click", (ev) => {
  if (!ev.target.closest(".course-picker-wrapper")) {
    document.querySelectorAll(".course-dropdown").forEach((d) => d.classList.remove("open"));
  }
});

async function loadHaveNeedPosts() {
  const q = (document.getElementById("hnFeedSearch")?.value || "").trim();
  const mineParam = state.hnOnlyMine ? "&mine=1" : "";
  try {
    const [data] = await Promise.all([
      apiFetch(`/api/have-need?q=${encodeURIComponent(q)}${mineParam}`),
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
    const anonCheck = document.getElementById("hnAnonymousCheckbox");
    if (anonCheck && anonCheck.checked) {
      applyLiveInviteLinkUpdate(state.hnPersistentInviteLink, "loaded", false);
      startHaveNeedInviteWatcher();
    }
  } catch (err) {
    if (state.hnOnlyMine && !state.user) {
      openAuthModal("login");
      setHaveNeedFilter(false);
      return;
    }
    showToast(err.message, true);
  }
}

function isBotInviteOrInboxLink(val) {
  const clean = (val || "").trim().toLowerCase();
  return (
    clean.includes("t.me/aua_anonymous_bot?start=chat_") ||
    clean.includes("t.me/aua_anonymous_bot?start=msg_")
  );
}

let _hnInviteWatcherTimer = null;

async function ensureHaveNeedPersistentInviteLoaded(forceRefresh = false) {
  if (!state.user) {
    state.hnPersistentInviteLink = null;
    state.hnInviteInfoLoaded = false;
    return null;
  }
  if (!forceRefresh && state.hnInviteInfoLoaded && state.hnPersistentInviteLink) {
    return state.hnPersistentInviteLink;
  }
  try {
    const res = await apiFetch("/api/anonymous/invite-link");
    if (res && res.ok) {
      const prevLink = state.hnPersistentInviteLink;
      state.hnPersistentInviteLink = res.persistent_invite_link || null;
      state.hnInviteInfoLoaded = true;
      if (state.user && typeof res.is_bot_synced === "boolean") {
        state.user.is_bot_synced = res.is_bot_synced;
      }
      if (state.hnPersistentInviteLink && state.hnPersistentInviteLink !== prevLink) {
        applyLiveInviteLinkUpdate(state.hnPersistentInviteLink, "polled", Boolean(prevLink !== state.hnPersistentInviteLink));
      }
      return state.hnPersistentInviteLink;
    }
  } catch { }
  return state.hnPersistentInviteLink;
}

function applyLiveInviteLinkUpdate(inviteLink, action = "created", showLiveToast = true) {
  state.hnPersistentInviteLink = inviteLink || null;
  state.hnInviteInfoLoaded = true;
  if (state.user && inviteLink) {
    state.user.is_bot_synced = true;
  }

  const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
  const dmInput = document.getElementById("hnContactDm");
  const isAnonChecked = Boolean(anonCheckbox && anonCheckbox.checked);

  if (inviteLink && dmInput) {
    const curVal = (dmInput.value || "").trim();
    const shouldAutoPaste =
      isAnonChecked &&
      (!curVal || curVal === state.hnSavedNamedContactDm || isBotInviteOrInboxLink(curVal));

    if (shouldAutoPaste && curVal !== inviteLink) {
      if (curVal && !isBotInviteOrInboxLink(curVal)) {
        state.hnSavedNamedContactDm = curVal;
      }
      dmInput.value = inviteLink;
      if (showLiveToast) {
        showToast("♾️ Detected your /invite link from @aua_anonymous_bot & pasted automatically!");
      }
    }
  } else if (action === "destroyed" && dmInput && isAnonChecked) {
    const curVal = (dmInput.value || "").trim();
    if (isBotInviteOrInboxLink(curVal)) {
      dmInput.value = inviteLink || "";
    }
  }

  if (isAnonChecked) {
    renderHaveNeedAnonInviteHelper(true);
  }
}

function startHaveNeedInviteWatcher() {
  stopHaveNeedInviteWatcher();
  _hnInviteWatcherTimer = setInterval(() => {
    const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
    if (!state.user || !anonCheckbox || !anonCheckbox.checked || state.activeView !== "have-need") {
      return;
    }
    if (document.visibilityState === "visible") {
      ensureHaveNeedPersistentInviteLoaded(true);
    }
  }, 3500);
}

function stopHaveNeedInviteWatcher() {
  if (_hnInviteWatcherTimer) {
    clearInterval(_hnInviteWatcherTimer);
    _hnInviteWatcherTimer = null;
  }
}

window.addEventListener("focus", () => {
  const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
  if (state.user && anonCheckbox && anonCheckbox.checked) {
    ensureHaveNeedPersistentInviteLoaded(true);
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
    if (state.user && anonCheckbox && anonCheckbox.checked) {
      ensureHaveNeedPersistentInviteLoaded(true);
    }
  }
});

function fillHaveNeedContactWithInvite(inviteLink) {
  const inp = document.getElementById("hnContactDm");
  if (!inp || !inviteLink) return;
  const cur = (inp.value || "").trim();
  if (cur && !isBotInviteOrInboxLink(cur)) {
    state.hnSavedNamedContactDm = cur;
  }
  inp.value = inviteLink;
  renderHaveNeedAnonInviteHelper(true);
}

async function generateAndFillPersistentInviteLink() {
  if (!state.user) {
    openAuthModal("login");
    return;
  }
  const btn = document.getElementById("hnGenerateInviteBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Generating /invite link...";
  }
  try {
    const res = await apiFetch("/api/anonymous/invite-link", { method: "POST" });
    if (res && res.ok && res.persistent_invite_link) {
      state.hnPersistentInviteLink = res.persistent_invite_link;
      state.hnInviteInfoLoaded = true;
      fillHaveNeedContactWithInvite(res.persistent_invite_link);
      showToast(
        res.created_new
          ? "♾️ Created & auto-filled your unexpirable /invite link!"
          : "♾️ Loaded & auto-filled your unexpirable /invite link!"
      );
    }
  } catch (err) {
    showToast(err.message || "Could not generate /invite link.", true);
    renderHaveNeedAnonInviteHelper(true);
  }
}

function renderHaveNeedAnonInviteHelper(isAnon) {
  const helper = document.getElementById("hnAnonInviteHelper");
  const toggleLabel = document.getElementById("hnAnonToggleLabel");
  const dmLabel = document.getElementById("hnContactDmLabel");
  const dmHint = document.getElementById("hnContactDmHint");
  const dmInput = document.getElementById("hnContactDm");

  if (toggleLabel) {
    toggleLabel.classList.toggle("active", Boolean(isAnon));
  }
  if (dmLabel) {
    dmLabel.textContent = isAnon
      ? "Anonymous Contact Method (/invite Link or Custom)"
      : "Telegram DM / Contact Method";
  }
  if (dmInput) {
    dmInput.placeholder = isAnon
      ? "https://t.me/aua_anonymous_bot?start=chat_... or custom contact"
      : "e.g. @your_username or t.me/your_username";
  }
  if (dmHint) {
    dmHint.textContent = isAnon
      ? "You can edit or replace this contact method anytime before publishing."
      : "Students who match your swap will contact you here.";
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

  const inviteLink = state.hnPersistentInviteLink;
  const currentVal = (dmInput?.value || "").trim();
  const isSynced = Boolean(state.user && (state.user.is_bot_synced || state.user.telegram_user_id));

  if (inviteLink) {
    const isUsingInvite = currentVal === inviteLink;
    helper.innerHTML = `
      <div class="hn-invite-banner hn-invite-banner-ready">
        <div class="hn-invite-banner-text">
          <span>♾️</span>
          <div>
            <b>${isUsingInvite ? "Auto-filled your unexpirable /invite link" : "Your unexpirable /invite link is ready"}</b>
            <div class="hn-invite-banner-sub">
              Students who click this link open an anonymous 1-on-1 chat with you inside <b>@aua_anonymous_bot</b>. You can freely edit the contact field above.
            </div>
          </div>
        </div>
        ${!isUsingInvite
          ? `<button type="button" class="btn-glass btn-sm" onclick="fillHaveNeedContactWithInvite('${escapeHtml(inviteLink)}')">Paste My /invite Link</button>`
          : ""
        }
      </div>
    `;
    return;
  }

  if (isSynced) {
    helper.innerHTML = `
      <div class="hn-invite-banner hn-invite-banner-action">
        <div class="hn-invite-banner-text">
          <span>🤖</span>
          <div>
            <b>Create an unexpirable <code>/invite</code> link for anonymous DMs</b>
            <div class="hn-invite-banner-sub">
              Your account is synced with <b>@aua_anonymous_bot</b>. Generate a reusable <code>/invite</code> link in 1 click (or type any contact info you prefer above).
            </div>
          </div>
        </div>
        <div class="hn-invite-banner-actions">
          <button type="button" id="hnGenerateInviteBtn" class="btn-illuminated btn-sm" onclick="generateAndFillPersistentInviteLink()">
            ⚡ Auto-Create &amp; Paste /invite Link
          </button>
          <a href="https://t.me/aua_anonymous_bot" target="_blank" rel="noopener noreferrer" class="btn-glass btn-sm">
            Open Bot ↗
          </a>
        </div>
      </div>
    `;
    return;
  }

  helper.innerHTML = `
    <div class="hn-invite-banner hn-invite-banner-prompt">
      <div class="hn-invite-banner-text">
        <span>🎭</span>
        <div>
          <b>Suggested: Use an <code>/invite</code> link from @aua_anonymous_bot</b>
          <div class="hn-invite-banner-sub">
            Open <a href="https://t.me/aua_anonymous_bot" target="_blank" rel="noopener noreferrer" style="color:var(--neon-blue-bright);font-weight:700;">@aua_anonymous_bot</a>
            and send <code>/invite</code> (choose <b>♾️ Persistent Link</b>) to get an anonymous chat link, then paste it above — or
            <a href="#anonymous" onclick="switchView('anonymous'); setAnonSubtab('inbox'); return false;" style="color:var(--neon-blue-bright);font-weight:700;">/sync your account</a>
            so AUA Hub auto-fills it for you!
          </div>
        </div>
      </div>
      <div class="hn-invite-banner-actions">
        <a href="https://t.me/aua_anonymous_bot" target="_blank" rel="noopener noreferrer" class="btn-illuminated btn-sm">
          🤖 Open @aua_anonymous_bot (/invite) ↗
        </a>
      </div>
    </div>
  `;
}

async function handleHaveNeedAnonymousToggle(checked) {
  const isAnon = Boolean(checked);
  const dmInput = document.getElementById("hnContactDm");
  const curVal = (dmInput?.value || "").trim();

  if (isAnon) {
    if (curVal && !isBotInviteOrInboxLink(curVal)) {
      state.hnSavedNamedContactDm = curVal;
    }
    if (state.hnPersistentInviteLink && dmInput && (!curVal || curVal === state.hnSavedNamedContactDm)) {
      dmInput.value = state.hnPersistentInviteLink;
    }
    renderHaveNeedAnonInviteHelper(true);
    startHaveNeedInviteWatcher();
    const inviteLink = await ensureHaveNeedPersistentInviteLoaded(true);
    if (inviteLink && dmInput) {
      const nowVal = (dmInput.value || "").trim();
      if (!nowVal || nowVal === state.hnSavedNamedContactDm || isBotInviteOrInboxLink(nowVal)) {
        dmInput.value = inviteLink;
      }
    } else if (dmInput && curVal && curVal === state.hnSavedNamedContactDm && curVal.startsWith("@")) {
      // Clear personal @username when switching to anonymous mode so they don't accidentally expose it
      dmInput.value = "";
    }
    renderHaveNeedAnonInviteHelper(true);
  } else {
    stopHaveNeedInviteWatcher();
    if (dmInput) {
      if (isBotInviteOrInboxLink(curVal) || !curVal) {
        dmInput.value = state.hnSavedNamedContactDm || "";
      }
    }
    renderHaveNeedAnonInviteHelper(false);
  }
}

function setHaveNeedFilter(onlyMine) {
  if (onlyMine && !state.user) {
    showToast("Please sign in to view and manage your own posts.", true);
    openAuthModal("login");
    return;
  }
  state.hnOnlyMine = onlyMine;
  document.getElementById("hnTabAll").classList.toggle("active", !onlyMine);
  document.getElementById("hnTabMine").classList.toggle("active", onlyMine);
  loadHaveNeedPosts();
}

function formatContactLink(dm) {
  const clean = (dm || "").trim();
  const lower = clean.toLowerCase();
  if (
    lower.includes("t.me/aua_anonymous_bot?start=chat_") ||
    lower.includes("t.me/aua_anonymous_bot?start=msg_")
  ) {
    const url = clean.startsWith("http") ? clean : `https://${clean.replace(/^\/+/, "")}`;
    const label = lower.includes("start=chat_")
      ? "🎭 Anonymous Chat ↗"
      : "🎭 Anonymous Inbox ↗";
    return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="btn-illuminated hn-contact-btn hn-anon-bot-btn" title="Connect anonymously via @aua_anonymous_bot">${label}</a>`;
  }
  if (clean.startsWith("@")) {
    const handle = clean.slice(1);
    return `<a href="https://t.me/${encodeURIComponent(handle)}" target="_blank" rel="noopener noreferrer" class="btn-illuminated hn-contact-btn">💬 DM ${escapeHtml(clean)}</a>`;
  }
  if (clean.startsWith("https://t.me/") || clean.startsWith("http://t.me/") || clean.startsWith("t.me/")) {
    const url = clean.startsWith("http") ? clean : `https://${clean}`;
    return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="btn-illuminated hn-contact-btn">💬 Contact on Telegram ↗</a>`;
  }
  return `<span class="semester-pill hn-contact-pill">${escapeHtml(clean)}</span>`;
}

function renderHaveNeedPosts() {
  const container = document.getElementById("haveNeedList");
  if (!container) return;

  if (state.hnPosts.length === 0) {
    container.innerHTML = `
      <div class="glass-card" style="text-align:center; padding:42px 20px;">
        <div style="font-size:36px; margin-bottom:10px;">🔄</div>
        <h3 style="font-size:18px; font-weight:700;">No Have-Need Exchanges Found</h3>
        <p style="color:var(--text-secondary); font-size:13.5px; margin-top:4px;">
          ${state.hnOnlyMine ? "You haven't posted any course swaps yet." : "Be the first to post a course section swap on the left!"}
        </p>
      </div>
    `;
    return;
  }

  const myOwnPosts = state.hnPosts.filter((item) => item.is_owner);

  container.innerHTML = state.hnPosts
    .map((p) => {
      const hc = p.have_course || {};
      const nc = p.need_course || {};
      const isAnon = Boolean(p.is_anonymous || p.author?.is_anonymous);
      const authorObj = {
        id: isAnon ? null : (p.author?.id || p.web_user_id),
        name: isAnon ? "Anonymous Student" : (p.author?.name || "AUA Student"),
        avatar_url: isAnon ? "" : (p.author?.avatar_url || ""),
        bio: isAnon ? "" : (p.author?.bio || ""),
        inbox_link: isAnon ? "" : (p.author?.inbox_link || ""),
        is_bot_synced: isAnon ? false : p.author?.is_bot_synced,
        is_alumni: isAnon ? false : p.author?.is_alumni,
      };
      const emailEnabled = p.notify_email !== false;
      const isReciprocalMatch =
        !p.is_owner &&
        myOwnPosts.some(
          (mine) =>
            mine.have_course?.id &&
            mine.need_course?.id &&
            mine.have_course.id === nc.id &&
            mine.need_course.id === hc.id
        );

      const matchBannerHtml = isReciprocalMatch
        ? `<div class="hn-direct-match-banner">⚡ Direct Course Swap Match for Your Listing!</div>`
        : "";

      const authorAvatarHtml = isAnon
        ? `
          <span class="user-avatar-circle user-avatar-md anon-mask-avatar" title="Anonymous Student">
            <span class="user-avatar-fallback">🎭</span>
          </span>
        `
        : renderAvatarCircleHtml(authorObj, "user-avatar-md", true);

      const authorTitleHtml = isAnon
        ? `<div class="hn-card-author-title"><span class="hn-author-name hn-author-anon">Anonymous Student</span></div>`
        : `<div class="hn-card-author-title">${renderClickableUserNameHtml(authorObj, "hn-author-name")}</div>`;

      const authorSubBadgesHtml = `
        ${isAnon ? `<span class="hn-meta-pill hn-meta-pill-anon">🎭 Anonymous</span>` : ""}
        ${p.is_owner ? `<span class="hn-meta-pill hn-meta-pill-owner">Your Listing</span>` : ""}
      `;

      const ownerControls = p.is_owner
        ? `
          <label class="hn-card-email-pill ${emailEnabled ? "active" : ""}" title="Receive an email when another student matches this course swap">
            <input
              type="checkbox"
              ${emailEnabled ? "checked" : ""}
              onchange="toggleHaveNeedEmailAlert(${p.id}, this.checked)"
            />
            <span>📧 Email if matched</span>
          </label>
          <button class="btn-glass hn-owner-btn" onclick="startEditHaveNeed(${p.id})">✏️ Edit</button>
          <button class="btn-danger-glass hn-owner-btn" onclick="deleteHaveNeed(${p.id})">🗑️ Remove</button>
        `
        : "";

      return `
        <div class="glass-card" id="hn-post-${p.id}" data-hn-post-id="${p.id}">
          ${matchBannerHtml}
          <div class="hn-card-header">
            <div class="hn-card-author">
              ${authorAvatarHtml}
              <div class="hn-card-author-meta">
                ${authorTitleHtml}
                <div class="hn-card-author-sub">
                  <span>${formatDateTime(p.created_at)}</span>
                  ${authorSubBadgesHtml}
                </div>
              </div>
            </div>
            <div class="hn-card-actions">
              ${formatContactLink(p.contact_dm)}
              ${ownerControls}
            </div>
          </div>

          <div class="hn-exchange-row">
            <div class="hn-course-box have-box">
              <div class="hn-badge-label">📘 HAVE</div>
              <div style="font-size:15px; font-weight:800; color:var(--text-white);">
                ${escapeHtml(hc.course_code)} <span style="color:var(--neon-blue-bright);">[Sec ${escapeHtml(hc.section)}]</span>
              </div>
              <div style="font-size:13px; color:var(--text-ice); margin-top:2px;">${escapeHtml(hc.course_title)}</div>
              <div style="font-size:12px; color:var(--text-secondary); margin-top:6px;">
                ${escapeHtml(hc.instructor)}<br/>🕒 ${escapeHtml(formatScheduleTimes(hc.schedule_times))}
              </div>
            </div>

            <div class="hn-swap-arrow">⇄</div>

            <div class="hn-course-box need-box">
              <div class="hn-badge-label">📗 NEED</div>
              <div style="font-size:15px; font-weight:800; color:var(--text-white);">
                ${escapeHtml(nc.course_code)} <span style="color:var(--emerald);">[Sec ${escapeHtml(nc.section)}]</span>
              </div>
              <div style="font-size:13px; color:var(--text-ice); margin-top:2px;">${escapeHtml(nc.course_title)}</div>
              <div style="font-size:12px; color:var(--text-secondary); margin-top:6px;">
                ${escapeHtml(nc.instructor)}<br/>🕒 ${escapeHtml(formatScheduleTimes(nc.schedule_times))}
              </div>
            </div>
          </div>

          ${p.notes
          ? `<div style="margin-top:8px; padding:8px 12px; border-radius:8px; background:rgba(56,189,248,0.07); font-size:12.5px; color:var(--text-ice);">💬 <b>Note:</b> ${escapeHtml(p.notes)}</div>`
          : ""
        }
        </div>
      `;
    })
    .join("");
}

async function toggleHaveNeedEmailAlert(postId, enabled) {
  try {
    const res = await apiFetch(`/api/have-need/${postId}`, {
      method: "PUT",
      body: JSON.stringify({ notify_email: Boolean(enabled) }),
    });
    const post = state.hnPosts.find((p) => p.id === postId);
    if (post) {
      post.notify_email = res?.post?.notify_email !== undefined ? Boolean(res.post.notify_email) : Boolean(enabled);
    }
    renderHaveNeedPosts();
    showToast(
      enabled
        ? "📧 You will receive an email if a matching course swap is found!"
        : "Email alerts turned off for this swap (in-app notifications remain active)."
    );
  } catch (err) {
    showToast(err.message || "Could not update email alert preference.", true);
    loadHaveNeedPosts();
  }
}

async function submitHaveNeedForm(e) {
  e.preventDefault();
  if (!state.user) {
    showToast("Please sign in with your @edu.aua.am account to post a course swap.", true);
    openAuthModal("login");
    return;
  }
  if (!state.selectedHaveCourse || !state.selectedNeedCourse) {
    showToast("Please select both the course section you HAVE and the one you NEED.", true);
    return;
  }

  const editingId = document.getElementById("hnEditingPostId").value;
  const contact_dm = document.getElementById("hnContactDm").value.trim();
  const notes = document.getElementById("hnNotes").value.trim();
  const notifyCheckbox = document.getElementById("hnNotifyEmailCheckbox");
  const notify_email = notifyCheckbox ? Boolean(notifyCheckbox.checked) : true;
  const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
  const is_anonymous = anonCheckbox ? Boolean(anonCheckbox.checked) : false;

  const payload = {
    have_course_id: state.selectedHaveCourse.id,
    need_course_id: state.selectedNeedCourse.id,
    contact_dm,
    notes,
    notify_email,
    is_anonymous,
  };

  try {
    let resData = null;
    if (editingId) {
      resData = await apiFetch(`/api/have-need/${editingId}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      showToast("Your Have-Need listing has been updated!");
    } else {
      resData = await apiFetch("/api/have-need", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast("Have-Need exchange published! 🚀");
    }
    if (resData && Number(resData.matches_count) > 0) {
      showToast(
        `🎉 Found ${resData.matches_count} matching course swap(s)! Check your notifications 🔔${notify_email ? " & email 📧" : ""}!`
      );
      loadNotifications();
    }
    resetHaveNeedForm();
    loadHaveNeedPosts();
  } catch (err) {
    showToast(err.message, true);
  }
}

function startEditHaveNeed(postId) {
  const post = state.hnPosts.find((p) => p.id === postId);
  if (!post) return;
  openMobileFormPanel("hnFormPanel", "hnMobileFormToggleBtn", "Hide Course Swap Form");
  document.getElementById("hnEditingPostId").value = String(post.id);
  document.getElementById("hnFormTitle").textContent = "Edit Your Course Swap";
  document.getElementById("hnSubmitBtn").textContent = "Save Changes";
  document.getElementById("hnCancelEditBtn").style.display = "inline-flex";

  state.selectedHaveCourse = post.have_course;
  state.selectedNeedCourse = post.need_course;
  renderSelectedCourseChip("have");
  renderSelectedCourseChip("need");

  const isAnon = Boolean(post.is_anonymous || post.author?.is_anonymous);
  const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
  if (anonCheckbox) {
    anonCheckbox.checked = isAnon;
  }
  document.getElementById("hnContactDm").value = post.contact_dm || "";
  document.getElementById("hnNotes").value = post.notes || "";
  renderHaveNeedAnonInviteHelper(isAnon);
  const notifyCheckbox = document.getElementById("hnNotifyEmailCheckbox");
  if (notifyCheckbox) {
    notifyCheckbox.checked = post.notify_email !== false;
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetHaveNeedForm() {
  document.getElementById("hnEditingPostId").value = "";
  document.getElementById("hnFormTitle").textContent = "Post a Course Swap";
  document.getElementById("hnSubmitBtn").textContent = "Publish Have-Need";
  document.getElementById("hnCancelEditBtn").style.display = "none";
  state.selectedHaveCourse = null;
  state.selectedNeedCourse = null;
  state.hnSavedNamedContactDm = "";
  renderSelectedCourseChip("have");
  renderSelectedCourseChip("need");
  const anonCheckbox = document.getElementById("hnAnonymousCheckbox");
  if (anonCheckbox) {
    anonCheckbox.checked = false;
  }
  document.getElementById("hnContactDm").value = "";
  document.getElementById("hnNotes").value = "";
  renderHaveNeedAnonInviteHelper(false);
  const notifyCheckbox = document.getElementById("hnNotifyEmailCheckbox");
  if (notifyCheckbox) {
    notifyCheckbox.checked = true;
  }
  closeMobileFormPanel("hnFormPanel", "hnMobileFormToggleBtn", "+ Post a Course Swap");
}

async function deleteHaveNeed(postId) {
  if (!confirm("Remove this Have-Need listing?")) return;
  try {
    await apiFetch(`/api/have-need/${postId}`, { method: "DELETE" });
    showToast("Have-Need post removed.");
    loadHaveNeedPosts();
  } catch (err) {
    showToast(err.message, true);
  }
}

/* --------------------------------------------------------------------------
   3. <Anonymous> Indexed Posts & Synced Bot Inbox
   -------------------------------------------------------------------------- */

let anonSearchDebounceTimer = null;
function handleAnonPostsSearch(val) {
  const clearBtn = document.getElementById("anonPostsSearchClear");
  if (clearBtn) clearBtn.style.display = val ? "block" : "none";
  clearTimeout(anonSearchDebounceTimer);
  anonSearchDebounceTimer = setTimeout(() => {
    state.anonPostsSearch = (val || "").trim();
    if (state.anonPostsSearch) {
      trackWebEvent("search_anon_posts", state.anonPostsSearch);
    }
    loadAnonymousPosts(1);
  }, 220);
}

function clearAnonPostsSearch() {
  const inp = document.getElementById("anonPostsSearchInput");
  const clearBtn = document.getElementById("anonPostsSearchClear");
  if (inp) inp.value = "";
  if (clearBtn) clearBtn.style.display = "none";
  state.anonPostsSearch = "";
  loadAnonymousPosts(1);
}

let inboxSearchDebounceTimer = null;
function handleInboxSearch(val) {
  const clearBtn = document.getElementById("inboxSearchClear");
  if (clearBtn) clearBtn.style.display = val ? "block" : "none";
  clearTimeout(inboxSearchDebounceTimer);
  inboxSearchDebounceTimer = setTimeout(() => {
    state.inboxSearch = (val || "").trim();
    if (state.inboxSearch) {
      trackWebEvent("search_inbox", state.inboxSearch);
    }
    loadAnonymousInbox();
  }, 220);
}

function clearInboxSearch() {
  const inp = document.getElementById("inboxSearchInput");
  const clearBtn = document.getElementById("inboxSearchClear");
  if (inp) inp.value = "";
  if (clearBtn) clearBtn.style.display = "none";
  state.inboxSearch = "";
  loadAnonymousInbox();
}

function switchAnonymousSubtab(subtab) {
  const validSubtab = subtab === "inbox" || subtab === "groups" ? subtab : "posts";
  state.anonSubtab = validSubtab;

  document.getElementById("anonTabPosts")?.classList.toggle("active", validSubtab === "posts");
  document.getElementById("anonTabInbox")?.classList.toggle("active", validSubtab === "inbox");
  document.getElementById("anonTabGroups")?.classList.toggle("active", validSubtab === "groups");

  const postsView = document.getElementById("anonPostsView");
  const inboxView = document.getElementById("anonInboxView");
  const groupsView = document.getElementById("anonGroupsView");

  if (postsView) postsView.style.display = validSubtab === "posts" ? "block" : "none";
  if (inboxView) inboxView.style.display = validSubtab === "inbox" ? "block" : "none";
  if (groupsView) groupsView.style.display = validSubtab === "groups" ? "block" : "none";

  const instrEl = document.getElementById("anonPostInstruction");
  const botUser = state.anonGroupsBotUsername || "aua_anonymous_bot";
  if (instrEl) {
    if (validSubtab === "groups") {
      instrEl.innerHTML = `Create or join anonymous multi-party group chats via <a href="https://t.me/${escapeHtml(botUser)}?start=groups" target="_blank" rel="noopener noreferrer" style="color:var(--neon-blue-bright); font-weight:700;">@${escapeHtml(botUser)}</a> using <code>/groups</code>.`;
    } else if (validSubtab === "inbox") {
      instrEl.innerHTML = `Receive personal anonymous messages via <a href="https://t.me/${escapeHtml(botUser)}" target="_blank" rel="noopener noreferrer" style="color:var(--neon-blue-bright); font-weight:700;">@${escapeHtml(botUser)}</a> using <code>/link</code> and <code>/sync</code>.`;
    } else {
      instrEl.innerHTML = `Post via <a href="https://t.me/${escapeHtml(botUser)}" target="_blank" rel="noopener noreferrer" style="color:var(--neon-blue-bright); font-weight:700;">@${escapeHtml(botUser)}</a> (<code>/post</code>) or <a href="https://drop.auahub.am" target="_blank" rel="noopener noreferrer" title="Post without Telegram or login — Tor supported" style="color:var(--neon-blue-bright); font-weight:700;">🧅 Web / Tor Drop &nearr;</a> <span style="color:var(--text-muted); font-size:12px;">(no Telegram or login &bull; Tor supported)</span>`;
    }
  }

  stopAnonGroupsAutoRefresh();
  if (validSubtab === "posts") {
    loadAnonymousPosts(state.anonPostsPage);
  } else if (validSubtab === "inbox") {
    loadAnonymousInbox();
  } else if (validSubtab === "groups") {
    loadAnonymousGroupChats(false);
    startAnonGroupsAutoRefresh();
  }
}

let anonGroupsSearchDebounceTimer = null;

function handleAnonGroupsSearch(val) {
  const clearBtn = document.getElementById("anonGroupsSearchClear");
  if (clearBtn) clearBtn.style.display = val ? "block" : "none";
  clearTimeout(anonGroupsSearchDebounceTimer);
  anonGroupsSearchDebounceTimer = setTimeout(() => {
    state.anonGroupsSearch = (val || "").trim();
    loadAnonymousGroupChats(false);
  }, 220);
}

function clearAnonGroupsSearch() {
  const inp = document.getElementById("anonGroupsSearchInput");
  const clearBtn = document.getElementById("anonGroupsSearchClear");
  if (inp) inp.value = "";
  if (clearBtn) clearBtn.style.display = "none";
  state.anonGroupsSearch = "";
  loadAnonymousGroupChats(false);
}

function handleAnonGroupsOpenOnlyChange(checked) {
  state.anonGroupsOpenOnly = Boolean(checked);
  const pill = document.querySelector(".anon-groups-open-filter");
  if (pill) pill.classList.toggle("active", state.anonGroupsOpenOnly);
  loadAnonymousGroupChats(false);
}

function selectAnonGroupsCategory(catKey) {
  state.anonGroupsCategory = catKey || "all";
  renderAnonGroupsCategoryBar();
  loadAnonymousGroupChats(false);
}

function _formatAnonGroupActivity(secondsSince) {
  if (secondsSince === null || secondsSince === undefined || Number.isNaN(Number(secondsSince))) {
    return "";
  }
  const sec = Math.max(0, Math.floor(Number(secondsSince)));
  if (sec < 60) return "Active just now";
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `Last msg ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Last msg ${hrs}h ago`;
}

function renderAnonGroupsCategoryBar() {
  const bar = document.getElementById("anonGroupsCategoryBar");
  if (!bar) return;

  const categories =
    Array.isArray(state.anonGroupsCategories) && state.anonGroupsCategories.length > 0
      ? state.anonGroupsCategories
      : [
          { key: "discussion", label: "Discussion", emoji: "💬", short_label: "Discussion" },
          { key: "debate", label: "Debate", emoji: "⚖️", short_label: "Debate" },
          { key: "killing_time", label: "Killing Time", emoji: "⏳", short_label: "Killing Time" },
          { key: "interview_ama", label: "Interview / AMA", emoji: "🎙️", short_label: "AMA" },
          { key: "confessions_vent", label: "Confessions & Vent", emoji: "🤫", short_label: "Confessions" },
          { key: "study_academics", label: "Study & Academics", emoji: "📚", short_label: "Study" },
          { key: "games_trivia", label: "Games & Trivia", emoji: "🎮", short_label: "Games" },
          { key: "interests_fandoms", label: "Interests & Fandoms", emoji: "🎵", short_label: "Interests" },
        ];
  const counts = state.anonGroupsCategoryCounts || {};
  const totalCount = Object.values(counts).reduce((acc, v) => acc + Number(v || 0), 0);
  const activeKey = state.anonGroupsCategory || "all";

  const pills = [
    `<button type="button" class="anon-groups-cat-pill${activeKey === "all" ? " active" : ""}" onclick="selectAnonGroupsCategory('all')">All${totalCount > 0 ? ` <span class="cat-pill-count">${totalCount}</span>` : ""}</button>`,
  ];

  categories.forEach((cat) => {
    const cnt = Number(counts[cat.key] || 0);
    const isActive = activeKey === cat.key;
    pills.push(
      `<button type="button" class="anon-groups-cat-pill cat-pill-${escapeHtml(cat.key)}${isActive ? " active" : ""}" onclick="selectAnonGroupsCategory('${escapeHtml(cat.key)}')">` +
        `<span class="cat-pill-emoji" aria-hidden="true">${escapeHtml(cat.emoji || "")}</span> ` +
        `<span>${escapeHtml(cat.label)}</span>` +
        `${cnt > 0 ? ` <span class="cat-pill-count">${cnt}</span>` : ""}` +
      `</button>`
    );
  });

  bar.innerHTML = pills.join("");
}

function startAnonGroupsAutoRefresh() {
  stopAnonGroupsAutoRefresh();
  state.anonGroupsAutoRefreshTimer = setInterval(() => {
    if (state.activeView === "anonymous" && state.anonSubtab === "groups" && !document.hidden) {
      loadAnonymousGroupChats(false, true);
    }
  }, 30000);
}

function stopAnonGroupsAutoRefresh() {
  if (state.anonGroupsAutoRefreshTimer) {
    clearInterval(state.anonGroupsAutoRefreshTimer);
    state.anonGroupsAutoRefreshTimer = null;
  }
}

function _capitalizeWord(str) {
  const s = String(str || "").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : "";
}

function updateAnonGroupsCountBadge(count) {
  const badge = document.getElementById("anonGroupsCountBadge");
  if (!badge) return;
  const num = Number(count || 0);
  if (num > 0) {
    badge.textContent = String(num);
    badge.classList.remove("hidden");
    badge.hidden = false;
  } else {
    badge.textContent = "0";
    badge.classList.add("hidden");
    badge.hidden = true;
  }
}

async function loadAnonymousGroupChats(isManualRefresh = false, silentBadgeOnly = false) {
  const grid = document.getElementById("anonGroupsGrid");
  const params = new URLSearchParams();
  if (!silentBadgeOnly && state.anonGroupsSearch) {
    params.set("q", state.anonGroupsSearch);
  }
  if (!silentBadgeOnly && state.anonGroupsCategory && state.anonGroupsCategory !== "all") {
    params.set("category", state.anonGroupsCategory);
  }
  if (!silentBadgeOnly && state.anonGroupsOpenOnly) {
    params.set("open_only", "true");
  }
  const qs = params.toString() ? `?${params.toString()}` : "";

  try {
    const data = await apiFetch(`/api/anonymous/groups${qs}`);
    const groups = Array.isArray(data.groups) ? data.groups : [];
    const botUsername = data.bot_username || "aua_anonymous_bot";
    const createUrl = data.create_url || `https://t.me/${encodeURIComponent(botUsername)}?start=groups_create`;
    state.anonGroupsBotUsername = botUsername;

    if (Array.isArray(data.categories) && data.categories.length > 0) {
      state.anonGroupsCategories = data.categories;
    }
    if (data.category_counts && typeof data.category_counts === "object") {
      state.anonGroupsCategoryCounts = data.category_counts;
    }

    const createBtn = document.getElementById("anonGroupsCreateBotBtn");
    if (createBtn) {
      createBtn.href = createUrl;
    }

    const totalActive =
      typeof data.total_active_groups === "number"
        ? data.total_active_groups
        : groups.length;
    updateAnonGroupsCountBadge(totalActive);

    if (silentBadgeOnly && state.anonSubtab !== "groups") {
      return;
    }

    renderAnonGroupsCategoryBar();
    state.anonGroupsList = groups;
    if (!grid) return;

    if (groups.length === 0) {
      const hasFilter = Boolean(
        state.anonGroupsSearch ||
          state.anonGroupsOpenOnly ||
          (state.anonGroupsCategory && state.anonGroupsCategory !== "all")
      );
      grid.innerHTML = `
        <div class="glass-card anon-groups-empty-card">
          <h3 style="font-size:18px; font-weight:700; color:var(--text-white);">
            ${hasFilter ? "No Matching Anonymous Group Chats" : "No Active Anonymous Group Chats Right Now"}
          </h3>
          <p style="color:var(--text-secondary); font-size:13.5px; margin-top:6px; max-width:520px; margin-left:auto; margin-right:auto;">
            ${
              hasFilter
                ? "Try switching category, clearing your search, or unchecking 'Hide full groups'."
                : "Start a multi-party anonymous group chat with categories, quick polls, sticky nicknames, and AI moderation directly inside the Telegram bot."
            }
          </p>
          <div style="margin-top:16px; display:flex; align-items:center; justify-content:center; gap:10px; flex-wrap:wrap;">
            ${
              hasFilter
                ? `<button type="button" class="btn-glass" onclick="selectAnonGroupsCategory('all'); clearAnonGroupsSearch();">Show All Categories</button>`
                : ""
            }
            <a href="${escapeHtml(createUrl)}" target="_blank" rel="noopener noreferrer" class="btn-illuminated">
              + Create Group in @${escapeHtml(botUsername)} &nearr;
            </a>
          </div>
        </div>
      `;
      if (isManualRefresh) showToast("Group chats refreshed.");
      return;
    }

    grid.innerHTML = groups
      .map((g) => {
        const cur = Number(g.current_participants || 0);
        const max = Math.max(1, Number(g.max_participants || 10));
        const isFull = Boolean(g.is_full || cur >= max);
        const pct = Math.min(100, Math.round((cur / max) * 100));

        const catKey = String(g.category || "discussion").toLowerCase();
        const catLabel = g.category_label || "Discussion";
        const catEmoji = g.category_emoji || "💬";
        const isLive = Boolean(g.is_live);
        const activityText = _formatAnonGroupActivity(g.seconds_since_activity);

        const badges = [];
        if (g.ama_host_enabled) {
          badges.push(`<span class="anon-group-req-pill req-ama">🎙️ AMA Host</span>`);
        }
        if (g.verified_only) {
          badges.push(`<span class="anon-group-req-pill req-verified">Verified Only</span>`);
        }
        if (g.allowed_gender) {
          badges.push(
            `<span class="anon-group-req-pill req-filter">Gender: ${escapeHtml(_capitalizeWord(g.allowed_gender))}</span>`
          );
        }
        if (g.allowed_orientation) {
          badges.push(
            `<span class="anon-group-req-pill req-filter">Orientation: ${escapeHtml(_capitalizeWord(g.allowed_orientation))}</span>`
          );
        }
        if (badges.length === 0) {
          badges.push(`<span class="anon-group-req-pill req-open">Open to All</span>`);
        }

        const topicHtml =
          g.current_topic && String(g.current_topic).trim()
            ? `<div class="anon-group-topic-pill"><strong>Topic:</strong> ${escapeHtml(String(g.current_topic).trim())}</div>`
            : "";

        const descHtml =
          g.description && String(g.description).trim()
            ? `<p class="anon-group-card-desc">${escapeHtml(String(g.description).trim())}</p>`
            : "";

        const activityMetaHtml =
          isLive || activityText
            ? `<div class="anon-group-activity-row">
                 ${isLive ? `<span class="anon-group-live-pill"><span class="anon-live-dot" aria-hidden="true"></span>Live</span>` : ""}
                 ${activityText ? `<span class="anon-group-activity-time">${escapeHtml(activityText)}</span>` : ""}
               </div>`
            : "";

        const capacityPillClass = isFull ? "anon-group-cap-pill is-full" : "anon-group-cap-pill";
        const capacityLabel = isFull ? `Full &bull; ${cur} / ${max}` : `${cur} / ${max}`;

        const joinUrl = g.join_url || `https://t.me/${botUsername}?start=group_${g.id}`;
        const ctaHtml = isFull
          ? `<a href="${escapeHtml(joinUrl)}" target="_blank" rel="noopener noreferrer" class="btn-glass anon-group-join-btn is-full-notify">Group Full &bull; Notify if Spot Opens &nearr;</a>`
          : `<a href="${escapeHtml(joinUrl)}" target="_blank" rel="noopener noreferrer" class="btn-illuminated anon-group-join-btn">Join Group &nearr;</a>`;

        return `
          <div class="glass-card anon-group-card${isFull ? " is-full" : ""}" data-anon-group-id="${Number(g.id)}">
            <div>
              <div class="anon-group-card-meta-top">
                <span class="anon-group-cat-badge cat-badge-${escapeHtml(catKey)}">
                  <span aria-hidden="true">${escapeHtml(catEmoji)}</span> ${escapeHtml(catLabel)}
                </span>
                ${activityMetaHtml}
              </div>

              <div class="anon-group-card-head">
                <h3 class="anon-group-card-title">${escapeHtml(g.name)}</h3>
                <span class="${capacityPillClass}">${capacityLabel}</span>
              </div>

              <div class="anon-group-progress-track" aria-hidden="true">
                <div class="anon-group-progress-fill${isFull ? " is-full" : ""}" style="width:${pct}%;"></div>
              </div>

              ${topicHtml}
              ${descHtml}

              <div class="anon-group-req-row">
                ${badges.join("")}
              </div>
            </div>

            <div class="anon-group-card-footer">
              ${ctaHtml}
            </div>
          </div>
        `;
      })
      .join("");

    if (isManualRefresh) showToast("Group chats refreshed.");
  } catch (err) {
    if (!silentBadgeOnly) {
      showToast(err.message || "Failed to load group chats", true);
    }
  }
}

async function loadAnonymousPosts(page = 1) {
  state.anonPostsPage = page;
  const grid = document.getElementById("anonPostsGrid");
  const pag = document.getElementById("anonPostsPagination");
  try {
    const qParam = state.anonPostsSearch ? `&q=${encodeURIComponent(state.anonPostsSearch)}` : "";
    const data = await apiFetch(`/api/anonymous/posts?page=${page}&per_page=20${qParam}`);
    const posts = data.posts || [];
    if (posts.length === 0) {
      grid.innerHTML = `
        <div class="glass-card" style="text-align:center; padding:42px 20px;">
          <div style="font-size:36px; margin-bottom:10px;">${state.anonPostsSearch ? "🔍" : "🎭"}</div>
          <h3 style="font-size:18px; font-weight:700;">${state.anonPostsSearch ? "No Posts Found" : "No Anonymous Posts Yet"}</h3>
          <p style="color:var(--text-secondary); font-size:13.5px; margin-top:6px;">
            ${state.anonPostsSearch ? `No posts matched "<b>${escapeHtml(state.anonPostsSearch)}</b>". Try searching by #id or different keywords.` : `Open <a href="https://t.me/aua_anonymous_bot" target="_blank" style="color:var(--neon-blue-bright); font-weight:700;">@aua_anonymous_bot</a> on Telegram and type <code>/post</code> to publish the first indexed anonymous post!`}
          </p>
        </div>
      `;
      pag.innerHTML = "";
      return;
    }

    grid.innerHTML = posts
      .map(
        (p) => {
          const isReported = Boolean(p.reported_by_me);
          const reportCount = Number(p.report_count || 0);
          const commentCount = Number(p.comment_count || 0);
          const isOpen = Boolean(state.openAnonCommentPostIds && state.openAnonCommentPostIds.has(Number(p.index)));
          state.anonPostsReactionsById = state.anonPostsReactionsById || {};
          state.anonPostsReactionsById[p.index] = p.reactions || [];
          return `
        <div class="glass-card anon-post-card" id="anon-post-card-${p.index}">
          <div class="anon-post-header">
            <span class="anon-index-badge">#${p.index}</span>
            <div class="anon-post-header-meta">
              <span style="font-size:12px; color:var(--text-secondary);">🕒 ${formatDateTime(p.created_at)}</span>
              <button
                type="button"
                class="anon-report-btn ${isReported ? "reported" : ""}"
                onclick="reportAnonymousPost(${p.index}, this)"
                ${isReported ? "disabled" : ""}
                title="${isReported ? "You have reported this post" : "Report spam, gibberish, or inappropriate post"}"
              >
                <span class="anon-report-icon">🚩</span>
                <span class="anon-report-label">${isReported ? "Reported" : "Report"}${reportCount > 0 ? ` (${reportCount})` : ""}</span>
              </button>
            </div>
          </div>
          <div style="font-size:15px; color:var(--text-white); white-space:pre-wrap; line-height:1.6;">${escapeHtml(p.content_text)}</div>
          <div class="anon-post-footer">
            <button
              type="button"
              id="anon-comment-toggle-${p.index}"
              class="anon-comments-toggle-btn${isOpen ? " active" : ""}"
              onclick="toggleAnonPostComments(${p.index})"
              aria-expanded="${isOpen}"
            >
              <span>💬</span>
              <span id="anon-comment-count-label-${p.index}">
                ${commentCount > 0 ? `Comments (${commentCount})` : "Comment"}
              </span>
              <span class="anon-toggle-chevron">${isOpen ? "▴" : "▾"}</span>
            </button>

            <div class="anon-reaction-anchor">
              <button
                type="button"
                class="anon-react-trigger-btn"
                onclick="toggleAnonReactionPicker(event, 'post-${p.index}')"
                title="Add anonymous reaction"
              >
                <span>😊</span>
                <span class="anon-react-plus">+</span>
              </button>
              <div class="chat-reaction-picker anon-reaction-picker" id="anonReactionPicker-post-${p.index}">
                ${buildAnonQuickReactionButtonsHtml("post", p.index, null)}
              </div>
            </div>

            <div class="chat-reactions-wrapper anon-post-reactions-bar" id="anonPostReactions-${p.index}">
              ${renderAnonReactionsChipsHtml("post", p.index, null, p.reactions || [])}
            </div>
          </div>
          <div id="anon-comments-drawer-${p.index}" class="anon-comments-drawer${isOpen ? "" : " hidden"}" ${isOpen ? "" : "hidden"}>
            <div class="anon-comments-drawer-head">
              <span class="anon-comments-drawer-title">💬 Discussion &bull; Post #${p.index}</span>
              <button type="button" class="anon-comments-close-btn" onclick="toggleAnonPostComments(${p.index}, false)">
                Hide ▴
              </button>
            </div>
            <div id="anon-comments-stream-${p.index}" class="anon-comments-stream">
              <div class="anon-comments-loading">Loading discussion...</div>
            </div>
            <div id="anon-reply-strip-${p.index}" class="anon-comment-reply-strip hidden" hidden></div>
            <div id="anon-composer-wrap-${p.index}" class="anon-comment-composer-wrap">
              ${buildAnonCommentComposerHtml(p.index)}
            </div>
          </div>
        </div>
      `;
        }
      )
      .join("");

    if (state.openAnonCommentPostIds && state.openAnonCommentPostIds.size > 0) {
      for (const openPid of state.openAnonCommentPostIds) {
        if (document.getElementById(`anon-comments-drawer-${openPid}`)) {
          loadAnonPostComments(openPid);
        }
      }
    }

    renderPagination(pag, data.page, data.total_pages, "loadAnonymousPosts");
  } catch (err) {
    showToast(err.message, true);
  }
}

window.reportAnonymousPost = async function (postIndex, btnEl) {
  if (!postIndex) return;
  if (btnEl && btnEl.disabled) return;
  if (btnEl) {
    btnEl.disabled = true;
  }
  try {
    const res = await apiFetch(`/api/anonymous/posts/${postIndex}/report`, {
      method: "POST",
      body: JSON.stringify({ reason: "community_flag" }),
    });
    const count = Number(res.report_count || 1);
    const threshold = Number(res.threshold || 3);

    if (res.auto_hidden) {
      const card = document.getElementById(`anon-post-card-${postIndex}`);
      if (card) {
        card.style.transition = "opacity 0.28s ease, transform 0.28s ease";
        card.style.opacity = "0";
        card.style.transform = "scale(0.96)";
        setTimeout(() => {
          loadAnonymousPosts(state.anonPostsPage || 1);
        }, 280);
      } else {
        loadAnonymousPosts(state.anonPostsPage || 1);
      }
      showToast(`Post #${postIndex} reached ${threshold} community reports and was hidden from the feed.`);
      return;
    }

    if (btnEl) {
      btnEl.classList.add("reported");
      btnEl.disabled = true;
      btnEl.title = "You have reported this post";
      const labelEl = btnEl.querySelector(".anon-report-label");
      if (labelEl) {
        labelEl.textContent = `Reported (${count})`;
      }
    }

    if (res.already_reported) {
      showToast(`You have already reported Post #${postIndex}.`);
    } else {
      showToast(`Report submitted (${count}/${threshold}). Thank you for helping keep AUA Hub clean!`);
    }
  } catch (err) {
    if (btnEl) {
      btnEl.disabled = false;
    }
    showToast(err.message || "Failed to report post", true);
  }
};

/* --------------------------------------------------------------------------
   3b. Telegram-Style Expandable Comments on Anonymous Posts
   -------------------------------------------------------------------------- */

state.openAnonCommentPostIds = new Set();
state.anonCommentsByPost = {};
state.anonCommentModeByPost = {};
state.anonReplyTargetByPost = {};

function isAnonCommentModeEnabled(postId) {
  if (state.anonCommentModeByPost[postId] === undefined) {
    state.anonCommentModeByPost[postId] = true;
  }
  return Boolean(state.anonCommentModeByPost[postId]);
}

function buildAnonCommentComposerHtml(postId) {
  if (!state.user) {
    return `
      <div class="anon-comment-guest-bar">
        <span>🔒 Sign in with your AUA account to comment anonymously or with your name.</span>
        <button type="button" class="btn-illuminated btn-sm" onclick="openAuthModal('login')">Sign In</button>
      </div>
    `;
  }
  const isAnon = isAnonCommentModeEnabled(postId);
  const firstName = (state.user.name || "Named").split(" ")[0];
  return `
    <form class="anon-comment-form" onsubmit="submitAnonPostComment(event, ${postId})">
      <button
        type="button"
        id="anon-identity-btn-${postId}"
        class="anon-identity-toggle-pill ${isAnon ? "mode-anon" : "mode-named"}"
        onclick="toggleAnonCommentIdentityMode(${postId})"
        title="${isAnon ? "Commenting Anonymously — click to switch to your Name" : "Commenting with your Name — click to switch to Anonymous"}"
      >
        <span class="anon-id-icon">${isAnon ? "🎭" : "👤"}</span>
        <span class="anon-id-text">${isAnon ? "Anon" : escapeHtml(firstName)}</span>
      </button>
      <input
        type="text"
        id="anon-comment-input-${postId}"
        class="input-glass anon-comment-input"
        maxlength="600"
        placeholder="${isAnon ? "Write an anonymous comment..." : `Comment as ${escapeHtml(state.user.name)}...`}"
        autocomplete="off"
      />
      <button type="submit" id="anon-comment-send-${postId}" class="anon-comment-send-btn" title="Send comment">
        ➤
      </button>
    </form>
  `;
}

function toggleAnonCommentIdentityMode(postId) {
  const nextVal = !isAnonCommentModeEnabled(postId);
  state.anonCommentModeByPost[postId] = nextVal;
  const btn = document.getElementById(`anon-identity-btn-${postId}`);
  const inp = document.getElementById(`anon-comment-input-${postId}`);
  const firstName = (state.user?.name || "Named").split(" ")[0];
  if (btn) {
    btn.className = `anon-identity-toggle-pill ${nextVal ? "mode-anon" : "mode-named"}`;
    btn.title = nextVal
      ? "Commenting Anonymously — click to switch to your Name"
      : "Commenting with your Name — click to switch to Anonymous";
    btn.innerHTML = `
      <span class="anon-id-icon">${nextVal ? "🎭" : "👤"}</span>
      <span class="anon-id-text">${nextVal ? "Anon" : escapeHtml(firstName)}</span>
    `;
  }
  if (inp) {
    inp.placeholder = nextVal
      ? "Write an anonymous comment..."
      : `Comment as ${state.user?.name || "yourself"}...`;
    inp.focus();
  }
}

function updateAnonPostCommentCountBadge(postId, count) {
  const num = Math.max(0, Number(count || 0));
  const label = document.getElementById(`anon-comment-count-label-${postId}`);
  if (label) {
    label.textContent = num > 0 ? `Comments (${num})` : "Comment";
  }
}

function toggleAnonPostComments(postId, forceOpen = null) {
  const pid = Number(postId);
  const drawer = document.getElementById(`anon-comments-drawer-${pid}`);
  const btn = document.getElementById(`anon-comment-toggle-${pid}`);
  if (!drawer) return;

  const isCurrentlyOpen = !drawer.classList.contains("hidden");
  const shouldOpen = forceOpen !== null ? Boolean(forceOpen) : !isCurrentlyOpen;

  drawer.classList.toggle("hidden", !shouldOpen);
  if (shouldOpen) {
    drawer.removeAttribute("hidden");
    state.openAnonCommentPostIds.add(pid);
  } else {
    drawer.setAttribute("hidden", "");
    state.openAnonCommentPostIds.delete(pid);
  }

  if (btn) {
    btn.classList.toggle("active", shouldOpen);
    btn.setAttribute("aria-expanded", String(shouldOpen));
    const chev = btn.querySelector(".anon-toggle-chevron");
    if (chev) chev.textContent = shouldOpen ? "▴" : "▾";
  }

  if (shouldOpen) {
    const compWrap = document.getElementById(`anon-composer-wrap-${pid}`);
    if (compWrap) {
      compWrap.innerHTML = buildAnonCommentComposerHtml(pid);
    }
    loadAnonPostComments(pid);
  }
}

async function loadAnonPostComments(postId) {
  const pid = Number(postId);
  const stream = document.getElementById(`anon-comments-stream-${pid}`);
  if (!stream) return;

  try {
    const res = await apiFetch(`/api/anonymous/posts/${pid}/comments`);
    if (res && res.ok) {
      state.anonCommentsByPost[pid] = res.comments || [];
      updateAnonPostCommentCountBadge(pid, res.comment_count ?? state.anonCommentsByPost[pid].length);
      renderAnonPostCommentsStream(pid, true);
    }
  } catch (err) {
    stream.innerHTML = `<div class="anon-comments-empty">${escapeHtml(err.message || "Could not load comments.")}</div>`;
  }
}

function renderAnonPostCommentsStream(postId, scrollToBottom = false) {
  const pid = Number(postId);
  const stream = document.getElementById(`anon-comments-stream-${pid}`);
  if (!stream) return;

  const comments = state.anonCommentsByPost[pid] || [];
  if (comments.length === 0) {
    stream.innerHTML = `
      <div class="anon-comments-empty">
        No comments yet. Be the first to reply — anonymously 🎭 or with your name 👤!
      </div>
    `;
    return;
  }

  stream.innerHTML = comments.map((c) => buildAnonCommentBubbleHtml(c)).join("");
  if (scrollToBottom) {
    stream.scrollTop = stream.scrollHeight;
  }
}

function buildAnonQuickReactionButtonsHtml(targetType, postId, commentId) {
  const quickBtns = TELEGRAM_QUICK_REACTIONS.map((emoji) => {
    const clickCall =
      targetType === "comment"
        ? `toggleAnonCommentReaction(${Number(postId)}, ${Number(commentId)}, '${emoji}')`
        : `toggleAnonPostReaction(${Number(postId)}, '${emoji}')`;
    return `<button type="button" class="chat-reaction-btn" onclick="${clickCall}" title="${emoji}">${emoji}</button>`;
  }).join("");

  const expandCall =
    targetType === "comment"
      ? `openFullReactionsGridForAnon(event, 'comment', ${Number(postId)}, ${Number(commentId)})`
      : `openFullReactionsGridForAnon(event, 'post', ${Number(postId)}, null)`;

  return `
    ${quickBtns}
    <button
      type="button"
      class="tg-reaction-expand-btn"
      onclick="${expandCall}"
      title="All reactions"
      aria-label="View all reactions"
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    </button>
  `;
}

function renderAnonReactionsChipsHtml(targetType, postId, commentId, reactions) {
  if (!reactions || reactions.length === 0) return "";
  return reactions
    .map((r) => {
      const isActive = Boolean(r.reacted_by_me);
      const clickCall =
        targetType === "comment"
          ? `toggleAnonCommentReaction(${Number(postId)}, ${Number(commentId)}, '${escapeHtml(r.emoji)}')`
          : `toggleAnonPostReaction(${Number(postId)}, '${escapeHtml(r.emoji)}')`;
      return `
        <button
          type="button"
          class="chat-reaction-badge ${isActive ? "active" : ""}"
          onclick="${clickCall}"
          title="Anonymous reaction ${escapeHtml(r.emoji)} (${Number(r.count || 0)})"
        >
          <span class="chat-reaction-emoji">${r.emoji}</span>
          <span class="chat-reaction-count">${Number(r.count || 0)}</span>
        </button>
      `;
    })
    .join("");
}

function toggleAnonReactionPicker(e, pickerKey) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const picker = document.getElementById(`anonReactionPicker-${pickerKey}`);
  if (!picker) return;
  makeHorizontalScrollable(picker);
  const wasOpen = picker.classList.contains("visible") || picker.classList.contains("desktop-active");
  document.querySelectorAll(".chat-reaction-picker.visible, .chat-reaction-picker.desktop-active").forEach((p) => {
    p.classList.remove("visible");
    p.classList.remove("desktop-active");
    p.classList.remove("open-below");
  });
  document.querySelectorAll(".anon-comment-row.picker-open").forEach((r) => {
    r.classList.remove("picker-open");
  });
  if (!wasOpen) {
    const commentRow = picker.closest(".anon-comment-row");
    const stream = picker.closest(".anon-comments-stream");
    if (commentRow) {
      commentRow.classList.add("picker-open");
    }
    if (commentRow && stream) {
      const rowRect = commentRow.getBoundingClientRect();
      const streamRect = stream.getBoundingClientRect();
      // If the comment is within 52px of the top of the scroll container, open below the comment so the header never clips it
      if (rowRect.top - streamRect.top < 52) {
        picker.classList.add("open-below");
      } else {
        picker.classList.remove("open-below");
      }
    }
    picker.classList.add("visible");
    picker.classList.add("desktop-active");
  }
}

function openFullReactionsGridForAnon(e, targetType, postId, commentId) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  state.gridAnonTarget = {
    type: targetType,
    postId: Number(postId),
    commentId: commentId ? Number(commentId) : null,
  };
  state.gridTargetMsgId = null;
  const btn = e ? e.currentTarget : null;
  openFullReactionsGrid(btn, null);
}

function mergeMyAnonReactionState(oldReactions, incomingPublicReactions, myActiveEmoji = undefined) {
  const prevMine = new Set(
    (oldReactions || []).filter((r) => Boolean(r.reacted_by_me)).map((r) => r.emoji)
  );
  return (incomingPublicReactions || []).map((r) => ({
    emoji: r.emoji,
    count: Number(r.count || 0),
    reacted_by_me:
      myActiveEmoji !== undefined
        ? r.emoji === myActiveEmoji
        : r.reacted_by_me !== undefined
        ? Boolean(r.reacted_by_me)
        : prevMine.has(r.emoji),
  }));
}

function updateAnonPostReactionsDOM(postId, reactions, myActiveEmoji = undefined) {
  const pid = Number(postId);
  state.anonPostsReactionsById = state.anonPostsReactionsById || {};
  const merged = mergeMyAnonReactionState(state.anonPostsReactionsById[pid], reactions, myActiveEmoji);
  state.anonPostsReactionsById[pid] = merged;
  const el = document.getElementById(`anonPostReactions-${pid}`);
  if (el) {
    el.innerHTML = renderAnonReactionsChipsHtml("post", pid, null, merged);
  }
}

function updateAnonCommentReactionsDOM(postId, commentId, reactions, myActiveEmoji = undefined) {
  const pid = Number(postId);
  const cid = Number(commentId);
  const list = state.anonCommentsByPost[pid] || [];
  const commentObj = list.find((c) => Number(c.id) === cid);
  const merged = mergeMyAnonReactionState(commentObj ? commentObj.reactions : [], reactions, myActiveEmoji);
  if (commentObj) {
    commentObj.reactions = merged;
  }
  const el = document.getElementById(`anonCommentReactions-${cid}`);
  if (el) {
    el.innerHTML = renderAnonReactionsChipsHtml("comment", pid, cid, merged);
  }
}

async function toggleAnonPostReaction(postId, emoji) {
  if (!state.user) {
    showToast("Please sign in to react to anonymous posts.", true);
    openAuthModal("login");
    return;
  }
  document.querySelectorAll(".chat-reaction-picker.visible, .chat-reaction-picker.desktop-active").forEach((el) => {
    el.classList.remove("visible");
    el.classList.remove("desktop-active");
    el.classList.remove("open-below");
  });
  document.querySelectorAll(".anon-comment-row.picker-open").forEach((r) => {
    r.classList.remove("picker-open");
  });
  try {
    const res = await apiFetch(`/api/anonymous/posts/${Number(postId)}/react`, {
      method: "POST",
      body: JSON.stringify({ emoji }),
    });
    if (res && res.ok) {
      updateAnonPostReactionsDOM(postId, res.reactions || [], res.active_emoji);
    }
  } catch (err) {
    showToast(err.message || "Failed to update reaction.", true);
  }
}

async function toggleAnonCommentReaction(postId, commentId, emoji) {
  if (!state.user) {
    showToast("Please sign in to react to comments.", true);
    openAuthModal("login");
    return;
  }
  document.querySelectorAll(".chat-reaction-picker.visible, .chat-reaction-picker.desktop-active").forEach((el) => {
    el.classList.remove("visible");
    el.classList.remove("desktop-active");
    el.classList.remove("open-below");
  });
  document.querySelectorAll(".anon-comment-row.picker-open").forEach((r) => {
    r.classList.remove("picker-open");
  });
  try {
    const res = await apiFetch(`/api/anonymous/posts/${Number(postId)}/comments/${Number(commentId)}/react`, {
      method: "POST",
      body: JSON.stringify({ emoji }),
    });
    if (res && res.ok) {
      updateAnonCommentReactionsDOM(postId, commentId, res.reactions || [], res.active_emoji);
    }
  } catch (err) {
    showToast(err.message || "Failed to update reaction.", true);
  }
}

function handleAnonCommentDblClick(e, postId, commentId) {
  if (e && e.target && e.target.closest("a, button, .anon-comment-reply-quote, .chat-reaction-btn, .chat-reaction-badge")) {
    return;
  }
  if (e && e.preventDefault) e.preventDefault();
  const clientX = (e && typeof e.clientX === "number" && e.clientX > 0) ? e.clientX : window.innerWidth / 2;
  const clientY = (e && typeof e.clientY === "number" && e.clientY > 0) ? e.clientY : window.innerHeight / 2;
  if (navigator.vibrate) navigator.vibrate([30, 20]);
  spawnHeartParticle(clientX, clientY);
  toggleAnonCommentReaction(postId, commentId, "❤️");
}

function buildAnonCommentBubbleHtml(c) {
  const isMine = Boolean(c.is_mine);
  const isAnon = Boolean(c.is_anonymous);
  const isOp = Boolean(c.is_op);
  const canDel = Boolean(c.can_delete || (state.user && state.user.is_admin));

  let avatarHtml = "";
  let authorHeaderHtml = "";

  if (isAnon) {
    avatarHtml = `
      <span class="user-avatar-circle user-avatar-sm anon-mask-avatar" title="${escapeHtml(c.author_name)}">
        <span class="user-avatar-fallback">🎭</span>
      </span>
    `;
    const opBadge = isOp
      ? `<span class="anon-comment-op-pill">OP</span>`
      : `<span class="anon-comment-anon-pill">Anon</span>`;
    const youTag = isMine ? `<span class="anon-comment-you-tag">(You)</span>` : "";
    authorHeaderHtml = `
      <span class="anon-comment-author-anon">${escapeHtml(c.author_name)}</span>
      ${opBadge}
      ${youTag}
    `;
  } else {
    const uObj = {
      id: c.author_id,
      name: c.author_name,
      avatar_url: c.author_avatar,
      is_deleted: c.is_deleted,
      is_alumni: c.is_alumni,
      is_bot_synced: c.is_bot_synced,
    };
    avatarHtml = renderAvatarCircleHtml(uObj, "user-avatar-sm", !c.is_deleted && Boolean(c.author_id));
    const nameHtml = renderClickableUserNameHtml(uObj, "anon-comment-author-named");
    const rolePill = c.is_alumni
      ? `<span class="badge-alumni" style="font-size:9.5px; padding:1px 6px;">Alumni</span>`
      : `<span class="badge-bot-synced" style="font-size:9.5px; padding:1px 6px;">Student</span>`;
    const opTag = isOp ? `<span class="anon-comment-op-pill">OP</span>` : "";
    authorHeaderHtml = `${nameHtml} ${rolePill} ${opTag}`;
  }

  let replyQuoteHtml = "";
  if (c.reply_to && c.reply_to.id) {
    replyQuoteHtml = `
      <div class="anon-comment-reply-quote" onclick="scrollToAnonComment(${c.post_id}, ${c.reply_to.id})">
        <span class="anon-reply-quote-author">↩ ${escapeHtml(c.reply_to.author_name)}</span>
        <span class="anon-reply-quote-text">${escapeHtml(c.reply_to.snippet)}</span>
      </div>
    `;
  }

  const timeStr = formatDateTime(c.created_at);
  const safeAuthorAttr = encodeJsAttr(c.author_name || "Comment");
  const safeSnippetAttr = encodeJsAttr((c.content_text || "").slice(0, 75));

  return `
    <div class="anon-comment-row${isMine ? " own" : ""}" id="anon-comment-${c.id}" data-comment-id="${c.id}" ondblclick="handleAnonCommentDblClick(event, ${c.post_id}, ${c.id})">
      ${!isMine ? avatarHtml : ""}
      <div class="anon-comment-bubble-wrap">
        <div class="chat-reaction-picker anon-comment-reaction-picker" id="anonReactionPicker-comment-${c.id}">
          ${buildAnonQuickReactionButtonsHtml("comment", c.post_id, c.id)}
        </div>
        <div class="anon-comment-bubble${isMine ? " own" : ""}${isOp ? " op-bubble" : ""}">
          <div class="anon-comment-bubble-top">
            <div class="anon-comment-author-wrap">${authorHeaderHtml}</div>
            <div class="anon-comment-actions">
              <span class="anon-comment-time">${escapeHtml(timeStr)}</span>
              <button type="button" class="anon-comment-act-btn" title="React anonymously"
                onclick="toggleAnonReactionPicker(event, 'comment-${c.id}')">
                😊
              </button>
              <button type="button" class="anon-comment-act-btn" title="Reply to this comment"
                onclick="setAnonCommentReplyTarget(${c.post_id}, ${c.id}, decodeURIComponent('${safeAuthorAttr}'), decodeURIComponent('${safeSnippetAttr}'))">
                ↩
              </button>
              ${canDel
                ? `<button type="button" class="anon-comment-act-btn del" title="Delete comment"
                     onclick="deleteAnonPostComment(${c.post_id}, ${c.id})">&times;</button>`
                : ""}
            </div>
          </div>
          ${replyQuoteHtml}
          <div class="anon-comment-text">${escapeHtml(c.content_text)}</div>
        </div>
        <div class="chat-reactions-wrapper anon-comment-reactions-bar" id="anonCommentReactions-${c.id}">
          ${renderAnonReactionsChipsHtml("comment", c.post_id, c.id, c.reactions || [])}
        </div>
      </div>
    </div>
  `;
}

function scrollToAnonComment(postId, commentId) {
  const el = document.getElementById(`anon-comment-${commentId}`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  el.classList.add("anon-comment-highlight");
  setTimeout(() => el.classList.remove("anon-comment-highlight"), 1800);
}

function setAnonCommentReplyTarget(postId, commentId, authorName, snippet) {
  const pid = Number(postId);
  if (!state.user) {
    openAuthModal("login");
    return;
  }
  state.anonReplyTargetByPost[pid] = {
    id: Number(commentId),
    authorName: authorName || "Comment",
    snippet: snippet || "",
  };
  const strip = document.getElementById(`anon-reply-strip-${pid}`);
  if (strip) {
    strip.classList.remove("hidden");
    strip.removeAttribute("hidden");
    strip.innerHTML = `
      <div class="anon-reply-strip-info">
        <span>↩ Replying to <b>${escapeHtml(authorName)}</b>:</span>
        <span class="anon-reply-strip-snippet">"${escapeHtml(snippet)}"</span>
      </div>
      <button type="button" class="anon-reply-strip-close" onclick="clearAnonCommentReplyTarget(${pid})" title="Cancel reply">&times;</button>
    `;
  }
  const inp = document.getElementById(`anon-comment-input-${pid}`);
  if (inp) inp.focus();
}

function clearAnonCommentReplyTarget(postId) {
  const pid = Number(postId);
  delete state.anonReplyTargetByPost[pid];
  const strip = document.getElementById(`anon-reply-strip-${pid}`);
  if (strip) {
    strip.classList.add("hidden");
    strip.setAttribute("hidden", "");
    strip.innerHTML = "";
  }
}

async function submitAnonPostComment(e, postId) {
  e.preventDefault();
  const pid = Number(postId);
  if (!state.user) {
    openAuthModal("login");
    return;
  }
  const inp = document.getElementById(`anon-comment-input-${pid}`);
  const btn = document.getElementById(`anon-comment-send-${pid}`);
  if (!inp) return;

  const content = (inp.value || "").trim();
  if (!content) return;

  const is_anonymous = isAnonCommentModeEnabled(pid);
  const replyTarget = state.anonReplyTargetByPost[pid];
  const reply_to_id = replyTarget ? replyTarget.id : null;

  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch(`/api/anonymous/posts/${pid}/comments`, {
      method: "POST",
      body: JSON.stringify({
        content,
        is_anonymous,
        reply_to_id,
      }),
    });
    if (res && res.ok) {
      inp.value = "";
      clearAnonCommentReplyTarget(pid);
      state.anonCommentsByPost[pid] = res.comments || [];
      updateAnonPostCommentCountBadge(pid, res.comment_count ?? state.anonCommentsByPost[pid].length);
      renderAnonPostCommentsStream(pid, true);
    }
  } catch (err) {
    showToast(err.message || "Failed to post comment.", true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteAnonPostComment(postId, commentId) {
  const pid = Number(postId);
  const cid = Number(commentId);
  try {
    const res = await apiFetch(`/api/anonymous/posts/${pid}/comments/${cid}`, {
      method: "DELETE",
    });
    if (res && res.ok) {
      const list = state.anonCommentsByPost[pid] || [];
      state.anonCommentsByPost[pid] = list.filter((c) => Number(c.id) !== cid);
      updateAnonPostCommentCountBadge(pid, res.comment_count ?? state.anonCommentsByPost[pid].length);
      renderAnonPostCommentsStream(pid, false);
      showToast("Comment deleted.");
    }
  } catch (err) {
    showToast(err.message || "Could not delete comment.", true);
  }
}

async function loadAnonymousInbox() {
  const container = document.getElementById("anonInboxContainer");
  if (!container) return;

  if (!state.user) {
    container.innerHTML = `
      <div class="glass-card" style="text-align:center; padding:42px 20px;">
        <div style="font-size:36px; margin-bottom:10px;">🔒</div>
        <h3 style="font-size:18px; font-weight:700;">Sign In to Access Your Personal Inbox</h3>
        <p style="color:var(--text-secondary); font-size:13.5px; margin:8px auto 18px; max-width:460px;">
          Sign in with your <code>@edu.aua.am</code> or <code>@alumni.aua.am</code> account to sync your personal <code>/link</code> inbox from <b>@aua_anonymous_bot</b>.
        </p>
        <button class="btn-illuminated" onclick="openAuthModal('login')">Sign In / Register</button>
      </div>
    `;
    return;
  }

  try {
    const qParam = state.inboxSearch ? `?q=${encodeURIComponent(state.inboxSearch)}` : "";
    const data = await apiFetch(`/api/anonymous/inbox${qParam}`);
    const syncBannerHtml = `
      <div class="glass-panel" style="padding:22px; margin-bottom:20px; display:flex; align-items:center; justify-content:space-between; gap:18px; flex-wrap:wrap;">
        <div>
          <div style="display:flex; align-items:center; gap:10px;">
            <h3 style="font-size:18px; font-weight:800;">
              ${data.is_synced ? "✅ Synced with @aua_anonymous_bot" : "🔄 Sync Your Personal Inbox with the Bot"}
            </h3>
          </div>
          <p style="font-size:13.5px; color:var(--text-secondary); margin-top:4px; max-width:660px;">
            ${data.is_synced
        ? `Your personal inbox link (<code style="color:var(--neon-blue-bright);">${escapeHtml(data.inbox_link || "")}</code>) is live! Messages sent to your <code>/link</code> appear right below.`
        : `Click <b>"Sync with the Bot"</b> to get a 6-digit code, then run <code>/sync</code> in <b>@aua_anonymous_bot</b>. Syncing also automatically verifies your AUA student &amp; gender status in the bot!`
      }
          </p>
          <div id="syncCodeBoxArea"></div>
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button class="btn-illuminated" onclick="requestBotSyncCode()">
            🔗 ${data.is_synced ? "Re-Sync / New Code" : "Sync with the Bot"}
          </button>
          <button class="btn-glass" onclick="loadAnonymousInbox()">🔄 Refresh Inbox</button>
        </div>
      </div>
    `;

    const msgs = data.messages || [];
    let messagesHtml = "";
    if (!data.is_synced) {
      messagesHtml = `
        <div class="glass-card" style="text-align:center; padding:36px 20px;">
          <p style="color:var(--text-secondary); font-size:14px;">
            Your account is not synced with <b>@aua_anonymous_bot</b> yet. Click <b>"Sync with the Bot"</b> above to connect your inbox!
          </p>
        </div>
      `;
    } else if (msgs.length === 0) {
      messagesHtml = `
        <div class="glass-card" style="text-align:center; padding:36px 20px;">
          <div style="font-size:32px; margin-bottom:8px;">${state.inboxSearch ? "🔍" : "📭"}</div>
          <h4 style="font-size:16px; font-weight:700;">${state.inboxSearch ? "No Matching Messages Found" : "No Anonymous Inbox Messages Yet"}</h4>
          <p style="color:var(--text-secondary); font-size:13.5px; margin-top:6px;">
            ${state.inboxSearch ? `No messages matched "<b>${escapeHtml(state.inboxSearch)}</b>". Try searching by another keyword or message ID.` : `Share your personal link (<code>${escapeHtml(data.inbox_link || "")}</code>) on your profile or social bio to receive anonymous questions!`}
          </p>
        </div>
      `;
    } else {
      messagesHtml = `
        <div class="hn-cards-grid">
          ${msgs
          .map(
            (m) => `
              <div class="glass-card">
                <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:8px;">
                  <span class="anon-index-badge">💌 Anonymous Message</span>
                  <span style="font-size:12px; color:var(--text-secondary);">${formatDateTime(m.created_at)}</span>
                </div>
                <div style="font-size:15px; color:var(--text-white); white-space:pre-wrap; margin:10px 0;">${escapeHtml(m.content_text)}</div>
                ${m.reply_text
                ? `<div style="margin-top:10px; padding:10px 14px; border-radius:10px; background:rgba(56,189,248,0.1); border-left:3px solid var(--neon-blue); font-size:13.5px; color:var(--text-ice);">
                        <b>↪ Your Reply:</b> ${escapeHtml(m.reply_text)}
                       </div>`
                : `<div style="margin-top:12px; display:flex; gap:8px;">
                        <input type="text" id="inboxReplyInput_${m.id}" class="input-glass" placeholder="Write an anonymous reply to sender via Telegram..." />
                        <button class="btn-illuminated" onclick="sendInboxReply(${m.id})">Reply ↩</button>
                       </div>`
              }
              </div>
            `
          )
          .join("")}
        </div>
      `;
    }

    container.innerHTML = syncBannerHtml + messagesHtml;
  } catch (err) {
    showToast(err.message, true);
  }
}

async function requestBotSyncCode() {
  try {
    const res = await apiFetch("/api/anonymous/sync-code", { method: "POST" });
    const box = document.getElementById("syncCodeBoxArea");
    if (box) {
      box.innerHTML = `
        <div style="margin-top:14px; padding:16px; border-radius:14px; background:rgba(5,9,20,0.85); border:1px solid var(--neon-blue);">
          <div style="font-size:13px; color:var(--text-ice);">
            1️⃣ Open <b>@aua_anonymous_bot</b> and send <code>/sync</code>, then type this 6-digit code:
          </div>
          <div class="sync-code-display">${escapeHtml(res.code)}</div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <a href="${escapeHtml(res.deep_link)}" target="_blank" rel="noopener noreferrer" class="btn-illuminated">
              ⚡ Open @aua_anonymous_bot &amp; Auto-Sync Now
            </a>
            <span style="font-size:12px; color:var(--text-secondary);">Expires in 15 minutes. After syncing in Telegram, click "Refresh Inbox".</span>
          </div>
        </div>
      `;
    }
    showToast("Sync code generated! Enter it via /sync in @aua_anonymous_bot.");
  } catch (err) {
    showToast(err.message, true);
  }
}

async function sendInboxReply(messageId) {
  const input = document.getElementById(`inboxReplyInput_${messageId}`);
  if (!input) return;
  const reply_text = input.value.trim();
  if (!reply_text) {
    showToast("Please type a reply first.", true);
    return;
  }
  try {
    await apiFetch("/api/anonymous/inbox/reply", {
      method: "POST",
      body: JSON.stringify({ message_id: messageId, reply_text }),
    });
    showToast("Reply delivered to sender via @aua_anonymous_bot! ✨");
    loadAnonymousInbox();
  } catch (err) {
    showToast(err.message, true);
  }
}

/* --------------------------------------------------------------------------
   4. <Free Rooms> Live Main Building & PAB Room Finder
   -------------------------------------------------------------------------- */

let _freeRoomsCooldownTimer = null;

function setRefreshButtonCooldown(seconds) {
  const btn = document.getElementById("freeRoomsRefreshBtn");
  if (!btn) return;
  if (_freeRoomsCooldownTimer) clearInterval(_freeRoomsCooldownTimer);
  btn.disabled = true;
  btn.style.opacity = "0.6";
  btn.style.cursor = "not-allowed";

  let remaining = seconds;
  btn.textContent = `⏳ Wait ${remaining}s`;

  _freeRoomsCooldownTimer = setInterval(() => {
    remaining--;
    if (remaining <= 0) {
      clearInterval(_freeRoomsCooldownTimer);
      _freeRoomsCooldownTimer = null;
      btn.disabled = false;
      btn.style.opacity = "";
      btn.style.cursor = "";
      btn.textContent = "Refresh Live Table";
    } else {
      btn.textContent = `⏳ Wait ${remaining}s`;
    }
  }, 1000);
}

function setDateInputConstraints() {
  const dateInput = document.getElementById("freeRoomsDate");
  if (!dateInput) return;
  const now = new Date();
  const yest = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const max = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  dateInput.min = yest.toISOString().split("T")[0];
  dateInput.max = max.toISOString().split("T")[0];
}

async function loadFreeRooms(forceRefresh = false) {
  const grid = document.getElementById("freeRoomsGrid");
  const dateInput = document.getElementById("freeRoomsDate");
  setDateInputConstraints();
  const dateVal = dateInput ? dateInput.value : "";
  const cacheKey = `aua_free_rooms_${dateVal || "today"}`;

  const refreshBtn = document.getElementById("freeRoomsRefreshBtn");
  if (forceRefresh && refreshBtn) {
    if (refreshBtn.disabled) return;
    refreshBtn.disabled = true;
    refreshBtn.textContent = "⏳ Scanning...";
  }

  // 1. Instant Cache Check: in-memory state or browser sessionStorage (0ms)
  let cachedObj = null;
  if (!forceRefresh) {
    if (state.freeRoomsPayload && (!dateVal || state.freeRoomsPayload.date === dateVal)) {
      renderFreeRooms();
      return;
    }
    try {
      const stored = sessionStorage.getItem(cacheKey);
      if (stored) cachedObj = JSON.parse(stored);
    } catch { }

    if (cachedObj && cachedObj.data) {
      state.freeRoomsPayload = cachedObj.data;
      if (dateInput && !dateInput.value && cachedObj.data.date) {
        dateInput.value = cachedObj.data.date;
      }
      renderFreeRooms();

      // If client cache is fresh (< 10 minutes), avoid network call completely!
      const ageMs = Date.now() - (cachedObj.ts || 0);
      if (ageMs < 10 * 60 * 1000) {
        return;
      }
      // If older, continue in background without clearing the grid or showing a spinner
    }
  }

  // Only display the loading card if we have nothing on screen
  if (grid && !state.freeRoomsPayload && !cachedObj) {
    grid.innerHTML = `
      <div class="glass-card" style="grid-column: 1 / -1; text-align:center; padding:42px 20px;">
        <div style="font-size:32px; margin-bottom:10px;">⏳</div>
        <h3 style="font-size:17px; font-weight:700;">Scanning Live Room Timetable from booking.aua.am...</h3>
        <p style="color:var(--text-secondary); font-size:13px; margin-top:4px;">Fetching Main Building &amp; PAB schedules and filtering out 10-minute class gaps.</p>
      </div>
    `;
  }

  try {
    const params = new URLSearchParams();
    if (dateVal) params.set("date", dateVal);
    if (forceRefresh) params.set("refresh", "1");
    const data = await apiFetch(`/api/free-rooms?${params.toString()}`);
    state.freeRoomsPayload = data;
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ data, ts: Date.now() }));
    } catch { }
    if (dateInput && !dateInput.value && data.date) {
      dateInput.value = data.date;
    }
    renderFreeRooms();
    if (forceRefresh) {
      showToast("Live room timetable refreshed!");
      setRefreshButtonCooldown(20);
    }
  } catch (err) {
    if (grid && !state.freeRoomsPayload) {
      grid.innerHTML = `<div class="glass-card" style="grid-column:1/-1; text-align:center; color:var(--danger);">${escapeHtml(err.message)}</div>`;
    }
    showToast(err.message, true);
    if (forceRefresh) {
      setRefreshButtonCooldown(10);
    }
  }
}

function setBuildingFilter(bKey) {
  state.selectedBuilding = bKey;
  document.querySelectorAll("[data-building]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-building") === bKey);
  });
  renderFreeRooms();
}

function setRoomAvailabilityFilter(mode) {
  state.roomAvailFilter = mode || "all";
  document.querySelectorAll("[data-avail]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-avail") === state.roomAvailFilter);
  });
  renderFreeRooms();
}

function parseHhMmToMinutes(str) {
  if (!str || typeof str !== "string") return null;
  const parts = str.trim().split(":");
  if (parts.length < 2) return null;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

function formatRemainingMinutes(mins) {
  if (!mins || mins <= 0) return "";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m left`;
  if (h > 0) return `${h}h left`;
  return `${m}m left`;
}

function getRoomRemainingMinutesNow(room, nowMinutes) {
  if (!room || !room.is_free_now) return 0;
  const activeWin = (room.free_windows || []).find((w) => w.is_now);
  if (activeWin) {
    if (nowMinutes !== null && typeof activeWin.end_minutes === "number") {
      return Math.max(0, activeWin.end_minutes - nowMinutes);
    }
    return Number(activeWin.duration_minutes) || 0;
  }
  const untilMins = parseHhMmToMinutes(room.free_until);
  if (nowMinutes !== null && untilMins !== null) {
    return Math.max(0, untilMins - nowMinutes);
  }
  return 0;
}

function renderFreeRooms() {
  const grid = document.getElementById("freeRoomsGrid");
  const summaryEl = document.getElementById("freeRoomsSummary");
  if (!grid || !state.freeRoomsPayload) return;

  const data = state.freeRoomsPayload;
  const availMode = state.roomAvailFilter || "all";
  const searchQ = (document.getElementById("roomSearchInput")?.value || "").trim().toLowerCase();
  const nowMinutes = parseHhMmToMinutes(data.current_time_yerevan);

  let rooms = [];
  if (state.selectedBuilding === "main") {
    rooms = data.buildings?.main?.rooms || [];
  } else if (state.selectedBuilding === "pab") {
    rooms = data.buildings?.pab?.rooms || [];
  } else {
    rooms = [...(data.buildings?.main?.rooms || []), ...(data.buildings?.pab?.rooms || [])];
  }

  rooms = rooms.filter((r) => {
    if (availMode === "now" && !r.is_free_now) return false;
    if (availMode === "1h") {
      if (!r.is_free_now) return false;
      const rem = getRoomRemainingMinutesNow(r, nowMinutes);
      if (rem < 60) return false;
    }
    if (searchQ && !`${r.room_name} ${r.building_name}`.toLowerCase().includes(searchQ)) return false;
    return true;
  });

  if (summaryEl) {
    summaryEl.innerHTML = `
      📅 <b>${escapeHtml(data.date_display || data.date)}</b> &bull;
      🕒 Yerevan Time: <b>${escapeHtml(data.current_time_yerevan || "")}</b> &bull;
      🟢 <b>${data.summary?.free_now_count || 0}</b> rooms free right now
      (Main: <b>${data.summary?.main_free_now || 0}</b>, PAB: <b>${data.summary?.pab_free_now || 0}</b>) &bull;
      ⏱️ Free intervals &ge; 20 mins
    `;
  }

  if (rooms.length === 0) {
    grid.innerHTML = `
      <div class="glass-card" style="grid-column:1/-1; text-align:center; padding:36px;">
        <h3 style="font-size:17px;">No matching rooms found for the selected filter.</h3>
      </div>
    `;
    return;
  }

  grid.innerHTML = rooms
    .map((r) => {
      const remMins = getRoomRemainingMinutesNow(r, nowMinutes);
      const remLabel = remMins > 0 ? ` (${formatRemainingMinutes(remMins)})` : "";
      const statusBadge = r.is_free_now
        ? `<span class="status-pill-free">🟢 Free until ${escapeHtml(r.free_until)}${escapeHtml(remLabel)}</span>`
        : `<span class="status-pill-busy">Scheduled / Busy Now</span>`;

      const windowsHtml =
        r.free_windows && r.free_windows.length > 0
          ? r.free_windows
            .map(
              (w) => `
              <span class="time-window-chip ${w.is_now ? "active-now" : ""}">
                <span>🕒 ${escapeHtml(w.label)}</span>
                <span class="time-window-duration">(${escapeHtml(w.duration_label)})</span>
              </span>
            `
            )
            .join("")
          : `<span style="font-size:12.5px; color:var(--text-secondary);">Booked all day</span>`;

      return `
        <div class="glass-card room-card">
          <div class="room-card-header">
            <div class="room-number">
              <span>🚪 ${escapeHtml(r.room_name)}</span>
            </div>
            ${statusBadge}
          </div>
          <div class="time-windows-list">
            ${windowsHtml}
          </div>
        </div>
      `;
    })
    .join("");
}

/* --------------------------------------------------------------------------
   5. <Telegram Groups> Campus Directory
   -------------------------------------------------------------------------- */

async function loadTelegramGroups(page = 1) {
  state.groupsPage = page;
  const q = (document.getElementById("groupSearchInput")?.value || "").trim();
  const grid = document.getElementById("groupsGrid");
  const pag = document.getElementById("groupsPagination");
  if (!grid) return;

  try {
    const data = await apiFetch(`/api/groups?q=${encodeURIComponent(q)}&page=${page}&per_page=9`);
    const groups = data.groups || [];
    state.groupsList = groups;
    if (groups.length === 0) {
      grid.innerHTML = `
        <div class="glass-card" style="grid-column:1/-1; text-align:center; padding:42px 20px;">
          <h3 style="font-size:18px; font-weight:700;">No Telegram Groups Found</h3>
          <p style="color:var(--text-secondary); font-size:13.5px; margin-top:4px;">
            Have a study group, major chat, or student club? Click <b>"Post Telegram Group"</b> to add it.
          </p>
        </div>
      `;
      if (pag) pag.innerHTML = "";
      return;
    }

    grid.innerHTML = groups
      .map((g) => {
        const initial = (g.name || "G").trim().charAt(0).toUpperCase();
        const imgHtml = g.image_url
          ? `<img src="${escapeHtml(g.image_url)}" class="group-avatar" alt="${escapeHtml(g.name)}" />`
          : `<div class="group-avatar">${escapeHtml(initial)}</div>`;
        const isAnon = Boolean(g.is_anonymous);
        const authorObj = {
          id: isAnon ? null : (g.author_id || g.web_user_id),
          name: isAnon ? "Anonymous Student" : (g.author_name || "AUA Student"),
          avatar_url: isAnon ? "" : (g.author_avatar || ""),
          bio: isAnon ? "" : (g.author_bio || ""),
          inbox_link: isAnon ? "" : (g.author_inbox_link || ""),
        };

        const postedByHtml = isAnon
          ? `<span>Posted anonymously${g.is_owner ? " (Your Group)" : ""}</span>`
          : `
            <span>Posted by</span>
            ${renderAvatarCircleHtml(authorObj, "user-avatar-xs", true)}
            ${renderClickableUserNameHtml(authorObj, "group-author-name")}
          `;

        return `
          <div class="glass-card group-card">
            <div>
              <div class="group-card-top">
                ${imgHtml}
                <div style="flex:1;">
                  <h3 style="font-size:17px; font-weight:800; color:var(--text-white);">${escapeHtml(g.name)}</h3>
                  <div style="font-size:12px; color:var(--text-secondary); margin-top:4px; display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    ${postedByHtml}
                  </div>
                </div>
              </div>
              <p style="font-size:13.5px; color:var(--text-ice); margin-top:12px; line-height:1.5;">
                ${escapeHtml(g.description || "AUA student Telegram community.")}
              </p>
            </div>

            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:6px;">
              <a href="${escapeHtml(g.invite_link)}" target="_blank" rel="noopener noreferrer" class="btn-illuminated" style="flex:1;" onclick="trackWebEvent('join_group', '${encodeJsAttr(g.name)}')">
                Join Group
              </a>
              ${g.is_owner
            ? `
                <button class="btn-glass" style="padding:8px 12px; font-size:12.5px;" onclick="startEditGroup(${g.id})" title="Edit Group">Edit</button>
                <button class="btn-danger-glass" style="padding:8px 12px; font-size:12.5px;" onclick="deleteGroup(${g.id})" title="Delete Group">Delete</button>
              `
            : ""
          }
            </div>
          </div>
        `;
      })
      .join("");

    renderPagination(pag, data.page, data.total_pages, "loadTelegramGroups");
  } catch (err) {
    showToast(err.message, true);
  }
}

function setGroupModalMode(isEditing) {
  const titleEl = document.getElementById("groupModalTitle");
  const subEl = document.getElementById("groupModalSubtitle");
  const submitBtn = document.getElementById("groupModalSubmitBtn");

  if (isEditing) {
    if (titleEl) titleEl.textContent = "Edit Telegram Group";
    if (subEl) subEl.textContent = "Update your group's name, invite link, photo, or description.";
    if (submitBtn) submitBtn.textContent = "Save Changes";
  } else {
    if (titleEl) titleEl.textContent = "Post a Telegram Group";
    if (subEl) subEl.textContent = "Share a study group, major chat, or campus club with the AUA community.";
    if (submitBtn) submitBtn.textContent = "Publish Group";
  }
}

function resetGroupModalFields() {
  const nameInput = document.getElementById("groupNameInput");
  const linkInput = document.getElementById("groupLinkInput");
  const descInput = document.getElementById("groupDescInput");
  const anonInput = document.getElementById("groupAnonymousCheckbox");
  if (nameInput) nameInput.value = "";
  if (linkInput) linkInput.value = "";
  if (descInput) descInput.value = "";
  if (anonInput) anonInput.checked = false;
  clearGroupUploadedPhoto();
}

function openGroupModal() {
  if (!state.user) {
    showToast("Please sign in to post a Telegram group.", true);
    openAuthModal("login");
    return;
  }
  if (state.editingGroupId !== null) {
    state.editingGroupId = null;
    resetGroupModalFields();
  }
  setGroupModalMode(false);
  updateGroupModalPreview();
  document.getElementById("groupModal")?.classList.add("open");
  if (window.innerWidth > 768) {
    setTimeout(() => document.getElementById("groupNameInput")?.focus(), 80);
  }
}

function startEditGroup(groupId) {
  if (!state.user) {
    showToast("Please sign in to edit your Telegram group.", true);
    openAuthModal("login");
    return;
  }
  const g = (state.groupsList || []).find((item) => Number(item.id) === Number(groupId));
  if (!g) return;

  state.editingGroupId = Number(g.id);
  setGroupModalMode(true);

  const nameInput = document.getElementById("groupNameInput");
  const linkInput = document.getElementById("groupLinkInput");
  const descInput = document.getElementById("groupDescInput");
  const anonInput = document.getElementById("groupAnonymousCheckbox");
  const urlInput = document.getElementById("groupImageUrlInput");
  const previewImg = document.getElementById("groupAvatarPreviewImg");
  const initialEl = document.getElementById("groupAvatarInitial");
  const removeBtn = document.getElementById("groupRemovePhotoBtn");
  const statusLabel = document.getElementById("groupUploadedPreview");

  if (nameInput) nameInput.value = g.name || "";
  if (linkInput) linkInput.value = g.invite_link || "";
  if (descInput) descInput.value = g.description || "";
  if (anonInput) anonInput.checked = Boolean(g.is_anonymous);

  if (g.image_url) {
    if (urlInput) urlInput.value = g.image_url;
    if (previewImg) {
      previewImg.src = g.image_url;
      previewImg.style.display = "block";
    }
    if (initialEl) initialEl.style.display = "none";
    if (removeBtn) {
      removeBtn.classList.remove("hidden");
      removeBtn.style.display = "inline-flex";
    }
    if (statusLabel) statusLabel.textContent = "Current group photo";
  } else {
    clearGroupUploadedPhoto();
  }

  updateGroupModalPreview();
  document.getElementById("groupModal")?.classList.add("open");
  if (window.innerWidth > 768) {
    setTimeout(() => document.getElementById("groupNameInput")?.focus(), 80);
  }
}

function closeGroupModal() {
  document.getElementById("groupModal")?.classList.remove("open");
}

function updateGroupModalPreview() {
  const nameVal = (document.getElementById("groupNameInput")?.value || "").trim();
  const initialEl = document.getElementById("groupAvatarInitial");
  if (initialEl) {
    initialEl.textContent = nameVal ? getUserInitial(nameVal) : "G";
  }
}

function clearGroupUploadedPhoto() {
  const urlInput = document.getElementById("groupImageUrlInput");
  const fileInput = document.getElementById("groupImageFileInput") || document.getElementById("groupFileInput");
  const previewImg = document.getElementById("groupAvatarPreviewImg");
  const initialEl = document.getElementById("groupAvatarInitial");
  const removeBtn = document.getElementById("groupRemovePhotoBtn");
  const statusLabel = document.getElementById("groupUploadedPreview");

  if (urlInput) urlInput.value = "";
  if (fileInput) fileInput.value = "";
  if (previewImg) {
    previewImg.src = "";
    previewImg.style.display = "none";
  }
  if (initialEl) initialEl.style.display = "flex";
  if (removeBtn) {
    removeBtn.classList.add("hidden");
    removeBtn.style.display = "none";
  }
  if (statusLabel) statusLabel.textContent = "Optional: click icon to add group photo";
  updateGroupModalPreview();
}

function appendGroupQuickTag(tagText) {
  const descEl = document.getElementById("groupDescInput");
  if (!descEl || !tagText) return;
  const current = descEl.value.trim();
  if (current.includes(tagText)) {
    descEl.focus();
    return;
  }
  descEl.value = current ? `${current} • ${tagText}` : `${tagText}: `;
  descEl.focus();
}

async function handleGroupImageUpload(inputEl) {
  const file = inputEl.files?.[0];
  if (!file) return;
  const preview = document.getElementById("groupUploadedPreview");
  const previewImg = document.getElementById("groupAvatarPreviewImg");
  const initialEl = document.getElementById("groupAvatarInitial");
  const removeBtn = document.getElementById("groupRemovePhotoBtn");

  if (preview) preview.textContent = "Uploading photo...";
  try {
    const fd = new FormData();
    fd.append("file", file);
    const res = await apiFetch("/api/upload", { method: "POST", body: fd });
    document.getElementById("groupImageUrlInput").value = res.url;
    if (previewImg) {
      previewImg.src = res.url;
      previewImg.style.display = "block";
    }
    if (initialEl) initialEl.style.display = "none";
    if (removeBtn) {
      removeBtn.classList.remove("hidden");
      removeBtn.style.display = "inline-flex";
    }
    if (preview) preview.textContent = "Group photo ready";
  } catch (err) {
    if (preview) preview.textContent = "Upload failed";
    showToast(err.message, true);
  }
}

async function submitNewGroup(e) {
  e.preventDefault();
  const name = document.getElementById("groupNameInput").value.trim();
  const invite_link = document.getElementById("groupLinkInput").value.trim();
  const description = document.getElementById("groupDescInput").value.trim();
  const image_url = document.getElementById("groupImageUrlInput").value.trim();
  const is_anonymous = Boolean(document.getElementById("groupAnonymousCheckbox")?.checked);
  const editingId = state.editingGroupId;

  try {
    if (editingId) {
      await apiFetch(`/api/groups/${editingId}`, {
        method: "PUT",
        body: JSON.stringify({ name, invite_link, description, image_url, is_anonymous }),
      });
      state.editingGroupId = null;
      closeGroupModal();
      resetGroupModalFields();
      setGroupModalMode(false);
      showToast("Telegram group updated.");
      loadTelegramGroups(state.groupsPage || 1);
    } else {
      await apiFetch("/api/groups", {
        method: "POST",
        body: JSON.stringify({ name, invite_link, description, image_url, is_anonymous }),
      });
      closeGroupModal();
      resetGroupModalFields();
      showToast("Telegram group published.");
      loadTelegramGroups(1);
    }
  } catch (err) {
    showToast(err.message, true);
  }
}

async function deleteGroup(groupId) {
  if (!confirm("Delete this Telegram group listing?")) return;
  try {
    await apiFetch(`/api/groups/${groupId}`, { method: "DELETE" });
    showToast("Group removed.");
    loadTelegramGroups(state.groupsPage);
  } catch (err) {
    showToast(err.message, true);
  }
}

/* --------------------------------------------------------------------------
   6. <Chat> Real-Time Campus Chat, Rich Visual Composer, Emojis & Media
   -------------------------------------------------------------------------- */

const EMOJI_CATEGORIES = [
  { id: "smileys", icon: "😀", label: "Smileys & Emotion" },
  { id: "gestures", icon: "👋", label: "People & Gestures" },
  { id: "hearts", icon: "❤️", label: "Hearts & Symbols" },
  { id: "animals", icon: "🐶", label: "Animals & Nature" },
  { id: "food", icon: "🍕", label: "Food & Drink" },
  { id: "activities", icon: "⚽", label: "Activities & Sports" },
  { id: "travel", icon: "🚗", label: "Travel & Places" },
  { id: "objects", icon: "💡", label: "Objects" },
  { id: "flags", icon: "🇦🇲", label: "Flags" },
];

const EMOJI_DATABASE = {
  smileys: [
    ["😀", "Grinning Face", "grin happy smile smileys joyful"],
    ["😃", "Grinning Face Big Eyes", "happy smile exciting joyful"],
    ["😄", "Grinning Smiling Eyes", "laugh smile laugh fun"],
    ["😁", "Beaming Face", "teeth smile beaming proud"],
    ["😆", "Grinning Squinting Face", "laughing haha lol giggle"],
    ["😅", "Grinning Face Sweat", "nervous hot sweat relief phew"],
    ["🤣", "Rolling on Floor Laughing", "rofl haha lmfao hilarious dead dying"],
    ["😂", "Face with Tears of Joy", "crying laughing joy lol lmao haha"],
    ["🙂", "Slightly Smiling Face", "smile ok fine nice pleasant"],
    ["🙃", "Upside Down Face", "sarcasm silly ironic humor"],
    ["😉", "Winking Face", "wink flirt joke playful cheeky"],
    ["😊", "Smiling Face with Eyes", "blush warm sweet kind"],
    ["😇", "Smiling Face with Halo", "angel holy innocent blessed good"],
    ["🥰", "Smiling Face with Hearts", "love crush adore sweet fond"],
    ["😍", "Heart Eyes", "love romance heart enamored infatuated"],
    ["🤩", "Star-Struck", "star eyes wow amazing impressed dazzled"],
    ["😘", "Face Blowing a Kiss", "kiss love kissy affection mwah"],
    ["😋", "Face Savoring Food", "yum delicious tasty tongue lick"],
    ["😛", "Face with Tongue", "silly cheeky tongue out blep"],
    ["😜", "Winking Face with Tongue", "crazy party joke tease wild"],
    ["🤪", "Zany Face", "wild crazy goof party goofy wacky"],
    ["😝", "Squinting Face with Tongue", "tease prank haha playful"],
    ["🤑", "Money Mouth", "dollar rich cash profit jackpot bucks"],
    ["🤗", "Smiling Face with Open Hands", "hug friendly embrace warm welcome"],
    ["🫣", "Face with Peeking Eye", "peek shy scared cringe glimpse"],
    ["🤫", "Shushing Face", "quiet silence shh secret whisper"],
    ["🤔", "Thinking Face", "think ponder wonder hmm suspect question"],
    ["🫡", "Saluting Face", "salute respect soldier yes sir honor"],
    ["🤐", "Zipper Mouth", "secret shut quiet silent zipped"],
    ["🤨", "Raised Eyebrow", "skeptical doubt suspicious rock questioning"],
    ["😐", "Neutral Face", "meh straight blank poker face"],
    ["😑", "Expressionless", "unimpressed bored flat deadpan"],
    ["😶", "Face Without Mouth", "speechless mute silence no comment"],
    ["🫥", "Dotted Line Face", "invisible ghost ignore blend in"],
    ["😏", "Smirking Face", "smug sly clever flirt knowing"],
    ["😒", "Unamused Face", "annoyed displeased bored rolling eyes"],
    ["🙄", "Face with Rolling Eyes", "eye roll whatever duh boring"],
    ["😬", "Grimacing Face", "awkward yikes cringe teeth oof"],
    ["🤥", "Lying Face", "pinocchio lie deceit fake nose"],
    ["😌", "Relieved Face", "peace calm zen phew relaxed"],
    ["😔", "Pensive Face", "sad down depressed gloomy pensive"],
    ["😪", "Sleepy Face", "tired tear sleep snooze snot"],
    ["🤤", "Drooling Face", "drool crave food sleep hungry"],
    ["😴", "Sleeping Face", "sleep zzz bedtime snore rest"],
    ["😷", "Medical Mask", "sick doctor virus covid safe ill"],
    ["🤒", "Face with Thermometer", "sick fever ill flu temp virus"],
    ["🤕", "Head-Bandage", "hurt injured pain ouch wound head"],
    ["🤢", "Nauseated Face", "green gross sick throw up disgusted"],
    ["🤮", "Face Vomiting", "puke sick throw up barf vomit gross"],
    ["🤧", "Sneezing Face", "sneeze cold allergy tissue achoo"],
    ["🥵", "Hot Face", "sweat heat spicy boil summer hot"],
    ["🥶", "Cold Face", "freeze ice cold winter frost shivering"],
    ["🥴", "Woozy Face", "drunk tipsy dazed dizzy hungover"],
    ["😵", "Crossed-Out Eyes", "dead knocked out fainting stunned"],
    ["🤯", "Exploding Head", "mind blown shock crazy wow incredible"],
    ["🤠", "Cowboy Hat Face", "western yeehaw texas ranch hat"],
    ["🥳", "Partying Face", "party celebrate birthday fiesta horn hat"],
    ["🥸", "Disguised Face", "spy mustache glasses hidden incognito disguise"],
    ["😎", "Smiling with Sunglasses", "cool swag badass sunny chill rad"],
    ["🤓", "Nerd Face", "geek smart study nerd exam glasses books"],
    ["🧐", "Face with Monocle", "curious investigate fancy classy inspect"],
    ["😕", "Confused Face", "confused puzzled what huh lost"],
    ["😟", "Worried Face", "anxious concern troubled nervous scared"],
    ["🙁", "Slightly Frowning", "frown sad disappointment bummed"],
    ["😮", "Open Mouth", "surprised wow gasp shock amazed"],
    ["😯", "Hushed Face", "surprise quiet stunned whoa"],
    ["😲", "Astonished Face", "shocked speechless amazed jaw drop"],
    ["😳", "Flushed Face", "blush embarrassment red shock wide eyes"],
    ["🥺", "Pleading Face", "puppy eyes please beg cute sad needy"],
    ["🥹", "Holding Back Tears", "touched proud emotional weep gratitude"],
    ["😦", "Frowning Face Open Mouth", "scared stunned bad unhappy"],
    ["😨", "Fearful Face", "afraid scare fear terror panicked"],
    ["😰", "Anxious Face with Sweat", "nervous sweat worry distress blue"],
    ["😥", "Sad but Relieved", "phew close call sigh sweat relief"],
    ["😢", "Crying Face", "tear sad weep cry heartbroken"],
    ["😭", "Loudly Crying Face", "bawling weeping sobbing so sad flood tears"],
    ["😱", "Screaming in Fear", "scream horror spooky scary shock munch"],
    ["😖", "Confounded Face", "frustrated struggle groan agitated"],
    ["😣", "Persevering Face", "endure tough pain struggling"],
    ["😞", "Disappointed Face", "sad regret fail bummed upset"],
    ["😓", "Downcast Face with Sweat", "hard work stress tired effort"],
    ["😩", "Weary Face", "tired exhausted whine complain fed up"],
    ["😫", "Tired Face", "so tired give up stressed exhausted"],
    ["🥱", "Yawning Face", "sleepy yawn boring morning exhausted"],
    ["😤", "Steam from Nose", "angry triumph huff furious determination"],
    ["😡", "Pouting Face", "angry mad rage red furious outraged"],
    ["😠", "Angry Face", "mad irritated evil cross grim"],
    ["🤬", "Symbols on Mouth", "cursing swear angry rage explicit swearing"],
    ["😈", "Smiling with Horns", "devil mischievous wicked bad naughty"],
    ["👿", "Angry with Horns", "demon evil monster dark imp anger"],
    ["💀", "Skull", "dead skeleton haha dying ded death funny"],
    ["☠️", "Skull and Crossbones", "danger poison pirate death hazard warning"],
    ["💩", "Pile of Poo", "poop turd brown crap funny smile"],
    ["🤡", "Clown Face", "circus clown joke silly foolish circus"],
    ["👻", "Ghost", "spooky halloween boo haunt spirit ghost"],
    ["👽", "Alien", "ufo martian extraterrestrial outer space alien"],
    ["🤖", "Robot", "bot artificial intelligence tech automated ai"],
    ["🎃", "Jack-O-Lantern", "pumpkin halloween autumn harvest orange carved"],
    ["🔥", "Fire", "lit hot burning awesome lit flames flame lit"],
    ["✨", "Sparkles", "magic shiny sparkle twinkle stars clean glow"],
    ["💯", "Hundred Points", "perfect 100 score keep it real factual"],
  ],
  gestures: [
    ["👋", "Waving Hand", "wave hello goodbye hi hey greeting"],
    ["🤚", "Raised Back of Hand", "hand stop back raised palm"],
    ["🖐️", "Hand with Fingers Splayed", "high five palm open greeting stop"],
    ["✋", "Raised Hand", "stop halt high five pause wait"],
    ["🖖", "Vulcan Salute", "spock star trek peace live long prosper"],
    ["🫱", "Rightwards Hand", "reach hand gesture direction"],
    ["🫲", "Leftwards Hand", "reach hand gesture direction"],
    ["🫳", "Palm Down Hand", "drop dismiss pet gesture down"],
    ["🫴", "Palm Up Hand", "offer beckon summon come receive"],
    ["👌", "OK Hand", "ok okay perfect alright good fine excellent"],
    ["🤌", "Pinched Fingers", "italian what do you want mama mia gesture"],
    ["🤏", "Pinching Hand", "tiny little bit small short pinch"],
    ["✌️", "Victory Hand", "peace v victory two win celebrate"],
    ["🤞", "Crossed Fingers", "luck wish hopeful pray promise fingers"],
    ["🫰", "Hand Crossed Thumb", "finger heart money kpop snap saranghae"],
    ["🤟", "Love-You Gesture", "love you ily rock sign language deaf"],
    ["🤘", "Sign of the Horns", "rock metal party rock on cool heavy"],
    ["🤙", "Call Me Hand", "call phone shaka hang loose surf aloha"],
    ["👈", "Index Pointing Left", "left point arrow that way look"],
    ["👉", "Index Pointing Right", "right point arrow that way look"],
    ["👆", "Index Pointing Up", "up point ceiling sky this look above"],
    ["🖕", "Middle Finger", "rude offensive finger gesture fck"],
    ["👇", "Index Pointing Down", "down point below floor see look below"],
    ["☝️", "Index Pointing Upward", "point number one question idea listen"],
    ["🫵", "Index Pointing at Viewer", "you target choice point you audience"],
    ["👍", "Thumbs Up", "like approve good yes cool ok upvote great"],
    ["👎", "Thumbs Down", "dislike bad no downvote reject boo"],
    ["✊", "Raised Fist", "power solidarity punch strength revolution"],
    ["👊", "Oncoming Fist", "punch bro fist bump attack hit combat"],
    ["🤛", "Left-Facing Fist", "fist bump left pound brother"],
    ["🤜", "Right-Facing Fist", "fist bump right pound brother"],
    ["👏", "Clapping Hands", "applause bravo clap celebrate praise kudos"],
    ["🙌", "Raising Hands", "yay celebrate hooray praise ten hallelujah"],
    ["🫶", "Heart Hands", "love affection sweet heart hands caring"],
    ["👐", "Open Hands", "hug open jazz hands welcome embrace"],
    ["🤲", "Palms Up Together", "pray offering book hope dua supplication"],
    ["🤝", "Handshake", "deal agreement partner meet respect shake business"],
    ["🙏", "Folded Hands", "please thank you pray grateful namaste hope blessing"],
    ["✍️", "Writing Hand", "write pen note homework exam study author"],
    ["💅", "Nail Polish", "manicure nails slay queen drama sassy polish"],
    ["🤳", "Selfie", "phone camera photo selfie mirror pose"],
    ["💪", "Flexed Biceps", "muscle strong workout gym flex power fitness bicep"],
    ["🦾", "Mechanical Arm", "cyborg prosthetic robot arm bionic"],
    ["🧠", "Brain", "smart mind think intelligence intellect clever"],
    ["👀", "Eyes", "look see view stare watch suspicious look observe"],
    ["👁️", "Eye", "eye see watch illuminate look looker vision"],
    ["👅", "Tongue", "taste lick tongue flavor silly oral"],
    ["👄", "Mouth", "lips kiss talk lipstick speak mouth"],
    ["🧑", "Person", "human student peer individual youth"],
    ["👨‍🎓", "Student Man", "student graduate aua college degree university scholar"],
    ["👩‍🎓", "Student Woman", "student graduate aua college degree university woman alumna"],
    ["👨‍🏫", "Teacher Man", "professor instructor teacher faculty aua lecturer"],
    ["👩‍🏫", "Teacher Woman", "professor instructor teacher faculty woman aua lecturer"],
    ["👨‍💻", "Technologist Man", "coder developer programmer hacker laptop computer engineer"],
    ["👩‍💻", "Technologist Woman", "coder developer programmer hacker laptop computer woman engineer"],
  ],
  hearts: [
    ["❤️", "Red Heart", "love red romance passion heart true love"],
    ["🧡", "Orange Heart", "orange warm friendship love autumn"],
    ["💛", "Yellow Heart", "yellow sunshine loyalty best friend happiness"],
    ["💚", "Green Heart", "green eco nature envious organic safe"],
    ["💙", "Blue Heart", "blue trust aua student calm loyalty ocean"],
    ["💜", "Purple Heart", "purple royalty magic bts aesthetic lavender"],
    ["🖤", "Black Heart", "black emo goth sorrow dark metal"],
    ["🤍", "White Heart", "white pure peace wedding clear clean"],
    ["🤎", "Brown Heart", "brown earth chocolate warmth coffee"],
    ["💔", "Broken Heart", "heartbreak breakup pain dump sorrow sad tears"],
    ["❤️‍🔥", "Heart on Fire", "burning love passion lust flames hot desire"],
    ["❤️‍🩹", "Mending Heart", "healing recover better bandage heart heal"],
    ["💕", "Two Hearts", "love affection cute hearts floating"],
    ["💞", "Revolving Hearts", "dancing hearts spin in love swirl"],
    ["💓", "Beating Heart", "pulse heartbeat flutter excited love throb"],
    ["💗", "Growing Heart", "expanding warm blush excitement blooming"],
    ["💖", "Sparkling Heart", "sparkle shiny love glitter cute dazzle"],
    ["💘", "Heart with Arrow", "cupid romance struck falling in love shot"],
    ["💝", "Heart with Ribbon", "gift present valentines box wrapped love"],
    ["💟", "Heart Decoration", "purple white heart symbol badge"],
    ["☮️", "Peace Symbol", "peace hippy calm antiwar serene"],
    ["✝️", "Latin Cross", "christian cross faith church jesus"],
    ["☪️", "Star and Crescent", "islam muslim faith symbol moon"],
    ["☸️", "Wheel of Dharma", "buddhism dharma wheel faith balance"],
    ["☯️", "Yin Yang", "balance harmony taoism zen dualism"],
    ["☦️", "Orthodox Cross", "armenian apostolic orthodox cross christian faith"],
    ["⚠️", "Warning", "caution danger alert careful sign hazard risk"],
    ["⛔", "No Entry", "stop forbidden denied banned sign halt"],
    ["🚫", "Prohibited", "no banned restricted forbid cancel denied"],
    ["❌", "Cross Mark", "wrong no reject fail x error cancel incorrect"],
    ["✅", "Check Mark Button", "done correct yes pass verified success check ok agreed"],
    ["❓", "Question Mark", "what help wonder query quiz mystery ask"],
    ["❗", "Exclamation Mark", "warning alert important notice pay attention bang"],
    ["‼️", "Double Exclamation", "urgent loud bang critical notice extreme"],
    ["⁉️", "Exclamation Question", "what really huh disbelief surprise confusion"],
    ["♻️", "Recycling Symbol", "recycle green environment waste sustain eco"],
  ],
  animals: [
    ["🐶", "Dog Face", "puppy pet canine cute animal bark woof loyal"],
    ["🐱", "Cat Face", "kitty kitten feline meow pet animal cute"],
    ["🐭", "Mouse Face", "rat rodent cheese small mouse"],
    ["🐹", "Hamster Face", "cute rodent pet cheeks fluffy hamster"],
    ["🐰", "Rabbit Face", "bunny easter ears cute hopping rabbit"],
    ["🦊", "Fox Face", "fox sly red clever animal wild tail"],
    ["🐻", "Bear Face", "bear grizzly teddy forest animal brown"],
    ["🐼", "Panda Face", "panda bear bamboo cute black and white china"],
    ["🐨", "Koala Face", "koala australia eucalyptus cute bear marsupial"],
    ["🐯", "Tiger Face", "tiger cat wild predator stripe roar jungle"],
    ["🦁", "Lion Face", "lion king pride mane roar predator safari"],
    ["🐮", "Cow Face", "cow milk farm bovine moo beef livestock"],
    ["🐷", "Pig Face", "pig pork farm oink bacon cute barn"],
    ["🐸", "Frog Face", "frog toad ribbit pond amphibian green hop"],
    ["🐵", "Monkey Face", "monkey primate banana ape cheeky jungle"],
    ["🐔", "Chicken", "bird poultry farm egg rooster hen cluck"],
    ["🐧", "Penguin", "bird ice antarctica waddle cute flightless tuxedo"],
    ["🐦", "Bird", "tweet chirp avian feather flyer sky robin"],
    ["🦆", "Duck", "mallard quack pond bird water waterfowl duckling"],
    ["🦅", "Eagle", "eagle bird freedom raptor predator armenia coat of arms"],
    ["🦉", "Owl", "owl wise nocturnal night bird smart study hoot"],
    ["🦇", "Bat", "bat night cave vampire spooky halloween wings"],
    ["🐺", "Wolf", "wolf pack howl wild animal predator moon"],
    ["🐴", "Horse Face", "horse pony stallion ride equine farm gallop"],
    ["🦄", "Unicorn", "magical fantasy horse horn colorful rainbow mythical"],
    ["🐝", "Honeybee", "bee honey sting pollinate buzz insect sweet"],
    ["🦋", "Butterfly", "flutter insect wings transformation beauty nature caterpillar"],
    ["🐢", "Turtle", "tortoise slow reptile shell ocean green calm"],
    ["🐍", "Snake", "serpent reptile venom hiss slither dangerous snake"],
    ["🐙", "Octopus", "tentacles ocean sea creature squid smart eight"],
    ["🐬", "Dolphin", "ocean mammal sea swimmer marine smart playful"],
    ["🐳", "Spouting Whale", "whale ocean blowhole water big giant leviathan"],
    ["🦈", "Shark", "shark predator ocean jaws sea teeth danger fin"],
    ["🌲", "Evergreen Tree", "pine tree forest nature winter wood evergreen"],
    ["🌳", "Deciduous Tree", "tree green park shade wood foliage oak"],
    ["🌴", "Palm Tree", "palm tropical beach island vacation coconut warm"],
    ["🌱", "Seedling", "plant sprout green growth new nature garden grow"],
    ["🌿", "Herb", "leaf green botanical medicinal plant cook mint"],
    ["🍀", "Four Leaf Clover", "lucky fortune lucky clover rare green st patrick"],
    ["💐", "Bouquet", "flowers gift romance celebration bloom flora petals"],
    ["🌸", "Cherry Blossom", "sakura bloom pink spring flower japan floral"],
    ["🌹", "Rose", "red flower romance love valentine flora smell thorn"],
    ["🌻", "Sunflower", "sunflower summer yellow seed tall bloom flora field"],
    ["🌞", "Sun with Face", "sunny sunshine warm bright morning day summer"],
    ["🌙", "Crescent Moon", "night sleepy moon dream sky bedtime sleep"],
    ["⭐", "Star", "yellow star favorite rating review shiny sky astral"],
    ["⚡", "High Voltage", "lightning electric storm flash energy thunder power bolt"],
    ["🌈", "Rainbow", "colorful pride rain weather spectrum hope sky colors"],
    ["☀️", "Sun", "sunny heat summer day bright weather warm ray"],
    ["🌧️", "Cloud with Rain", "rain downpour weather stormy drop wet drizzle"],
    ["❄️", "Snowflake", "snow cold winter frost freeze holiday chilly ice"],
  ],
  food: [
    ["🍏", "Green Apple", "apple fruit healthy fresh green sour granny"],
    ["🍎", "Red Apple", "apple fruit sweet healthy armenian orchard red"],
    ["🍐", "Pear", "pear fruit sweet orchard juicy green"],
    ["🍊", "Tangerine", "orange citrus fruit vitamin c juice peeled mandarin"],
    ["🍋", "Lemon", "citrus sour yellow lemonade tart juice zest"],
    ["🍌", "Banana", "banana potassium fruit yellow peel monkey snack ripe"],
    ["🍉", "Watermelon", "summer melon juicy sweet red slice fruit seeds"],
    ["🍇", "Grapes", "grape wine fruit purple green bunch armenia areni"],
    ["🍓", "Strawberry", "berry red sweet dessert fruit shortcake jam"],
    ["🍒", "Cherries", "cherry sweet red twin fruit orchard tart"],
    ["🍑", "Peach", "peach sweet fuzzy juicy fruit butt emoji apricot"],
    ["🍍", "Pineapple", "tropical fruit sweet spiky yellow hawaii ananas"],
    ["🥥", "Coconut", "tropical coconut milk island shell palm oil"],
    ["🥑", "Avocado", "guacamole toast keto healthy green fat butter seed"],
    ["🥦", "Broccoli", "vegetable green healthy fiber diet cabbage tree"],
    ["🌽", "Ear of Corn", "maize corn on the cob yellow grain farm popcorn sweet"],
    ["🌶️", "Hot Pepper", "chili spicy hot pepper red fire mexican seasoning jalapeño"],
    ["🥐", "Croissant", "french pastry butter bakery breakfast flaky bread cafe"],
    ["🍞", "Bread", "loaf bakery toast slice carb sandwich wheat lavash"],
    ["🥖", "Baguette Bread", "french bread bakery crusty loaf sandwich long"],
    ["🧀", "Cheese Wedge", "cheddar swiss dairy yellow mouse snack appetizer lori"],
    ["🥚", "Egg", "breakfast protein hen farm boil cook scramble shell"],
    ["🍳", "Cooking", "fried egg skillet breakfast pan cook fry sunny side"],
    ["🥞", "Pancakes", "flapjack syrup butter stack breakfast sweet brunch hotcakes"],
    ["🧇", "Waffle", "belgian waffle breakfast syrup butter grid sweet waffle"],
    ["🥓", "Bacon", "crispy pork breakfast strip sizzle meat savory breakfast"],
    ["🥩", "Cut of Meat", "steak beef butcher protein dinner cook grill khorovats"],
    ["🍗", "Poultry Leg", "chicken leg drumstick fried turkey thanksgiving meat wings"],
    ["🌭", "Hot Dog", "frankfurter sausage bun mustard stadium fast food wiener"],
    ["🍔", "Hamburger", "burger cheeseburger fast food beef bun grill diner patty"],
    ["🍟", "French Fries", "potato fries chips mcdonalds fast food salted crispy potato"],
    ["🍕", "Pizza", "slice cheese pepperoni delivery italian crust pie fast food pizza"],
    ["🥪", "Sandwich", "deli sub lunch ham bread slice cheese snack toast"],
    ["🌮", "Taco", "mexican shell beef salsa crunch dinner street food taco"],
    ["🌯", "Burrito", "wrap mexican beans rice cheese shawarma rolled shaurma"],
    ["🥗", "Green Salad", "healthy lettuce vegetable diet bowl dressing tossed greens"],
    ["🍝", "Spaghetti", "pasta noodles italian tomato sauce marinara dinner pasta"],
    ["🍜", "Steaming Bowl", "ramen noodles soup broth chopstick hot asian meal udon"],
    ["🍣", "Sushi", "nigiri raw fish salmon rice japanese seafood roll maki"],
    ["🍤", "Fried Shrimp", "tempura seafood prawn fried crispy snack shrimp"],
    ["🍦", "Soft Ice Cream", "vanilla swirl cone summer dessert frozen dairy softserve"],
    ["🍰", "Shortcake", "cake slice birthday pastry sweet dessert strawberry bakery cake"],
    ["🎂", "Birthday Cake", "candles party celebrate sweet dessert frosting anniversary cake"],
    ["🍩", "Doughnut", "donut sprinkles glaze sweet pastry bakery coffee snack doughnut"],
    ["🍪", "Cookie", "chocolate chip bakery sweet snack milk baked crunch cookie"],
    ["🍫", "Chocolate Bar", "cocoa sweet dessert candy treat dark milk square chocolate"],
    ["🍿", "Popcorn", "cinema movie cinema snack butter corn salt kernel cinema"],
    ["☕", "Hot Beverage", "coffee tea morning cafe espresso latte cappuccino brew armenian jazzve"],
    ["🧋", "Bubble Tea", "boba milk tea tapioca pearls straw sweet asian tapioca"],
    ["🍺", "Beer Mug", "beer ale lager pub drink alcohol cheers bar toast kilikia"],
    ["🍻", "Clinking Beer Mugs", "cheers celebrate drinks party pub toast bar beers"],
    ["🍷", "Wine Glass", "red wine vineyard armenia alcohol grape bar dinner areni"],
    ["🥂", "Clinking Glasses", "champagne celebration cheers toast wedding new year event bubbles"],
    ["🍸", "Cocktail Glass", "martini olive lounge bar alcohol drink classy party cocktail"],
  ],
  activities: [
    ["⚽", "Soccer Ball", "football soccer sport game world cup fifa kick match"],
    ["🏀", "Basketball", "nba hoop dribble sport court game dunk ball"],
    ["🏈", "American Football", "nfl touchdown gridiron pigskin super bowl helmet ball"],
    ["⚾", "Baseball", "mlb home run pitcher bat sport game strike ball"],
    ["🎾", "Tennis", "wimbledon racket court match serve grand slam sport ball"],
    ["🏐", "Volleyball", "beach spike net sport game summer sand ball"],
    ["🏓", "Ping Pong", "table tennis paddle ball paddle tournament sport pingpong"],
    ["🏸", "Badminton", "shuttlecock bird racket net sport gym shuttle"],
    ["🥊", "Boxing Glove", "boxing fight punch match combat champion sparring glove"],
    ["🥋", "Martial Arts Uniform", "karate judo taekwondo gi belt fight training uniform"],
    ["🛹", "Skateboard", "skate deck wheels halfpipe ollie street board skater"],
    ["🎿", "Skis", "skiing snow winter tsaghkadzor resort mountain alpine sport skis"],
    ["🏂", "Snowboard", "snowboard winter mountain powder shred halfpipe board"],
    ["🏋️", "Weight Lifter", "workout gym bench press fitness muscle dumbbell bodybuilder lift"],
    ["🏃", "Runner", "marathon jog sprint speed cardio cardio workout race running"],
    ["🧗", "Climber", "rock climbing bouldering mountain summit outdoor sport climb"],
    ["🏊", "Swimmer", "swimming pool water race stroke laps aquatic sport swim"],
    ["🚴", "Bicyclist", "bike cycling tour ride race cardio pedal workout cycling"],
    ["🏆", "Trophy", "champion first place win award victory cup gold tournament winner"],
    ["🥇", "1st Place Medal", "gold winner first champion prize medal number one gold"],
    ["🥈", "2nd Place Medal", "silver second place runner up medal prize silver"],
    ["🥉", "3rd Place Medal", "bronze third place medal prize honor bronze"],
    ["🎮", "Video Game", "gaming controller console playstation xbox nintendo gamer steam"],
    ["🎲", "Game Die", "dice board game tabletop roll luck casino random chance dice"],
    ["♟️", "Chess Pawn", "chess board strategy game checkmate king queen grandmaster armenia"],
    ["🎯", "Bullseye", "darts target archery goal hit accuracy direct win target"],
    ["🎳", "Bowling", "pins strike spare alley ball lane sport game bowling"],
    ["🎨", "Artist Palette", "painting art drawing colors canvas create design brush artist"],
    ["🎬", "Clapper Board", "cinema film movie directing take production hollywood video movie"],
    ["🎤", "Microphone", "karaoke sing music speech audio concert podcast stage mic"],
    ["🎧", "Headphone", "music audio podcast beats sound listen dj tracks headset"],
    ["🎸", "Guitar", "acoustic rock electric music strings instrument chord band guitar"],
    ["🎹", "Musical Keyboard", "piano synth instrument keys notes music song classical piano"],
  ],
  travel: [
    ["🚗", "Automobile", "car vehicle drive road sedan traffic travel commute auto"],
    ["🚕", "Taxi", "cab uber rideshare yellow airport city transport yandex gg"],
    ["🚙", "SUV", "car offroad jeep truck all wheel drive transport jeep"],
    ["🚌", "Bus", "city bus transit public transportation marshrutka school commuter bus"],
    ["🚎", "Trolleybus", "trolley transit electric city yerevan transport wire bus"],
    ["🏎️", "Racing Car", "f1 formula one speed race fast motorsport track racecar"],
    ["🚓", "Police Car", "cop police emergency siren 911 patrol law officer patrol"],
    ["🚑", "Ambulance", "emergency medical paramedics hospital siren rush rescue med"],
    ["🚒", "Fire Engine", "fire truck firefighter emergency siren ladder water fire"],
    ["🏍️", "Motorcycle", "motorbike bike chopper speed engine biker fast moto"],
    ["🛵", "Motor Scooter", "vespa moped delivery courier city scooter transport moped"],
    ["🚲", "Bicycle", "bike cycle eco commute pedal fitness city lane cycling"],
    ["🛴", "Kick Scooter", "electric scooter bird lime commute city sidewalk scooter"],
    ["🚨", "Police Car Light", "siren emergency flashing beacon alarm alert red blue siren"],
    ["🚇", "Metro", "subway underground train yerevan transit public commute station metro"],
    ["✈️", "Airplane", "plane flight travel airline vacation zvartnots airport sky flight"],
    ["🛫", "Airplane Departure", "takeoff flight leave airport trip vacation departure fly"],
    ["🛬", "Airplane Arrival", "landing flight arrive homecoming airport trip arrival land"],
    ["🚀", "Rocket", "space launch mission moon mars nasa astronaut takeoff speed rocket"],
    ["🛸", "Flying Saucer", "ufo alien spaceship invasion mystery sky saucer"],
    ["🚁", "Helicopter", "chopper rotor fly rescue pilot air transport heli"],
    ["🚢", "Ship", "cruise boat sea ferry ocean voyage transport vessel marine ship"],
    ["🗺️", "World Map", "travel geography atlas exploration trip locations world country map"],
    ["🗿", "Moai", "statue stone easter island ancient rock face meme stoneface"],
    ["🏰", "Castle", "fairytale royalty stone medieval fortress kingdom palace fortress"],
    ["🏟️", "Stadium", "arena sports concert match crowd fans field bleachers stadium"],
    ["🏕️", "Camping", "tent campfire outdoor wilderness nature hike sleep stars camp"],
    ["🏖️", "Beach with Umbrella", "beach sand ocean sea summer sunny vacation relax beach"],
    ["⛰️", "Mountain", "peak summit alps ararat hiking outdoor nature scenic landscape ararat"],
    ["🏠", "House", "home building residence roof residence dwelling domestic family house"],
    ["🏢", "Office Building", "corporate workplace skyscraper commercial work company agency office"],
    ["🏫", "School", "aua university academy college campus class education lecture uni"],
    ["⛪", "Church", "temple monastery chapel armenian church cross apostolic worship church"],
  ],
  objects: [
    ["💡", "Light Bulb", "idea bright smart creativity invent power energy think light idea"],
    ["📱", "Mobile Phone", "iphone android smartphone screen device call text app phone"],
    ["💻", "Laptop", "macbook computer study tech code programming homework online laptop"],
    ["⌨️", "Keyboard", "typing keys computer mechanical desktop code gamer type keyboard"],
    ["🖥️", "Desktop Computer", "monitor pc display workstation screen rig office computer"],
    ["📷", "Camera", "photo picture photography snapshot lens memory digital camera"],
    ["📸", "Camera with Flash", "photograph flash paparazzi capture image memory portrait photo"],
    ["🔍", "Magnifying Glass", "search find investigate research detect query inspect find"],
    ["🔬", "Microscope", "science lab biology chemistry experiment study lab research microscope"],
    ["🔋", "Battery", "power energy charge mobile electronics level full percent battery"],
    ["🔌", "Electric Plug", "socket wall outlet electricity charging adapter wire plug in cord"],
    ["💸", "Money with Wings", "cash spend fly away loss payment inflation broke transfer money"],
    ["💵", "Dollar Banknote", "money cash bill usd currency pay price profit funds dollar"],
    ["💰", "Money Bag", "wealth rich bag loot profit millionaire jackpot coins treasury bag"],
    ["💳", "Credit Card", "visa mastercard pay purchase debt bank tap contactless swipe card"],
    ["💎", "Gem Stone", "diamond jewel precious crystal expensive luxury treasure rare shine gem"],
    ["⚖️", "Balance Scale", "justice law court legal equality weighing scale fair attorney scale"],
    ["🔑", "Key", "unlock access door secret code password lock security key key"],
    ["🔒", "Locked", "secure safety private protection padlock safe encrypt guard lock"],
    ["🔓", "Unlocked", "open access free padlock security insecure breach unlock"],
    ["🔔", "Bell", "notification ring alert alarm reminder notice chime sound bell"],
    ["📦", "Package", "box delivery amazon shipping parcel post package order cardboard box"],
    ["✉️", "Envelope", "mail letter email message contact post address paper envelope"],
    ["📧", "Email", "inbox message electronic letter mail send correspondence notification email"],
    ["📝", "Memo", "pencil write note document draft paper list task homework plan memo"],
    ["📚", "Books", "study library reading textbook course syllabus knowledge learn exam books"],
    ["📖", "Open Book", "read story manual study literature learning pages book book"],
    ["📎", "Paperclip", "attach document clip file hold stationary office link clip"],
    ["📌", "Pushpin", "pin notice board sticky corkboard location attach mark tack pin"],
    ["📍", "Round Pushpin", "location map pin spot destination address placed here mark location"],
    ["🗑️", "Wastebasket", "trash delete bin discard garbage remove rubbish junk trash"],
  ],
  flags: [
    ["🇦🇲", "Armenia", "armenia yerevan hayastan flag tricolor red blue orange national homeland"],
    ["🇺🇸", "United States", "usa america stars stripes american flag united states"],
    ["🇫🇷", "France", "france french paris flag tricolor europe"],
    ["🇩🇪", "Germany", "germany deutschland berlin flag europe"],
    ["🇬🇧", "United Kingdom", "uk britain london union jack british flag"],
    ["🇪🇺", "European Union", "eu europe european union flag stars blue"],
    ["🇷🇺", "Russia", "russia moscow flag tricolor federation"],
    ["🇬🇪", "Georgia", "georgia tbilisi sakartvelo cross flag caucasian neighbor"],
    ["🇮🇷", "Iran", "iran tehran persia neighbor flag"],
    ["🇬🇷", "Greece", "greece athens hellas cross flag mediterranean"],
    ["🇮🇹", "Italy", "italy rome italia flag tricolor europe"],
    ["🇪🇸", "Spain", "spain madrid espana flag europe"],
    ["🇨🇦", "Canada", "canada ottawa maple leaf flag north america"],
    ["🇦🇺", "Australia", "australia canberra sydney southern cross oceania flag"],
    ["🇧🇷", "Brazil", "brazil brasilia south america green yellow flag"],
    ["🇯🇵", "Japan", "japan tokyo nippon rising sun flag asia"],
    ["🇰🇷", "South Korea", "korea seoul taegeukgi flag asia kpop"],
    ["🇨🇳", "China", "china beijing red stars flag asia"],
    ["🇮🇳", "India", "india new delhi tricolor chakra flag asia"],
    ["🏁", "Chequered Flag", "racing finish line formula one winner finish complete done flag"],
    ["🚩", "Triangular Flag", "red flag warning alert danger mark signal point flag"],
    ["🏳️‍🌈", "Rainbow Flag", "pride lgbtq rainbow freedom identity diversity love equality pride"],
  ],
};

/* --------------------------------------------------------------------------
   Emoji Picker Controller
   -------------------------------------------------------------------------- */

let emojiPickerInitialized = false;
const DEFAULT_QUICK_EMOJIS = ["🔥", "❤️", "😂", "🙏", "😭", "💀", "✨", "🎉", "💯", "👍", "🇦🇲", "🎓"];

function getRecentQuickEmojis() {
  try {
    const raw = localStorage.getItem("aua_hub_recent_emojis");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, 12);
      }
    }
  } catch { }
  return DEFAULT_QUICK_EMOJIS;
}

function recordRecentEmoji(emoji) {
  if (!emoji) return;
  try {
    const list = getRecentQuickEmojis().filter((e) => e !== emoji);
    list.unshift(emoji);
    localStorage.setItem("aua_hub_recent_emojis", JSON.stringify(list.slice(0, 12)));
    renderEmojiQuickBar();
  } catch { }
}

function renderEmojiQuickBar() {
  const bar = document.getElementById("emojiQuickBar");
  if (!bar) return;
  const emojis = getRecentQuickEmojis();
  bar.innerHTML =
    `<span class="emoji-quick-label">⚡ Quick</span>` +
    emojis
      .map(
        (em) => `
        <button
          type="button"
          class="emoji-quick-btn"
          onclick="insertEmoji('${escapeHtml(em)}')"
          title="Insert ${escapeHtml(em)}"
        >${em}</button>
      `
      )
      .join("");
}

function initEmojiPicker() {
  if (emojiPickerInitialized) return;
  emojiPickerInitialized = true;
  renderEmojiQuickBar();
  renderEmojiCategoryTabs();
  renderEmojiGrid(state.activeEmojiCategory || "smileys", "");

  // Close picker on outside click
  document.addEventListener("click", (e) => {
    const picker = document.getElementById("chatEmojiPicker");
    const toggleBtn = document.getElementById("chatEmojiToggleBtn");
    if (!picker || picker.classList.contains("hidden")) return;
    if (!picker.contains(e.target) && !toggleBtn?.contains(e.target)) {
      closeEmojiPicker();
    }
  });

  // Close on Esc key
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeEmojiPicker();
      closeProfileAvatarViewer();
    }
  });

  // Reposition on window resize if open
  window.addEventListener("resize", () => {
    const picker = document.getElementById("chatEmojiPicker");
    if (picker && !picker.classList.contains("hidden")) {
      positionEmojiPicker();
    }
  });
}

function renderEmojiCategoryTabs() {
  const container = document.getElementById("emojiCategoryTabs");
  if (!container) return;
  container.innerHTML = EMOJI_CATEGORIES.map((cat) => `
    <button
      type="button"
      class="emoji-tab-btn ${cat.id === state.activeEmojiCategory ? "active" : ""}"
      onclick="switchEmojiCategory('${cat.id}')"
      title="${escapeHtml(cat.label)}"
    >${cat.icon}</button>
  `).join("");
}

function switchEmojiCategory(catId) {
  state.activeEmojiCategory = catId;
  const searchInput = document.getElementById("emojiSearchInput");
  if (searchInput) {
    searchInput.value = "";
    state.emojiSearchQuery = "";
    const clearBtn = document.getElementById("emojiClearSearchBtn");
    if (clearBtn) clearBtn.classList.add("hidden");
  }
  renderEmojiCategoryTabs();
  renderEmojiGrid(catId, "");
}

function renderEmojiGrid(catId, query = "") {
  const grid = document.getElementById("emojiGrid");
  if (!grid) return;

  const q = (query || "").trim().toLowerCase();
  let matches = [];

  if (q) {
    // Search across ALL categories
    for (const [category, items] of Object.entries(EMOJI_DATABASE)) {
      for (const item of items) {
        const [emoji, name, keywords] = item;
        if (name.toLowerCase().includes(q) || keywords.toLowerCase().includes(q) || emoji.includes(q)) {
          matches.push(item);
        }
      }
    }
  } else {
    matches = EMOJI_DATABASE[catId] || [];
  }

  if (matches.length === 0) {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align:center; padding:36px 12px; color:var(--text-secondary); font-size:13px;">
        No emojis found for "${escapeHtml(query)}"
      </div>
    `;
    return;
  }

  grid.innerHTML = matches.map(([emoji, name, keywords]) => `
    <button
      type="button"
      class="emoji-item"
      title="${escapeHtml(name)}"
      data-emoji="${escapeHtml(emoji)}"
      data-name="${escapeHtml(name)}"
      onmouseenter="showEmojiFooterPreview('${escapeHtml(emoji)}', '${escapeHtml(name)}')"
      onclick="insertEmoji('${escapeHtml(emoji)}')"
    >${emoji}</button>
  `).join("");
}

function filterEmojis(val) {
  state.emojiSearchQuery = val;
  const clearBtn = document.getElementById("emojiClearSearchBtn");
  if (clearBtn) {
    clearBtn.classList.toggle("hidden", !val);
  }
  renderEmojiGrid(state.activeEmojiCategory, val);
}

function clearEmojiSearch() {
  const input = document.getElementById("emojiSearchInput");
  if (input) {
    input.value = "";
    input.focus();
  }
  filterEmojis("");
}

function showEmojiFooterPreview(emoji, name) {
  const sample = document.getElementById("emojiPreviewSample");
  const label = document.getElementById("emojiPreviewName");
  if (sample) sample.textContent = emoji;
  if (label) label.textContent = name;
}

function toggleEmojiPicker(e) {
  if (e) {
    e.stopPropagation();
    e.preventDefault();
  }
  initEmojiPicker();
  const picker = document.getElementById("chatEmojiPicker");
  if (!picker) return;
  const isOpen = !picker.classList.contains("hidden");
  if (isOpen) {
    closeEmojiPicker();
  } else {
    openEmojiPicker();
  }
}

function positionEmojiPicker() {
  const picker = document.getElementById("chatEmojiPicker");
  const btn = document.getElementById("chatEmojiToggleBtn");
  const container = document.querySelector(".spam-chat-container");
  if (!picker || !btn || !container) return;

  if (window.innerWidth <= 768) {
    picker.style.left = "";
    picker.style.right = "";
    picker.style.bottom = "";
    picker.style.top = "";
    picker.style.maxHeight = "";
    return;
  }

  const btnRect = btn.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const pickerWidth = picker.offsetWidth || 376;

  // Align picker's left edge near the emoji toggle button
  let left = btnRect.left - containerRect.left - 4;

  // Boundary checks: keep cleanly inside chat container
  const maxLeft = Math.max(12, containerRect.width - pickerWidth - 14);
  if (left > maxLeft) left = maxLeft;
  if (left < 14) left = 14;

  // Position vertically right above the emoji toggle button
  const bottom = Math.max(70, containerRect.bottom - btnRect.top + 10);
  const maxHeight = Math.max(280, Math.min(420, containerRect.height - bottom - 14));

  picker.style.left = `${Math.round(left)}px`;
  picker.style.right = "auto";
  picker.style.bottom = `${Math.round(bottom)}px`;
  picker.style.maxHeight = `${Math.round(maxHeight)}px`;
}

function openEmojiPicker() {
  initEmojiPicker();
  const picker = document.getElementById("chatEmojiPicker");
  const toggleBtn = document.getElementById("chatEmojiToggleBtn");
  if (!picker) return;
  renderEmojiQuickBar();
  picker.classList.remove("hidden");
  if (toggleBtn) toggleBtn.classList.add("active");
  positionEmojiPicker();
  const searchInput = document.getElementById("emojiSearchInput");
  if (searchInput && window.innerWidth > 768) {
    setTimeout(() => searchInput.focus(), 50);
  }
}

function closeEmojiPicker() {
  const picker = document.getElementById("chatEmojiPicker");
  const toggleBtn = document.getElementById("chatEmojiToggleBtn");
  if (picker) picker.classList.add("hidden");
  if (toggleBtn) toggleBtn.classList.remove("active");
}

function insertEmoji(emoji) {
  const input = document.getElementById("chatRichInput");
  if (!input) return;

  restoreChatInputSelection();

  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const range = sel.getRangeAt(0);
    if (input.contains(range.commonAncestorContainer) || input === range.commonAncestorContainer) {
      range.deleteContents();
      const textNode = document.createTextNode(emoji);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.setEndAfter(textNode);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      input.appendChild(document.createTextNode(emoji));
    }
  } else {
    input.appendChild(document.createTextNode(emoji));
  }

  recordRecentEmoji(emoji);

  // Trigger input event to update state and placeholder
  input.dispatchEvent(new Event("input", { bubbles: true }));
  saveChatInputSelection();
  updateFormatToolbarActiveStates();
}

function backspaceChatEmoji() {
  const input = document.getElementById("chatRichInput");
  if (!input) return;
  restoreChatInputSelection();
  try {
    document.execCommand("delete", false, null);
  } catch {
    const text = input.textContent || "";
    if (text.length > 0) {
      const chars = Array.from(text);
      chars.pop();
      input.textContent = chars.join("");
    }
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
  saveChatInputSelection();
  updateFormatToolbarActiveStates();
}

/* --------------------------------------------------------------------------
   Visual Rich Text Formatting (No Raw Tags in Typing Field)
   Robust Desktop & Mobile Formatting Logic with Real-time Active States
   -------------------------------------------------------------------------- */

let savedChatSelectionRange = null;
let lastFormatActionTimestamp = 0;

function saveChatInputSelection() {
  const input = document.getElementById("chatRichInput");
  const sel = window.getSelection();
  if (!input || !sel || sel.rangeCount === 0) return;
  try {
    const range = sel.getRangeAt(0);
    if (input.contains(range.commonAncestorContainer) || input === range.commonAncestorContainer) {
      savedChatSelectionRange = range.cloneRange();
    }
  } catch { }
}

function restoreChatInputSelection() {
  const input = document.getElementById("chatRichInput");
  if (!input) return;
  input.focus();
  const sel = window.getSelection();
  if (!sel) return;

  if (savedChatSelectionRange) {
    try {
      sel.removeAllRanges();
      sel.addRange(savedChatSelectionRange);
      return;
    } catch { }
  }

  // Fallback: place caret at the end of input
  try {
    const range = document.createRange();
    range.selectNodeContents(input);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    savedChatSelectionRange = range.cloneRange();
  } catch { }
}

function getClosestAncestorTag(node, tagName, stopElement) {
  let curr = node;
  const target = tagName.toLowerCase();
  while (curr && curr !== stopElement && curr !== document.body) {
    if (curr.nodeType === Node.ELEMENT_NODE && curr.tagName.toLowerCase() === target) {
      return curr;
    }
    curr = curr.parentNode;
  }
  return null;
}

function isCaretAtEndOfElement(sel, element) {
  if (!sel || sel.rangeCount === 0 || !element) return false;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;

  try {
    const endRange = document.createRange();
    endRange.selectNodeContents(element);
    endRange.setStart(range.endContainer, range.endOffset);
    const trailingText = endRange.toString().replace(/\u200B/g, "");
    return trailingText.length === 0;
  } catch {
    return false;
  }
}

function isFormatActiveAtCaret(cmd) {
  const input = document.getElementById("chatRichInput");
  if (!input) return false;

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!input.contains(range.commonAncestorContainer) && input !== range.commonAncestorContainer) {
    return false;
  }

  if (cmd === "code") {
    return Boolean(getClosestAncestorTag(sel.anchorNode, "code", input));
  }

  try {
    return Boolean(document.queryCommandState(cmd));
  } catch {
    return false;
  }
}

function updateFormatToolbarActiveStates() {
  const input = document.getElementById("chatRichInput");
  if (!input) return;

  const btnBold = document.getElementById("formatBtnBold");
  const btnItalic = document.getElementById("formatBtnItalic");
  const btnUnderline = document.getElementById("formatBtnUnderline");
  const btnStrike = document.getElementById("formatBtnStrike");
  const btnCode = document.getElementById("formatBtnCode");

  const boldActive = isFormatActiveAtCaret("bold");
  const italicActive = isFormatActiveAtCaret("italic");
  const underlineActive = isFormatActiveAtCaret("underline");
  const strikeActive = isFormatActiveAtCaret("strikeThrough");
  const codeActive = isFormatActiveAtCaret("code");

  if (btnBold) {
    btnBold.classList.toggle("active", boldActive);
    btnBold.setAttribute("aria-pressed", boldActive ? "true" : "false");
  }
  if (btnItalic) {
    btnItalic.classList.toggle("active", italicActive);
    btnItalic.setAttribute("aria-pressed", italicActive ? "true" : "false");
  }
  if (btnUnderline) {
    btnUnderline.classList.toggle("active", underlineActive);
    btnUnderline.setAttribute("aria-pressed", underlineActive ? "true" : "false");
  }
  if (btnStrike) {
    btnStrike.classList.toggle("active", strikeActive);
    btnStrike.setAttribute("aria-pressed", strikeActive ? "true" : "false");
  }
  if (btnCode) {
    btnCode.classList.toggle("active", codeActive);
    btnCode.setAttribute("aria-pressed", codeActive ? "true" : "false");
  }
}

function toggleCodeFormat(input, sel, range, isCollapsed) {
  const existingCode = getClosestAncestorTag(sel.anchorNode, "code", input);
  if (!isCollapsed) {
    // Text IS selected: toggle code tag
    if (existingCode) {
      const parent = existingCode.parentNode;
      while (existingCode.firstChild) {
        parent.insertBefore(existingCode.firstChild, existingCode);
      }
      parent.removeChild(existingCode);
    } else {
      const selectedText = range.toString();
      if (selectedText) {
        const fragment = range.extractContents();
        const codeEl = document.createElement("code");
        codeEl.appendChild(fragment);
        range.insertNode(codeEl);
        range.selectNodeContents(codeEl);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  } else {
    // NO text selected (caret collapsed)
    if (existingCode) {
      // Exit code mode
      if (existingCode.textContent.replace(/\u200B/g, "") === "") {
        const parent = existingCode.parentNode;
        const zwsp = document.createTextNode("\u200B");
        parent.replaceChild(zwsp, existingCode);
        range.setStart(zwsp, 1);
        range.collapse(true);
      } else {
        const zwsp = document.createTextNode("\u200B");
        if (existingCode.nextSibling) {
          existingCode.parentNode.insertBefore(zwsp, existingCode.nextSibling);
        } else {
          existingCode.parentNode.appendChild(zwsp);
        }
        range.setStart(zwsp, 1);
        range.collapse(true);
      }
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      // Enter code mode: insert <code>\u200B</code> and put caret inside
      const codeEl = document.createElement("code");
      const zwsp = document.createTextNode("\u200B");
      codeEl.appendChild(zwsp);
      range.insertNode(codeEl);
      range.setStart(zwsp, 1);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }
}

function toggleChatFormat(cmd) {
  const input = document.getElementById("chatRichInput");
  if (!input) return;

  if (document.activeElement !== input) {
    restoreChatInputSelection();
  }

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) {
    input.focus();
    return;
  }

  const range = sel.getRangeAt(0);
  const isCollapsed = range.isCollapsed;

  if (cmd === "code") {
    toggleCodeFormat(input, sel, range, isCollapsed);
  } else {
    const currentlyActive = isFormatActiveAtCaret(cmd);

    // Apply native execCommand formatting
    document.execCommand(cmd, false, null);

    // If caret was collapsed and we just deactivated an active format,
    // and caret is at the end of that tag, ensure caret is physically positioned
    // outside the tag so mobile keyboards (e.g. Gboard) cannot append into the styled text node.
    if (isCollapsed && currentlyActive) {
      const tagMap = { bold: "b", italic: "i", underline: "u", strikeThrough: "s" };
      const tagName = tagMap[cmd];
      if (tagName) {
        const tagEl = getClosestAncestorTag(sel.anchorNode, tagName, input);
        if (tagEl && isCaretAtEndOfElement(sel, tagEl)) {
          const zwsp = document.createTextNode("\u200B");
          if (tagEl.nextSibling) {
            tagEl.parentNode.insertBefore(zwsp, tagEl.nextSibling);
          } else {
            tagEl.parentNode.appendChild(zwsp);
          }
          const newRange = document.createRange();
          newRange.setStart(zwsp, 1);
          newRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(newRange);
        }
      }
    }
  }

  saveChatInputSelection();
  updateFormatToolbarActiveStates();
  input.focus();
}

function formatSelection(cmd) {
  toggleChatFormat(cmd);
}

function handleFormatPointerDown(e, cmd) {
  if (e) {
    e.preventDefault();
  }
  if (Date.now() - lastFormatActionTimestamp < 200) {
    return;
  }
  lastFormatActionTimestamp = Date.now();
  toggleChatFormat(cmd);
}

function handleFormatButtonClick(e, cmd) {
  if (e) {
    e.preventDefault();
  }
  if (Date.now() - lastFormatActionTimestamp < 400) {
    return;
  }
  lastFormatActionTimestamp = Date.now();
  toggleChatFormat(cmd);
}

function handleChatKeydown(e) {
  // Enter sends message, Shift+Enter inserts newline
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendSpamChatMessage(e);
    return;
  }

  // Visual shortcuts: Ctrl+B / Cmd+B for bold, Ctrl+I for italic, Ctrl+U for underline, Ctrl+Shift+X for strike, Ctrl+K for code
  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === "b") {
      e.preventDefault();
      toggleChatFormat("bold");
    } else if (k === "i") {
      e.preventDefault();
      toggleChatFormat("italic");
    } else if (k === "u") {
      e.preventDefault();
      toggleChatFormat("underline");
    } else if (k === "x" && e.shiftKey) {
      e.preventDefault();
      toggleChatFormat("strikeThrough");
    } else if (k === "k" || (k === "e" && e.shiftKey)) {
      e.preventDefault();
      toggleChatFormat("code");
    }
  }
}

function handleChatKeyup(e) {
  saveChatInputSelection();
  updateFormatToolbarActiveStates();
}

function handleChatMouseup(e) {
  saveChatInputSelection();
  updateFormatToolbarActiveStates();
}

function handleChatFocus(e) {
  saveChatInputSelection();
  updateFormatToolbarActiveStates();
}

function handleChatInput(e) {
  saveChatInputSelection();
  updateFormatToolbarActiveStates();
}

function handleChatPaste(e) {
  // Prevent hostile or bloated styled markup from external apps (e.g. Word, Google Docs)
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData("text/plain");
  document.execCommand("insertText", false, text);
  saveChatInputSelection();
  updateFormatToolbarActiveStates();
}

// Global selectionchange listener to keep toolbar buttons in sync as caret moves
document.addEventListener("selectionchange", () => {
  const input = document.getElementById("chatRichInput");
  if (!input) return;
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const range = sel.getRangeAt(0);
    if (input.contains(range.commonAncestorContainer) || input === range.commonAncestorContainer) {
      savedChatSelectionRange = range.cloneRange();
      updateFormatToolbarActiveStates();
    }
  }
});

/* --------------------------------------------------------------------------
   Media Uploading & Attachments (Images, GIFs, Videos)
   -------------------------------------------------------------------------- */

async function handleChatMediaUpload(inputEl) {
  const file = inputEl.files?.[0];
  if (!file) return;

  if (!state.user) {
    showToast("Please sign in to upload media to Chat.", true);
    openAuthModal("login");
    inputEl.value = "";
    return;
  }

  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(file.name);
  const maxBytes = isVideo ? 25 * 1024 * 1024 : 10 * 1024 * 1024;
  const maxLabel = isVideo ? "25 MB" : "10 MB";

  if (file.size > maxBytes) {
    showToast(`File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the ${maxLabel} limit.`, true);
    inputEl.value = "";
    return;
  }

  const strip = document.getElementById("chatPendingMediaStrip");
  const previewContent = document.getElementById("chatMediaPreviewContent");
  if (strip && previewContent) {
    strip.classList.remove("hidden");
    previewContent.innerHTML = `<span style="opacity:0.85;">⏳ Uploading ${escapeHtml(file.name)} (${(file.size / (1024 * 1024)).toFixed(1)} MB)...</span>`;
  }

  try {
    const fd = new FormData();
    fd.append("file", file);
    const res = await apiFetch("/api/upload", { method: "POST", body: fd });

    const mediaType = res.media_type || (isVideo ? "video" : (file.type === "image/gif" || /\.gif$/i.test(file.name) ? "gif" : "image"));
    state.chatPendingMediaUrl = res.url;
    state.chatPendingMediaType = mediaType;
    state.chatPendingMediaName = file.name;
    state.chatPendingImageUrl = res.url; // legacy compatibility

    renderPendingMediaPreview(file, res.url, mediaType);
    showToast(`Media attached (${mediaType.toUpperCase()})`);
  } catch (err) {
    clearChatMediaAttachment();
    showToast(err.message || "Failed to upload file.", true);
  } finally {
    inputEl.value = "";
  }
}

function renderPendingMediaPreview(file, url, mediaType) {
  const strip = document.getElementById("chatPendingMediaStrip");
  const previewContent = document.getElementById("chatMediaPreviewContent");
  if (!strip || !previewContent) return;

  strip.classList.remove("hidden");
  const fileName = file ? file.name : "Attachment";
  const fileSizeMb = file ? (file.size / (1024 * 1024)).toFixed(1) + " MB" : "";

  if (mediaType === "video") {
    previewContent.innerHTML = `
      <span style="font-size:22px; line-height:1;">🎬</span>
      <div style="overflow:hidden;">
        <div style="font-weight:700; color:var(--text-white); max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
          ${escapeHtml(fileName)}
        </div>
        <div style="font-size:11px; color:var(--neon-blue-bright);">Video &bull; ${fileSizeMb || "Ready to send"}</div>
      </div>
    `;
  } else {
    previewContent.innerHTML = `
      <img src="${escapeHtml(url)}" class="chat-media-preview-thumb" alt="Preview" />
      <div style="overflow:hidden;">
        <div style="font-weight:700; color:var(--text-white); max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
          ${escapeHtml(fileName)}
        </div>
        <div style="font-size:11px; color:var(--neon-blue-bright);">${mediaType === "gif" ? "Animated GIF" : "Image"} &bull; ${fileSizeMb || "Ready to send"}</div>
      </div>
    `;
  }
}

function clearChatMediaAttachment() {
  state.chatPendingMediaUrl = "";
  state.chatPendingMediaType = "";
  state.chatPendingMediaName = "";
  state.chatPendingImageUrl = "";
  const strip = document.getElementById("chatPendingMediaStrip");
  if (strip) strip.classList.add("hidden");
}

/* --------------------------------------------------------------------------
   Chat Message Stream & WebSocket (Telegram-Style Read Cursor & Scroll)
   -------------------------------------------------------------------------- */

const GUEST_CHAT_READ_STORAGE_KEY = "aua_hub_guest_chat_last_read";

function getGuestChatLastReadId() {
  try {
    return Math.max(0, Number(localStorage.getItem(GUEST_CHAT_READ_STORAGE_KEY) || 0));
  } catch {
    return 0;
  }
}

function saveGuestChatLastReadId(msgId) {
  const idNum = Number(msgId) || 0;
  if (idNum <= 0) return;
  try {
    const prev = Number(localStorage.getItem(GUEST_CHAT_READ_STORAGE_KEY) || 0);
    if (idNum > prev) {
      localStorage.setItem(GUEST_CHAT_READ_STORAGE_KEY, String(idNum));
    }
  } catch { }
}

function buildUnreadDividerHtml(unreadCount) {
  const n = Math.max(0, Number(unreadCount) || 0);
  const label =
    n === 1 ? "1 Unread Message" : n > 1 ? `${n} Unread Messages` : "Unread Messages";
  return `
      <div id="chatUnreadDivider" class="chat-unread-divider" role="status" aria-live="polite">
        <div class="chat-unread-divider-line"></div>
        <div class="chat-unread-divider-pill">
          <span class="chat-unread-dot" aria-hidden="true"></span>
          <span class="chat-unread-text">${escapeHtml(label)}</span>
        </div>
        <div class="chat-unread-divider-line"></div>
      </div>
    `;
}

function flushChatReadOnLeave() {
  if (state.chatInitialAnchorTimer) {
    clearTimeout(state.chatInitialAnchorTimer);
    state.chatInitialAnchorTimer = null;
  }
  state.chatAutoAnchorActive = false;
  state.chatUnreadDividerMsgId = null;
  if (state.chatReadSyncTimer) {
    clearTimeout(state.chatReadSyncTimer);
    state.chatReadSyncTimer = null;
    syncChatReadUpTo(state.chatLastReadId, true);
  }
}

async function loadSpamChatMessages() {
  const stream = document.getElementById("spamMessagesStream");
  if (!stream) return;

  try {
    const data = await apiFetch("/api/spam-chat/messages");
    const msgs = data.messages || [];

    let lastReadId = 0;
    let dividerMsgId = null;
    let unreadCount = 0;

    if (state.user) {
      lastReadId = Number(data.last_read_message_id || 0);
      unreadCount = Number(data.unread_count || 0);
      if (unreadCount > 0 && data.first_unread_message_id) {
        dividerMsgId = Number(data.first_unread_message_id);
      } else if (unreadCount > 0 && msgs.length > 0) {
        const fallbackUnread = msgs.find(
          (m) => Number(m.id) > lastReadId && Number(m.web_user_id) !== Number(state.user.id)
        );
        if (fallbackUnread) dividerMsgId = Number(fallbackUnread.id);
      }
    } else {
      const guestLastRead = getGuestChatLastReadId();
      lastReadId = guestLastRead;
      if (guestLastRead > 0 && msgs.length > 0) {
        const unreadMsgs = msgs.filter((m) => Number(m.id) > guestLastRead);
        if (unreadMsgs.length > 0) {
          dividerMsgId = Number(unreadMsgs[0].id);
          unreadCount = unreadMsgs.length;
        }
      } else if (msgs.length > 0) {
        // First-time guest opens straight at latest messages
        const latestGuestId = Number(msgs[msgs.length - 1].id || 0);
        lastReadId = latestGuestId;
        saveGuestChatLastReadId(latestGuestId);
      }
    }

    state.chatLastReadId = lastReadId;
    state.chatLastSyncedReadId = lastReadId;
    state.chatUnreadDividerMsgId = dividerMsgId;
    state.chatUnreadDividerCount = unreadCount;

    renderSpamChatStream(msgs, {
      dividerMsgId,
      unreadCount,
      lastReadId,
    });

    if (!state.user) {
      updateUnreadBadge(0);
    } else {
      updateUnreadBadge(unreadCount);
    }
  } catch (err) {
    showToast(err.message, true);
  }
}

function applyChatInitialScrollPosition(stream) {
  if (!stream || !state.chatAutoAnchorActive || state.chatUserScrolledManually) return;
  if (state.activeView !== "spam-chat") return;

  const maxScrollTop = Math.max(0, stream.scrollHeight - stream.clientHeight);
  const dividerEl = document.getElementById("chatUnreadDivider");

  if (dividerEl) {
    // Frame the last read message just above the 'Unread messages' divider, with unread ones below
    const streamRect = stream.getBoundingClientRect();
    const dividerRect = dividerEl.getBoundingClientRect();
    const dividerTopInStream = dividerRect.top - streamRect.top + stream.scrollTop;
    const contextBuffer = Math.min(130, Math.round((stream.clientHeight || 480) * 0.24));
    const targetTop = Math.max(0, Math.min(maxScrollTop, dividerTopInStream - contextBuffer));
    stream.scrollTop = targetTop;
  } else {
    stream.scrollTop = maxScrollTop;
  }
}

function positionChatOnOpen(stream) {
  if (!stream) return;
  if (state.chatInitialAnchorTimer) {
    clearTimeout(state.chatInitialAnchorTimer);
    state.chatInitialAnchorTimer = null;
  }

  state.chatUserScrolledManually = false;
  state.chatAutoAnchorActive = true;

  if (!stream._manualScrollBound) {
    stream._manualScrollBound = true;
    const markManual = () => {
      state.chatUserScrolledManually = true;
      state.chatAutoAnchorActive = false;
    };
    stream.addEventListener("wheel", markManual, { passive: true });
    stream.addEventListener("touchmove", markManual, { passive: true });
    stream.addEventListener("pointerdown", markManual, { passive: true });
  }

  const stabilize = () => {
    applyChatInitialScrollPosition(stream);
    updateChatScrollReadState();
  };

  requestAnimationFrame(() => {
    requestAnimationFrame(stabilize);
  });

  stream.querySelectorAll("img").forEach((img) => {
    if (!img.complete) {
      img.addEventListener("load", stabilize, { once: true });
      img.addEventListener("error", stabilize, { once: true });
    }
  });

  // Release automatic re-anchor guard once initial layout settles
  state.chatInitialAnchorTimer = setTimeout(() => {
    stabilize();
    state.chatAutoAnchorActive = false;
    state.chatInitialAnchorTimer = null;
  }, 1200);
}

function renderSpamChatStream(messages, opts = {}) {
  const stream = document.getElementById("spamMessagesStream");
  if (!stream) return;

  const dividerMsgId = opts.dividerMsgId ? Number(opts.dividerMsgId) : null;
  const unreadCount = Number(opts.unreadCount || 0);

  state.chatMessagesMap = new Map();
  if (messages.length === 0) {
    stream.innerHTML = `
      <div style="text-align:center; padding:60px 20px; color:var(--text-secondary);">
        <div style="font-size:38px; margin-bottom:8px;">💬</div>
        <h3 style="color:var(--text-white); font-size:18px; font-weight:800;">Welcome to Campus Chat!</h3>
        <p style="font-size:14px; margin-top:6px; max-width:440px; margin-left:auto; margin-right:auto;">
          Post announcements, lost &amp; found items, advertisements, events, or chat with campus peers.
        </p>
      </div>
    `;
    return;
  }

  const htmlParts = [];
  let dividerInserted = false;
  for (const m of messages) {
    const mId = Number(m.id);
    const isUnreadTarget = Boolean(dividerMsgId && mId === dividerMsgId && !dividerInserted);
    if (isUnreadTarget) {
      htmlParts.push(buildUnreadDividerHtml(unreadCount));
      dividerInserted = true;
    }
    const highlightUnread = Boolean(dividerMsgId && mId >= dividerMsgId);
    htmlParts.push(buildSpamMessageHtml(m, { isUnread: highlightUnread }));
  }

  stream.innerHTML = htmlParts.join("");
  stream.querySelectorAll(".chat-bubble-row").forEach((row) => {
    const msgId = Number(row.dataset.msgId);
    if (msgId) {
      initChatTouchGestures(row, msgId);
      initDesktopHoverPicker(row);
    }
  });

  positionChatOnOpen(stream);
}

const CHAT_BLUE_PALETTE = [
  {
    name: "sky",
    primary: "#38BDF8", // Bright Sky Blue
    subtle: "rgba(56, 189, 248, 0.15)",
    border: "rgba(56, 189, 248, 0.45)",
    glow: "rgba(56, 189, 248, 0.22)",
  },
  {
    name: "cyan",
    primary: "#22D3EE", // Electric Cyan
    subtle: "rgba(34, 211, 238, 0.15)",
    border: "rgba(34, 211, 238, 0.45)",
    glow: "rgba(34, 211, 238, 0.22)",
  },
  {
    name: "ice",
    primary: "#7DD3FC", // Ice Frost Blue
    subtle: "rgba(125, 211, 252, 0.15)",
    border: "rgba(125, 211, 252, 0.45)",
    glow: "rgba(125, 211, 252, 0.20)",
  },
  {
    name: "cobalt",
    primary: "#60A5FA", // Vibrant Cobalt
    subtle: "rgba(96, 165, 250, 0.15)",
    border: "rgba(96, 165, 250, 0.45)",
    glow: "rgba(96, 165, 250, 0.22)",
  },
  {
    name: "indigo",
    primary: "#818CF8", // Indigo Periwinkle
    subtle: "rgba(129, 140, 248, 0.15)",
    border: "rgba(129, 140, 248, 0.45)",
    glow: "rgba(129, 140, 248, 0.22)",
  },
  {
    name: "aqua",
    primary: "#2DD4BF", // Aqua Teal
    subtle: "rgba(45, 212, 191, 0.15)",
    border: "rgba(45, 212, 191, 0.45)",
    glow: "rgba(45, 212, 191, 0.22)",
  },
  {
    name: "sapphire",
    primary: "#3B82F6", // Sapphire Electric
    subtle: "rgba(59, 130, 246, 0.15)",
    border: "rgba(59, 130, 246, 0.48)",
    glow: "rgba(59, 130, 246, 0.24)",
  },
  {
    name: "azure",
    primary: "#93C5FD", // Bright Azure
    subtle: "rgba(147, 197, 253, 0.15)",
    border: "rgba(147, 197, 253, 0.45)",
    glow: "rgba(147, 197, 253, 0.20)",
  },
  {
    name: "ocean",
    primary: "#0EA5E9", // Deep Ocean Sky
    subtle: "rgba(14, 165, 233, 0.15)",
    border: "rgba(14, 165, 233, 0.48)",
    glow: "rgba(14, 165, 233, 0.24)",
  },
  {
    name: "steel",
    primary: "#A5B4FC", // Steel Periwinkle
    subtle: "rgba(165, 180, 252, 0.15)",
    border: "rgba(165, 180, 252, 0.45)",
    glow: "rgba(165, 180, 252, 0.20)",
  },
  {
    name: "crystal",
    primary: "#67E8F9", // Crystal Cyan
    subtle: "rgba(103, 232, 249, 0.15)",
    border: "rgba(103, 232, 249, 0.45)",
    glow: "rgba(103, 232, 249, 0.22)",
  },
  {
    name: "electric",
    primary: "#6366F1", // Electric Indigo
    subtle: "rgba(99, 102, 241, 0.15)",
    border: "rgba(99, 102, 241, 0.48)",
    glow: "rgba(99, 102, 241, 0.24)",
  },
];

function getChatUserColor(userId, userName = "") {
  let seed = 0;
  if (userId) {
    const idNum = Number(userId) || 0;
    seed = (idNum * 2654435761) >>> 0;
  } else if (userName) {
    for (let i = 0; i < userName.length; i++) {
      seed = (seed << 5) - seed + userName.charCodeAt(i);
      seed |= 0;
    }
    seed = (seed * 2654435761) >>> 0;
  }
  const idx = Math.abs(seed) % CHAT_BLUE_PALETTE.length;
  return CHAT_BLUE_PALETTE[idx];
}

const TELEGRAM_REACTIONS = [
  "👍", "👎", "❤️", "🔥", "🥰", "👏", "😁", "🤔", "🤯", "😱", "🤬", "😢",
  "🎉", "🤩", "🤮", "💩", "🙏", "👌", "🕊", "🤡", "🥱", "🥴", "😍", "🐳",
  "🌚", "🌭", "💯", "🤣", "⚡", "🍌", "🏆", "💔", "🤨", "😐", "🍓", "🍾",
  "💋", "🖕", "😈", "😴", "😭", "🤓", "👻", "💻", "👀", "🎃", "🙈", "😇",
  "😨", "🤝", "✍️", "🤗", "🫡", "🎅", "🎄", "☃️", "💅", "🤪", "🗿", "🆒",
  "💘", "🙉", "🦄", "😘", "💊", "🙊", "😎", "👾", "🤷", "🤦", "🙋", "😡"
];

const TELEGRAM_QUICK_REACTIONS = ["👍", "👎", "❤️", "🔥", "🥰", "👏", "😁"];

const EMOJI_KEYWORDS = {
  "👍": "thumbs up like good ok yes",
  "👎": "thumbs down dislike bad no",
  "❤": "heart love red like",
  "❤️": "heart love red like",
  "🔥": "fire flame lit hot",
  "🥰": "smile love hearts adore",
  "👏": "clap applause bravo",
  "😁": "grin smile happy laugh",
  "🤔": "think hmm wonder ponder",
  "🤯": "mind blown explode shock",
  "😱": "scream gasp scared fear",
  "🤬": "curse swear angry mad",
  "😢": "cry tear sad",
  "🎉": "party celebration celebrate tada",
  "🤩": "star eyes excited wow",
  "🤮": "vomit puke sick gross",
  "💩": "poop poo shit crap",
  "🙏": "pray please thanks pray",
  "👌": "ok okay perfect nice",
  "🕊": "dove peace bird",
  "🤡": "clown fool joke",
  "🥱": "yawn tired sleepy",
  "🥴": "woozy drunk dizzy",
  "😍": "heart eyes love in love",
  "🐳": "whale ocean blue",
  "🌚": "moon face dark creepy",
  "🌭": "hotdog food sausage",
  "💯": "hundred 100 percent perfect real",
  "🤣": "rofl laugh rolling funny",
  "⚡": "lightning bolt electric zap flash",
  "🍌": "banana fruit yellow",
  "🏆": "trophy winner award cup",
  "💔": "broken heart heartbreak sad",
  "🤨": "raised eyebrow skeptical doubt",
  "😐": "neutral face meh straight",
  "🍓": "strawberry fruit red berry",
  "🍾": "champagne bottle drink celebrate party",
  "💋": "kiss lips romantic red",
  "🖕": "middle finger rude",
  "😈": "devil imp evil naughty smile",
  "😴": "sleep sleeping zzz tired",
  "😭": "sob crying loudly tears sad",
  "🤓": "nerd geek glasses smart",
  "👻": "ghost spooky halloween boo",
  "💻": "laptop computer coder dev tech programmer",
  "👀": "eyes look watching peeking",
  "🎃": "pumpkin jackolantern halloween",
  "🙈": "see no evil monkey shy hide",
  "😇": "angel halo innocent saint",
  "😨": "fear scared worried anxious",
  "🤝": "handshake deal agreement shake",
  "✍": "write writing pen author notes",
  "✍️": "write writing pen author notes",
  "🤗": "hug hugging embrace warm",
  "🫡": "salute yes sir respect honor",
  "🎅": "santa claus christmas holiday",
  "🎄": "christmas tree holiday pine",
  "☃": "snowman winter snow cold",
  "☃️": "snowman winter snow cold",
  "💅": "nail polish slay sassy beauty",
  "🤪": "crazy zany goofy wild silly",
  "🗿": "moai easter island stone statue sigma",
  "🆒": "cool text badge blue",
  "💘": "cupid heart arrow love valentine",
  "🙉": "hear no evil monkey deaf ears",
  "🦄": "unicorn magic magical horse",
  "😘": "kiss blow kiss love flirt",
  "💊": "pill medicine capsule drug",
  "🙊": "speak no evil monkey quiet hush",
  "😎": "cool sunglasses shades chill",
  "👾": "alien monster retro space game 8bit",
  "🤷": "shrug person whatever idk who knows",
  "🤦": "facepalm duh sigh annoyed upset",
  "🙋": "raising hand pick me volunteer question here",
  "😡": "pout angry red mad rage"
};

function formatReactionTimestamp(dateInput) {
  if (!dateInput) return "Recently";
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return "Recently";
  const now = new Date();
  const timeStr = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return `Today at ${timeStr}`;
  }
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) {
    return `Yesterday at ${timeStr}`;
  }
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = monthNames[d.getMonth()];
  return `${m} ${d.getDate()} at ${timeStr}`;
}

function makeHorizontalScrollable(el) {
  if (!el || el.dataset.hScrollInit) return;
  el.dataset.hScrollInit = "1";
  el.addEventListener("wheel", (e) => {
    if (e.deltaY !== 0) {
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
  }, { passive: false });
}

function formatRelativeTime(dateInput) {
  if (!dateInput) return "";
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return "";
  const now = new Date();
  const diffSec = Math.floor((now - d) / 1000);
  if (diffSec < 45) return "just now";
  if (diffSec < 3600) {
    const mins = Math.max(1, Math.floor(diffSec / 60));
    return `${mins}m ago`;
  }
  if (diffSec < 86400) {
    const hours = Math.floor(diffSec / 3600);
    return `${hours}h ago`;
  }
  const days = Math.floor(diffSec / 86400);
  if (days === 1) {
    const timeStr = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `yesterday at ${timeStr}`;
  }
  if (days < 7) {
    return `${days}d ago`;
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function normalizeReactionUser(u) {
  if (!u) return { id: 0, name: "AUA Student", avatar: "", created_at: null };
  if (typeof u === "string") {
    return { id: 0, name: u, avatar: "", created_at: null };
  }
  return {
    id: Number(u.id) || 0,
    name: u.name || "AUA Student",
    avatar: u.avatar || u.avatar_url || "",
    created_at: u.created_at || null,
  };
}

function renderReactionsHtml(msgId, reactions) {
  if (!reactions || reactions.length === 0) return "";
  const currentUserId = Number(state.user?.id) || 0;
  return reactions
    .filter((r) => r.count > 0)
    .map((r) => {
      const isActive = Boolean(currentUserId && (r.user_ids || []).includes(currentUserId));
      const userObjects = (r.users || []).map(normalizeReactionUser);

      // Tooltip showing who reacted and when
      const tooltipItems = userObjects.map((u) => {
        const timeStr = u.created_at ? ` • ${formatRelativeTime(u.created_at)}` : "";
        return `${u.name}${timeStr}`;
      });
      const tooltip = tooltipItems.slice(0, 8).join(", ") + (tooltipItems.length > 8 ? "…" : "");

      // Compact micro avatars on right side of reaction chip (hidden when many reactions > 3)
      let avatarsHtml = "";
      if (r.count <= 3 && userObjects.length > 0) {
        avatarsHtml = `
          <div class="reaction-micro-avatar-stack">
            ${userObjects.slice(0, 3).map((u) => {
          const initial = getUserInitial(u.name);
          if (u.avatar) {
            return `<img src="${escapeHtml(u.avatar)}" class="reaction-micro-avatar" alt="${escapeHtml(u.name)}" title="${escapeHtml(u.name)} (${formatRelativeTime(u.created_at)})" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='inline-flex';" /><span class="reaction-micro-avatar fallback" style="display:none;" title="${escapeHtml(u.name)} (${formatRelativeTime(u.created_at)})">${escapeHtml(initial)}</span>`;
          }
          return `<span class="reaction-micro-avatar fallback" title="${escapeHtml(u.name)} (${formatRelativeTime(u.created_at)})">${escapeHtml(initial)}</span>`;
        }).join("")}
          </div>
        `;
      }

      return `
        <button
          type="button"
          class="chat-reaction-badge ${isActive ? "active" : ""}"
          onclick="toggleMessageReaction(${msgId}, '${escapeHtml(r.emoji)}')"
          title="${escapeHtml(tooltip || r.emoji)}"
        >
          <span class="chat-reaction-emoji">${r.emoji}</span>
          <span class="chat-reaction-count">${r.count}</span>
          ${avatarsHtml}
        </button>
      `;
    })
    .join("");
}

function updateMessageReactionsDOM(msgId, reactions) {
  const idNum = Number(msgId);
  const wrapper = document.getElementById(`chatReactions-${idNum}`);
  if (wrapper) {
    wrapper.innerHTML = renderReactionsHtml(idNum, reactions);
  }
  const cached = state.chatMessagesMap.get(idNum);
  if (cached) {
    cached.reactions = reactions;
  }
  if (state.activeMenuMsgId === idNum) {
    updateTelegramMenuReactionsRow(reactions);
  }
  if (state.viewingReactionsMsgId === idNum) {
    renderMessageReactionsModalContent(idNum, reactions, state.viewingReactionsFilterEmoji);
  }
}

async function toggleMessageReaction(msgId, emoji) {
  if (!state.user) {
    showToast("Please sign in to react to messages.", true);
    openAuthModal("login");
    return;
  }

  // Dismiss open pickers
  document.querySelectorAll(".chat-reaction-picker.visible, .chat-reaction-picker.desktop-active").forEach((el) => {
    el.classList.remove("visible");
    el.classList.remove("desktop-active");
    el.classList.remove("open-below");
  });
  document.querySelectorAll(".anon-comment-row.picker-open").forEach((r) => {
    r.classList.remove("picker-open");
  });

  try {
    const res = await apiFetch(`/api/spam-chat/messages/${msgId}/react`, {
      method: "POST",
      body: JSON.stringify({ emoji: emoji }),
    });
    if (res && res.reactions) {
      updateMessageReactionsDOM(msgId, res.reactions);
    }
  } catch (err) {
    showToast(err.message || "Failed to update reaction.", true);
  }
}

function spawnHeartParticle(x, y) {
  const heart = document.createElement("div");
  heart.className = "floating-heart-particle";
  heart.textContent = "❤️";
  heart.style.left = `${x}px`;
  heart.style.top = `${y}px`;
  document.body.appendChild(heart);
  setTimeout(() => {
    heart.remove();
  }, 850);
}

function setChatReply(msgId) {
  if (!state.user) {
    showToast("Please sign in to reply to messages.", true);
    openAuthModal("login");
    return;
  }
  const idNum = Number(msgId);
  const msg = state.chatMessagesMap.get(idNum);
  if (!msg) return;

  const isOwn = state.user && msg.web_user_id === state.user.id;
  const authorName = msg.author_name || (isOwn ? "You" : "AUA Student");
  let snippet = "";
  if (msg.content_html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = msg.content_html;
    snippet = tmp.textContent.trim().replace(/\s+/g, " ");
  }
  if (!snippet && msg.image_url) {
    snippet = (msg.media_type === "video") ? "📹 Video" : "📷 Photo";
  }
  if (!snippet) snippet = "Message";
  if (snippet.length > 65) snippet = snippet.slice(0, 65) + "…";

  state.chatReplyTo = {
    id: idNum,
    authorName: authorName,
    snippet: snippet,
  };

  const previewStrip = document.getElementById("chatReplyPreviewStrip");
  const authorEl = document.getElementById("chatReplyAuthor");
  const snippetEl = document.getElementById("chatReplySnippet");

  if (previewStrip && authorEl && snippetEl) {
    authorEl.textContent = authorName;
    snippetEl.textContent = snippet;
    previewStrip.classList.remove("hidden");
    previewStrip.style.removeProperty("display");
  }

  const input = document.getElementById("chatRichInput");
  if (input) {
    input.focus();
  }
}

function cancelChatReply(e) {
  if (e) {
    if (typeof e.preventDefault === "function") e.preventDefault();
    if (typeof e.stopPropagation === "function") e.stopPropagation();
  }
  state.chatReplyTo = null;
  const previewStrip = document.getElementById("chatReplyPreviewStrip");
  if (previewStrip) {
    previewStrip.classList.add("hidden");
    previewStrip.style.setProperty("display", "none", "important");
  }
}

function scrollToMessage(msgId) {
  const el = document.querySelector(`.chat-bubble-row[data-msg-id="${msgId}"]`);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("message-highlight-pulse");
    void el.offsetWidth;
    el.classList.add("message-highlight-pulse");
    setTimeout(() => {
      el.classList.remove("message-highlight-pulse");
    }, 1800);
  } else {
    showToast("Message is not in recent history.", false);
  }
}

function handleMessageDblClick(e, msgId) {
  if (e && e.target && e.target.closest("a, button, .chat-quote-block, .chat-reaction-btn, .chat-reaction-badge, input, textarea")) {
    return;
  }
  if (e && e.preventDefault) e.preventDefault();

  const rowEl = document.querySelector(`.chat-bubble-row[data-msg-id="${msgId}"]`);
  // If touch double-tap already handled this reaction within the last 600ms, ignore
  if (rowEl && rowEl._lastDoubleTapReaction && (Date.now() - rowEl._lastDoubleTapReaction < 600)) {
    return;
  }

  const rect = rowEl ? rowEl.getBoundingClientRect() : null;
  const clientX = (e && typeof e.clientX === "number" && e.clientX > 0)
    ? e.clientX
    : (rect ? rect.left + rect.width / 2 : window.innerWidth / 2);
  const clientY = (e && typeof e.clientY === "number" && e.clientY > 0)
    ? e.clientY
    : (rect ? rect.top + rect.height / 2 : window.innerHeight / 2);

  if (navigator.vibrate) navigator.vibrate([30, 20]);
  spawnHeartParticle(clientX, clientY);
  toggleMessageReaction(msgId, "❤️");
}

function handleMessageContextMenu(e, msgId) {
  if (e.target.closest("a, button, input, textarea")) return;
  e.preventDefault();
  openTelegramMessageMenu(msgId, e.clientX, e.clientY);
}

let flyoutCloseTimer = null;

function getMessageReactorsList(msgId) {
  const msg = state.chatMessagesMap.get(Number(msgId));
  if (!msg) return [];
  const reactions = msg.reactions || [];
  const allEntries = [];
  reactions.forEach((r) => {
    (r.users || []).forEach((u) => {
      const norm = normalizeReactionUser(u);
      allEntries.push({
        ...norm,
        emoji: r.emoji,
      });
    });
  });
  allEntries.sort((a, b) => {
    const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
    return tB - tA;
  });
  return allEntries;
}

function renderDesktopReactorsHtml(reactors) {
  if (!reactors || reactors.length === 0) {
    return `<div style="text-align: center; padding: 22px 10px; color: var(--text-secondary); font-size: 13px;">No reactions yet</div>`;
  }
  return reactors.map((u) => {
    const userObj = { id: u.id, name: u.name, avatar_url: u.avatar };
    const timeFormatted = formatReactionTimestamp(u.created_at);
    return `
      <div class="tg-flyout-reactor-row" onclick="closeTelegramMessageMenu(); openUserProfileModal(${u.id});">
        <div class="tg-flyout-avatar-wrap">
          ${renderAvatarCircleHtml(userObj, "user-avatar-sm", false)}
        </div>
        <div class="tg-flyout-user-info">
          <div class="tg-flyout-user-name">${escapeHtml(u.name)}</div>
          <div class="tg-flyout-user-time"><span class="tg-time-heart">♡</span> ${escapeHtml(timeFormatted)}</div>
        </div>
        <div class="tg-flyout-emoji" title="${escapeHtml(u.emoji)}">${u.emoji}</div>
      </div>
    `;
  }).join("");
}

function renderMobileReactorsHtml(reactors) {
  if (!reactors || reactors.length === 0) {
    return `<div style="text-align: center; padding: 26px 10px; color: var(--text-secondary); font-size: 13px;">No reactions yet</div>`;
  }
  return reactors.map((u) => {
    const userObj = { id: u.id, name: u.name, avatar_url: u.avatar };
    const timeFormatted = formatReactionTimestamp(u.created_at);
    return `
      <div class="tg-mobile-reactor-row" onclick="closeTelegramMessageMenu(); openUserProfileModal(${u.id});">
        <div class="tg-mobile-avatar-wrap">
          ${renderAvatarCircleHtml(userObj, "user-avatar-sm", false)}
        </div>
        <div class="tg-mobile-user-info">
          <div class="tg-mobile-user-name">${escapeHtml(u.name)}</div>
          <div class="tg-mobile-user-time"><span class="tg-time-heart">♡</span> ${escapeHtml(timeFormatted)}</div>
        </div>
        <div class="tg-mobile-emoji" title="${escapeHtml(u.emoji)}">${u.emoji}</div>
      </div>
    `;
  }).join("");
}

function updateTelegramMenuReactionsRow(reactions) {
  const reactionsItem = document.getElementById("tgMenuReactionsInfoItem");
  const reactionsDivider = document.getElementById("tgMenuDividerReactions");
  const reactionsCountTextEl = document.getElementById("tgMenuReactionsCountText");
  const miniAvatarsEl = document.getElementById("tgMenuMiniAvatars");

  let totalReactions = 0;
  const allReactingUsers = [];
  (reactions || []).forEach((r) => {
    totalReactions += (r.count || 0);
    (r.users || []).forEach((u) => {
      const norm = normalizeReactionUser(u);
      allReactingUsers.push({ ...norm, emoji: r.emoji });
    });
  });

  if (reactionsItem) {
    if (totalReactions > 0) {
      reactionsItem.classList.remove("hidden");
      reactionsItem.style.display = "flex";
      if (reactionsDivider) reactionsDivider.style.display = "block";
      if (reactionsCountTextEl) {
        reactionsCountTextEl.textContent = `${totalReactions} ${totalReactions === 1 ? "Reaction" : "Reactions"}`;
      }

      if (miniAvatarsEl) {
        miniAvatarsEl.innerHTML = allReactingUsers.slice(0, 3).map((u) => {
          const initial = getUserInitial(u.name);
          if (u.avatar) {
            return `<img src="${escapeHtml(u.avatar)}" class="tg-menu-mini-avatar" alt="${escapeHtml(u.name)}" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='inline-flex';" /><span class="tg-menu-mini-avatar fallback" style="display:none;">${escapeHtml(initial)}</span>`;
          }
          return `<span class="tg-menu-mini-avatar fallback">${escapeHtml(initial)}</span>`;
        }).join("");
      }
    } else {
      reactionsItem.classList.add("hidden");
      reactionsItem.style.display = "none";
      if (reactionsDivider) reactionsDivider.style.display = "none";
    }
  }

  // Live update mobile subview or desktop flyout if currently visible
  const subView = document.getElementById("tgMenuSubView");
  if (subView && subView.style.display !== "none") {
    const subList = document.getElementById("tgMenuMobileReactorsList");
    if (subList && state.activeMenuMsgId) {
      subList.innerHTML = renderMobileReactorsHtml(getMessageReactorsList(state.activeMenuMsgId));
    }
  }
  const flyout = document.getElementById("tgDesktopReactionsFlyout");
  if (flyout && flyout.style.display !== "none") {
    const flyList = document.getElementById("tgDesktopReactorsList");
    if (flyList && state.activeMenuMsgId) {
      flyList.innerHTML = renderDesktopReactorsHtml(getMessageReactorsList(state.activeMenuMsgId));
    }
  }
}

function handleReactionsRowMouseEnter(e) {
  if (window.innerWidth <= 768) return;
  clearTimeout(flyoutCloseTimer);
  flyoutCloseTimer = null;

  const msgId = state.activeMenuMsgId;
  if (!msgId) return;

  const reactors = getMessageReactorsList(msgId);
  if (reactors.length === 0) return;

  const flyout = document.getElementById("tgDesktopReactionsFlyout");
  const listEl = document.getElementById("tgDesktopReactorsList");
  const rowEl = document.getElementById("tgMenuReactionsInfoItem");
  const menuEl = document.getElementById("telegramMessageMenu");
  if (!flyout || !listEl || !rowEl || !menuEl) return;

  listEl.innerHTML = renderDesktopReactorsHtml(reactors);
  flyout.classList.remove("hidden");
  flyout.style.display = "flex";

  const menuRect = menuEl.getBoundingClientRect();
  const rowRect = rowEl.getBoundingClientRect();
  const flyoutWidth = flyout.offsetWidth || 250;
  const flyoutHeight = flyout.offsetHeight || 220;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  let left = menuRect.right + 6;
  if (left + flyoutWidth > viewportWidth - 10) {
    left = menuRect.left - flyoutWidth - 6;
    if (left < 10) left = 10;
  }

  let top = rowRect.top;
  if (top + flyoutHeight > viewportHeight - 10) {
    top = viewportHeight - flyoutHeight - 10;
  }
  if (top < 10) top = 10;

  flyout.style.left = `${Math.round(left)}px`;
  flyout.style.top = `${Math.round(top)}px`;
}

function handleReactionsRowMouseLeave(e) {
  if (window.innerWidth <= 768) return;
  flyoutCloseTimer = setTimeout(() => {
    closeReactionsFlyout();
  }, 220);
}

function handleFlyoutMouseEnter() {
  clearTimeout(flyoutCloseTimer);
  flyoutCloseTimer = null;
}

function handleFlyoutMouseLeave() {
  flyoutCloseTimer = setTimeout(() => {
    closeReactionsFlyout();
  }, 220);
}

function closeReactionsFlyout() {
  clearTimeout(flyoutCloseTimer);
  flyoutCloseTimer = null;
  const flyout = document.getElementById("tgDesktopReactionsFlyout");
  if (flyout) {
    flyout.classList.add("hidden");
    flyout.style.display = "none";
  }
}

function handleReactionsRowClick(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const msgId = state.activeMenuMsgId;
  if (!msgId) return;

  if (window.innerWidth <= 768) {
    const reactors = getMessageReactorsList(msgId);
    const subList = document.getElementById("tgMenuMobileReactorsList");
    const mainView = document.getElementById("tgMenuMainView");
    const subView = document.getElementById("tgMenuSubView");
    if (subList) {
      subList.innerHTML = renderMobileReactorsHtml(reactors);
    }
    if (mainView && subView) {
      mainView.classList.remove("active");
      mainView.style.display = "none";
      subView.classList.add("active");
      subView.style.display = "flex";
    }
  } else {
    handleReactionsRowMouseEnter(e);
  }
}

function showTgMenuMainView() {
  const mainView = document.getElementById("tgMenuMainView");
  const subView = document.getElementById("tgMenuSubView");
  if (mainView && subView) {
    subView.classList.remove("active");
    subView.style.display = "none";
    mainView.classList.add("active");
    mainView.style.display = "block";
  }
}

function renderFullReactionsGrid(filterText = "") {
  const gridEl = document.getElementById("tgFullReactionsGrid");
  if (!gridEl) return;
  const q = (filterText || "").trim().toLowerCase();

  const filtered = TELEGRAM_REACTIONS.filter((emoji) => {
    if (!q) return true;
    if (emoji.includes(q)) return true;
    const kw = EMOJI_KEYWORDS[emoji] || "";
    return kw.toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    gridEl.innerHTML = `<div class="tg-grid-empty">No reactions found</div>`;
    return;
  }

  gridEl.innerHTML = filtered.map((emoji) => `
    <button
      type="button"
      class="tg-grid-emoji-btn"
      onclick="handleGridReactionSelect('${escapeHtml(emoji)}')"
      title="${escapeHtml(emoji)}"
    >${emoji}</button>
  `).join("");
}

function filterReactionsGrid(query) {
  renderFullReactionsGrid(query);
}

function handleGridReactionSelect(emoji) {
  const anonTarget = state.gridAnonTarget;
  const msgId = state.gridTargetMsgId || state.activeMenuMsgId;
  closeFullReactionsGrid();
  closeTelegramMessageMenu();
  if (anonTarget) {
    if (anonTarget.type === "comment" && anonTarget.commentId) {
      toggleAnonCommentReaction(anonTarget.postId, anonTarget.commentId, emoji);
    } else if (anonTarget.type === "post" && anonTarget.postId) {
      toggleAnonPostReaction(anonTarget.postId, emoji);
    }
    return;
  }
  if (msgId) {
    toggleMessageReaction(msgId, emoji);
  }
}

function openFullReactionsGrid(anchorEl, msgId) {
  if (msgId) {
    state.gridTargetMsgId = Number(msgId);
    state.gridAnonTarget = null;
  } else if (!state.gridAnonTarget) {
    state.gridTargetMsgId = state.activeMenuMsgId;
  }

  const picker = document.getElementById("fullReactionsPickerPanel");
  const searchInput = document.getElementById("tgReactionSearchInput");
  if (!picker) return;

  if (searchInput) {
    searchInput.value = "";
  }
  renderFullReactionsGrid("");

  picker.classList.remove("hidden");
  picker.style.display = "block";

  const pWidth = picker.offsetWidth || 320;
  const pHeight = picker.offsetHeight || 330;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = (vw - pWidth) / 2;
  let top = (vh - pHeight) / 2;

  if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
    const aRect = anchorEl.getBoundingClientRect();
    if (aRect.bottom + pHeight + 10 <= vh) {
      top = aRect.bottom + 6;
    } else if (aRect.top - pHeight - 6 >= 10) {
      top = aRect.top - pHeight - 6;
    } else {
      top = Math.max(10, vh - pHeight - 10);
    }
    left = aRect.left + (aRect.width / 2) - (pWidth / 2);
  }

  if (left + pWidth > vw - 10) left = vw - pWidth - 10;
  if (left < 10) left = 10;
  if (top + pHeight > vh - 10) top = vh - pHeight - 10;
  if (top < 10) top = 10;

  picker.style.left = `${Math.round(left)}px`;
  picker.style.top = `${Math.round(top)}px`;
  picker.style.right = "auto";
  picker.style.bottom = "auto";

  if (searchInput && window.innerWidth > 768) {
    setTimeout(() => searchInput.focus(), 60);
  }
}

function toggleFullReactionsGrid(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const picker = document.getElementById("fullReactionsPickerPanel");
  if (picker && !picker.classList.contains("hidden") && picker.style.display !== "none") {
    closeFullReactionsGrid();
    return;
  }
  const btn = document.getElementById("tgReactionExpandBtn") || (e ? e.currentTarget : null);
  openFullReactionsGrid(btn, state.activeMenuMsgId);
}

function openFullReactionsGridForMsg(e, msgId) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const btn = e ? e.currentTarget : null;
  openFullReactionsGrid(btn, msgId);
}

function closeFullReactionsGrid() {
  state.gridTargetMsgId = null;
  state.gridAnonTarget = null;
  const picker = document.getElementById("fullReactionsPickerPanel");
  if (picker) {
    picker.classList.add("hidden");
    picker.style.display = "none";
  }
}

function openTelegramMessageMenu(msgId, clientX, clientY) {
  const idNum = Number(msgId);
  const msg = state.chatMessagesMap.get(idNum);
  if (!msg) return;

  state.activeMenuMsgId = idNum;

  const menu = document.getElementById("telegramMessageMenu");
  const backdrop = document.getElementById("telegramMenuBackdrop");
  const reactionsContainer = document.getElementById("tgMenuReactions");
  const highlightContainer = document.getElementById("tgHighlightedBubbleContainer");
  if (!menu || !backdrop || !reactionsContainer) return;

  // Render quick reaction emojis at top of context menu
  reactionsContainer.innerHTML = TELEGRAM_QUICK_REACTIONS.map((emoji) => `
    <button type="button" class="chat-reaction-btn" onclick="handleMenuReactionClick('${emoji}')" title="${emoji}">${emoji}</button>
  `).join("");
  makeHorizontalScrollable(reactionsContainer);

  // Reset views
  showTgMenuMainView();
  closeReactionsFlyout();
  closeFullReactionsGrid();

  // Check permissions: Edit & Delete only for owner (or admin for delete)
  const currentUserId = Number(state.user?.id) || 0;
  const msgUserId = Number(msg.web_user_id || msg.author_id) || 0;
  const isOwn = Boolean(currentUserId && msgUserId === currentUserId);
  const isAdmin = Boolean(state.user?.is_admin);

  const editBtn = document.getElementById("tgMenuEditBtn");
  const delBtn = document.getElementById("tgMenuDeleteBtn");
  if (editBtn) editBtn.style.display = isOwn ? "flex" : "none";
  if (delBtn) delBtn.style.display = (isOwn || isAdmin) ? "flex" : "none";

  // Populate Reactions row at bottom of menu
  updateTelegramMenuReactionsRow(msg.reactions || []);

  // Populate sent time row at bottom
  const timeDivider = document.getElementById("tgMenuDividerTime");
  const timeItem = document.getElementById("tgMenuTimeItem");
  const timeTextEl = document.getElementById("tgMenuMsgTimeText");
  if (timeItem && timeTextEl && msg.created_at) {
    timeTextEl.textContent = formatReactionTimestamp(msg.created_at);
    timeItem.style.display = "flex";
    if (timeDivider) timeDivider.style.display = "block";
  } else if (timeItem) {
    timeItem.style.display = "none";
    if (timeDivider) timeDivider.style.display = "none";
  }

  // Show backdrop and menu early so dimensions can be measured
  backdrop.classList.remove("hidden");
  backdrop.style.display = "block";
  menu.classList.remove("hidden");
  menu.style.display = "block";

  // Find targeted row & bubble
  const row = document.querySelector(`.chat-bubble-row[data-msg-id="${idNum}"]`);
  const bubble = row ? (row.querySelector(".chat-bubble") || row) : null;

  // Clone bubble into highlight container so it stays crisp & illuminated above dimmed backdrop
  if (highlightContainer && bubble) {
    const bRect = bubble.getBoundingClientRect();
    highlightContainer.style.left = `${bRect.left}px`;
    highlightContainer.style.top = `${bRect.top}px`;
    highlightContainer.style.width = `${bRect.width}px`;
    highlightContainer.style.height = `${bRect.height}px`;
    if (row && row.style.getPropertyValue("--user-chat-color")) {
      highlightContainer.style.setProperty("--user-chat-color", row.style.getPropertyValue("--user-chat-color"));
    }
    if (isOwn) {
      highlightContainer.classList.add("own-message");
    } else {
      highlightContainer.classList.remove("own-message");
    }
    highlightContainer.innerHTML = "";
    const clone = bubble.cloneNode(true);
    clone.removeAttribute("id");
    highlightContainer.appendChild(clone);
    highlightContainer.classList.remove("hidden");
    highlightContainer.style.display = "block";
  }

  // Measure menu dimensions
  const menuWidth = menu.offsetWidth || 270;
  const menuHeight = menu.offsetHeight || 240;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  if (bubble) {
    const rect = bubble.getBoundingClientRect();
    const spaceBelow = viewportHeight - rect.bottom;
    const spaceAbove = rect.top;

    // Prefer placing below if space allows; otherwise place above
    const placeBelow = spaceBelow >= (menuHeight + 14) || spaceBelow >= spaceAbove;

    let top = 0;
    if (placeBelow) {
      top = rect.bottom + 6;
      if (top + menuHeight > viewportHeight - 10) {
        top = viewportHeight - menuHeight - 10;
      }
      if (top < 10) top = 10;
    } else {
      top = rect.top - menuHeight - 6;
      if (top < 10) {
        top = 10;
      }
      if (top + menuHeight > viewportHeight - 10) {
        top = viewportHeight - menuHeight - 10;
      }
    }

    // Horizontal alignment:
    // Own message is aligned to the right side of the screen -> align menu with right edge of bubble
    // Other's message is aligned to the left side of the screen -> align menu with left edge of bubble
    let left = isOwn ? (rect.right - menuWidth) : rect.left;

    // Clamp horizontally to stay comfortably within screen bounds
    const minLeft = 10;
    const maxLeft = viewportWidth - menuWidth - 10;
    if (left > maxLeft) left = maxLeft;
    if (left < minLeft) left = minLeft;

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.right = "auto";
    menu.style.bottom = "auto";
    menu.style.transform = "none";
    menu.style.transformOrigin = `${placeBelow ? "top" : "bottom"} ${isOwn ? "right" : "left"}`;
  } else {
    // Fallback if bubble not found
    let x = clientX !== undefined ? clientX : viewportWidth / 2;
    let y = clientY !== undefined ? clientY : viewportHeight / 2;
    if (x + menuWidth > viewportWidth - 14) x = viewportWidth - menuWidth - 14;
    if (x < 14) x = 14;
    if (y + menuHeight > viewportHeight - 14) y = viewportHeight - menuHeight - 14;
    if (y < 14) y = 14;

    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;
    menu.style.right = "auto";
    menu.style.bottom = "auto";
    menu.style.transform = "none";
    menu.style.transformOrigin = "top center";
  }

  // Fetch freshest reaction data in background
  apiFetch(`/api/spam-chat/messages/${idNum}/reactions`)
    .then((res) => {
      if (res && res.ok && res.reactions) {
        if (msg) msg.reactions = res.reactions;
        if (state.activeMenuMsgId === idNum) {
          updateTelegramMenuReactionsRow(res.reactions);
        }
      }
    })
    .catch(() => { });
}

function closeTelegramMessageMenu() {
  state.activeMenuMsgId = null;
  closeReactionsFlyout();
  closeFullReactionsGrid();
  showTgMenuMainView();

  const menu = document.getElementById("telegramMessageMenu");
  const backdrop = document.getElementById("telegramMenuBackdrop");
  const highlightContainer = document.getElementById("tgHighlightedBubbleContainer");
  if (menu) {
    menu.classList.add("hidden");
    menu.style.display = "none";
  }
  if (backdrop) {
    backdrop.classList.add("hidden");
    backdrop.style.display = "none";
  }
  if (highlightContainer) {
    highlightContainer.classList.add("hidden");
    highlightContainer.style.display = "none";
    highlightContainer.innerHTML = "";
  }
}

function handleOpenMessageReactionsModal() {
  const msgId = state.activeMenuMsgId;
  closeTelegramMessageMenu();
  if (msgId) {
    openMessageReactionsModal(msgId);
  }
}

async function openMessageReactionsModal(msgId, filterEmoji = null) {
  const idNum = Number(msgId);
  state.viewingReactionsMsgId = idNum;

  const modal = document.getElementById("messageReactionsModal");
  if (!modal) return;

  const msg = state.chatMessagesMap.get(idNum);
  const reactions = msg?.reactions || [];

  modal.classList.remove("hidden");
  modal.style.display = "flex";

  renderMessageReactionsModalContent(idNum, reactions, filterEmoji);

  // Fetch freshest data from server
  try {
    const res = await apiFetch(`/api/spam-chat/messages/${idNum}/reactions`);
    if (res && res.ok && res.reactions) {
      if (msg) msg.reactions = res.reactions;
      if (state.viewingReactionsMsgId === idNum) {
        renderMessageReactionsModalContent(idNum, res.reactions, state.viewingReactionsFilterEmoji);
      }
    }
  } catch (err) {
    // Continue with cached reactions
  }
}

function renderMessageReactionsModalContent(msgId, reactions, filterEmoji = null) {
  state.viewingReactionsFilterEmoji = filterEmoji;
  const listContainer = document.getElementById("tgReactionsList");
  const tabsContainer = document.getElementById("tgReactionsTabs");
  const countTitle = document.getElementById("tgReactionsModalTotalCount");
  if (!listContainer) return;

  let allEntries = [];
  let totalCount = 0;
  (reactions || []).forEach((r) => {
    totalCount += (r.count || 0);
    (r.users || []).forEach((u) => {
      const norm = normalizeReactionUser(u);
      allEntries.push({
        ...norm,
        emoji: r.emoji,
      });
    });
  });

  // Sort newest reactions first
  allEntries.sort((a, b) => {
    const tA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tB = b.created_at ? new Date(b.created_at).getTime() : 0;
    return tB - tA;
  });

  if (countTitle) {
    countTitle.textContent = totalCount;
  }

  // Render filter tabs if multiple reaction emojis exist
  if (tabsContainer) {
    const activeReactions = (reactions || []).filter((r) => r.count > 0);
    if (activeReactions.length > 1) {
      tabsContainer.style.display = "flex";
      tabsContainer.innerHTML = `
        <button
          type="button"
          class="tg-reactions-tab ${filterEmoji === null ? "active" : ""}"
          onclick="filterMessageReactionsModal(null)"
        >
          All <span>${totalCount}</span>
        </button>
        ${activeReactions.map((r) => `
          <button
            type="button"
            class="tg-reactions-tab ${filterEmoji === r.emoji ? "active" : ""}"
            onclick="filterMessageReactionsModal('${escapeHtml(r.emoji)}')"
          >
            <span>${r.emoji}</span> <span>${r.count}</span>
          </button>
        `).join("")}
      `;
      makeHorizontalScrollable(tabsContainer);
    } else {
      tabsContainer.style.display = "none";
    }
  }

  const visibleEntries = filterEmoji
    ? allEntries.filter((e) => e.emoji === filterEmoji)
    : allEntries;

  if (visibleEntries.length === 0) {
    listContainer.innerHTML = `
      <div style="text-align: center; padding: 36px 16px; color: var(--text-secondary);">
        <div style="font-size: 28px; margin-bottom: 6px;">💬</div>
        <p style="font-size: 13.5px;">No reactions found.</p>
      </div>
    `;
    return;
  }

  listContainer.innerHTML = visibleEntries.map((e) => {
    const userObj = {
      id: e.id,
      name: e.name,
      avatar_url: e.avatar,
    };
    const timeFormatted = e.created_at ? formatRelativeTime(e.created_at) : "";
    return `
      <div class="tg-reaction-reactor-row" onclick="closeMessageReactionsModal(); openUserProfileModal(${e.id});">
        <div class="tg-reaction-reactor-avatar-wrap">
          ${renderAvatarCircleHtml(userObj, "user-avatar-md", false)}
        </div>
        <div class="tg-reaction-reactor-info">
          <div class="tg-reaction-reactor-name">${escapeHtml(e.name)}</div>
          <div class="tg-reaction-reactor-time">${timeFormatted ? escapeHtml(timeFormatted) : "Recently"}</div>
        </div>
        <div class="tg-reaction-reactor-emoji" title="${escapeHtml(e.emoji)}">
          ${e.emoji}
        </div>
      </div>
    `;
  }).join("");
}

function filterMessageReactionsModal(emoji) {
  const msgId = state.viewingReactionsMsgId;
  if (!msgId) return;
  const msg = state.chatMessagesMap.get(msgId);
  renderMessageReactionsModalContent(msgId, msg?.reactions || [], emoji);
}

function closeMessageReactionsModal() {
  state.viewingReactionsMsgId = null;
  state.viewingReactionsFilterEmoji = null;
  const modal = document.getElementById("messageReactionsModal");
  if (modal) {
    modal.classList.add("hidden");
    modal.style.display = "none";
  }
}

function handleMenuReactionClick(emoji) {
  const msgId = state.activeMenuMsgId;
  closeTelegramMessageMenu();
  if (msgId) {
    toggleMessageReaction(msgId, emoji);
  }
}

function handleMenuReply() {
  const msgId = state.activeMenuMsgId;
  closeTelegramMessageMenu();
  if (msgId) {
    setChatReply(msgId);
  }
}

function handleMenuCopy() {
  const msgId = state.activeMenuMsgId;
  closeTelegramMessageMenu();
  if (!msgId) return;

  const msg = state.chatMessagesMap.get(msgId);
  if (!msg) return;

  let text = "";
  if (msg.content_html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = msg.content_html;
    text = tmp.textContent.trim();
  }
  if (!text && msg.image_url) {
    text = msg.image_url;
  }
  if (text) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        showToast("Text copied to clipboard!");
      }).catch(() => {
        showToast("Failed to copy text.", true);
      });
    } else {
      showToast("Clipboard unavailable in browser.", true);
    }
  }
}

function handleMenuEdit() {
  const msgId = state.activeMenuMsgId;
  closeTelegramMessageMenu();
  if (msgId) {
    setChatEdit(msgId);
  }
}

function handleMenuDelete() {
  const msgId = state.activeMenuMsgId;
  closeTelegramMessageMenu();
  if (msgId) {
    openDeleteMessageModal(msgId);
  }
}

function setChatEdit(msgId) {
  if (!state.user) {
    showToast("Please sign in to edit messages.", true);
    openAuthModal("login");
    return;
  }
  const idNum = Number(msgId);
  const msg = state.chatMessagesMap.get(idNum);
  if (!msg) return;

  // Cancel reply mode if active
  cancelChatReply();

  state.chatEditingMsgId = idNum;

  const strip = document.getElementById("chatEditPreviewStrip");
  const snippetEl = document.getElementById("chatEditSnippet");
  const input = document.getElementById("chatRichInput");

  let snippet = "";
  if (msg.content_html) {
    const tmp = document.createElement("div");
    tmp.innerHTML = msg.content_html;
    snippet = tmp.textContent.trim().replace(/\s+/g, " ");
  }
  if (snippet.length > 65) snippet = snippet.slice(0, 65) + "…";

  if (strip && snippetEl) {
    snippetEl.textContent = snippet || "Message";
    strip.classList.remove("hidden");
    strip.style.removeProperty("display");
  }

  if (input) {
    input.innerHTML = msg.content_html;
    input.focus();
    try {
      const range = document.createRange();
      range.selectNodeContents(input);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      saveChatInputSelection();
      updateFormatToolbarActiveStates();
    } catch { }
  }
}

function cancelChatEdit(e) {
  if (e) {
    if (typeof e.preventDefault === "function") e.preventDefault();
    if (typeof e.stopPropagation === "function") e.stopPropagation();
  }
  state.chatEditingMsgId = null;
  const strip = document.getElementById("chatEditPreviewStrip");
  if (strip) {
    strip.classList.add("hidden");
    strip.style.setProperty("display", "none", "important");
  }
  const input = document.getElementById("chatRichInput");
  if (input) {
    input.innerHTML = "";
    savedChatSelectionRange = null;
    updateFormatToolbarActiveStates();
  }
}

function openDeleteMessageModal(msgId) {
  state.pendingDeleteMsgId = Number(msgId);
  const modal = document.getElementById("deleteMessageModal");
  if (modal) {
    modal.classList.remove("hidden");
    modal.style.display = "flex";
  }
}

function closeDeleteMessageModal() {
  state.pendingDeleteMsgId = null;
  const modal = document.getElementById("deleteMessageModal");
  if (modal) {
    modal.classList.add("hidden");
    modal.style.display = "none";
  }
}

async function confirmDeleteMessage() {
  const msgId = state.pendingDeleteMsgId;
  closeDeleteMessageModal();
  if (!msgId) return;

  try {
    const res = await apiFetch(`/api/spam-chat/messages/${msgId}`, {
      method: "DELETE",
    });
    if (res && res.ok) {
      showToast("Message deleted.");
      state.chatMessagesMap.delete(msgId);
      const row = document.querySelector(`.chat-bubble-row[data-msg-id="${msgId}"]`);
      if (row) {
        row.style.transition = "all 0.25s ease";
        row.style.opacity = "0";
        row.style.transform = "scale(0.85)";
        setTimeout(() => row.remove(), 250);
      }
    }
  } catch (err) {
    showToast(err.message || "Failed to delete message.", true);
  }
}

// Mobile touch gestures:
// 1. Swipe left -> Drag to reply mode
// 2. Double-tap -> Toggle Heart ❤️ reaction + fly particle
// 3. Single tap -> Open Telegram context menu (reactions & actions)
function initChatTouchGestures(rowEl, msgId) {
  if (!rowEl || rowEl.dataset.gesturesInit) return;
  rowEl.dataset.gesturesInit = "1";

  const contentEl = rowEl.querySelector(".chat-bubble-content") || rowEl;

  let touchStartX = 0;
  let touchStartY = 0;
  let touchMoveX = 0;
  let touchIsHorizontal = null;
  let touchStartTarget = null;

  rowEl.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
    touchMoveX = 0;
    touchIsHorizontal = null;
    touchStartTarget = e.target;
  }, { passive: true });

  rowEl.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - touchStartX;
    const dy = touch.clientY - touchStartY;

    if (touchIsHorizontal === null) {
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
        touchIsHorizontal = Math.abs(dx) > Math.abs(dy);
      }
    }

    if (touchIsHorizontal && dx < 0) {
      touchMoveX = dx;
      const pull = Math.max(-80, dx * 0.65);
      contentEl.style.transition = "none";
      contentEl.style.transform = `translateX(${pull}px)`;
      rowEl.classList.add("swiping");

      const indicator = rowEl.querySelector(".chat-swipe-indicator");
      if (indicator) {
        const progress = Math.min(1, Math.abs(dx) / 55);
        indicator.style.transform = `translateY(-50%) scale(${0.6 + progress * 0.5}) rotate(${progress * -45}deg)`;
        if (progress >= 1 && !indicator.dataset.vibrated) {
          indicator.dataset.vibrated = "1";
          if (navigator.vibrate) navigator.vibrate(15);
        }
      }
    }
  }, { passive: true });

  rowEl.addEventListener("touchend", (e) => {
    contentEl.style.transition = "transform 0.25s cubic-bezier(0.175, 0.885, 0.32, 1.275)";
    contentEl.style.transform = "translateX(0)";
    rowEl.classList.remove("swiping");
    const indicator = rowEl.querySelector(".chat-swipe-indicator");
    if (indicator) {
      delete indicator.dataset.vibrated;
      indicator.style.transform = "";
    }

    const touch = e.changedTouches[0];
    const dx = touch ? touch.clientX - touchStartX : 0;
    const dy = touch ? touch.clientY - touchStartY : 0;

    // Swipe left past threshold -> Reply mode
    if (touchIsHorizontal && touchMoveX < -50) {
      if (navigator.vibrate) navigator.vibrate(25);
      setChatReply(msgId);
      touchMoveX = 0;
      touchIsHorizontal = null;
      return;
    }

    touchMoveX = 0;
    touchIsHorizontal = null;

    // Tap detection on mobile
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      if (touchStartTarget && touchStartTarget.closest("a, button, .chat-quote-block, .chat-reaction-btn, .chat-reaction-badge, input, textarea")) {
        return;
      }
      const now = Date.now();
      const last = rowEl._lastTapTime || 0;

      if (now - last < 260) {
        // Double-tap on mobile -> Heart ❤️ reaction (no reply)
        rowEl._lastTapTime = 0;
        rowEl._lastDoubleTapReaction = now;
        clearTimeout(rowEl._singleTapTimer);
        rowEl._singleTapTimer = null;
        if (navigator.vibrate) navigator.vibrate([30, 20]);
        if (touch) {
          spawnHeartParticle(touch.clientX, touch.clientY);
        }
        toggleMessageReaction(msgId, "❤️");
      } else {
        // Single tap -> wait 220ms to check if double tap follows; if not, open Telegram menu docked to message!
        rowEl._lastTapTime = now;
        clearTimeout(rowEl._singleTapTimer);
        const tapX = touch ? touch.clientX : window.innerWidth / 2;
        const tapY = touch ? touch.clientY : window.innerHeight / 2;
        rowEl._singleTapTimer = setTimeout(() => {
          rowEl._singleTapTimer = null;
          if (navigator.vibrate) navigator.vibrate(20);
          openTelegramMessageMenu(msgId, tapX, tapY);
        }, 220);
      }
    }
  }, { passive: true });
}

// Desktop hover stability: keeps the Telegram reaction picker open with a grace
// delay so moving between message bubble and emoji picker feels smooth without abrupt closing.
function initDesktopHoverPicker(rowEl) {
  if (!rowEl || rowEl.dataset.hoverPickerInit) return;
  rowEl.dataset.hoverPickerInit = "1";

  const pickerEl = rowEl.querySelector(".chat-reaction-picker");
  if (!pickerEl) return;
  makeHorizontalScrollable(pickerEl);

  let closeTimer = null;

  const showPicker = () => {
    if (window.matchMedia("(pointer: coarse)").matches) return;
    clearTimeout(closeTimer);
    document.querySelectorAll(".chat-reaction-picker.desktop-active").forEach((p) => {
      if (p !== pickerEl) p.classList.remove("desktop-active");
    });
    pickerEl.classList.add("desktop-active");
  };

  const scheduleHide = () => {
    if (window.matchMedia("(pointer: coarse)").matches) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      pickerEl.classList.remove("desktop-active");
    }, 320);
  };

  rowEl.addEventListener("mouseenter", showPicker);
  rowEl.addEventListener("mouseleave", scheduleHide);
  pickerEl.addEventListener("mouseenter", showPicker);
  pickerEl.addEventListener("mouseleave", scheduleHide);
}

function buildSpamMessageHtml(m, opts = {}) {
  state.chatMessagesMap.set(Number(m.id), m);

  const msgUserId = Number(m.web_user_id || m.author_id) || 0;
  const currentUserId = Number(state.user?.id) || 0;
  const isOwn = Boolean(currentUserId && msgUserId === currentUserId);
  const isUnreadRow = Boolean(opts.isUnread && !isOwn);
  const authorId = Number(m.author_id || m.web_user_id) || 0;
  const authorName = m.author_name || (isOwn && state.user?.name ? state.user.name : "AUA Student");
  const authorObj = {
    id: authorId,
    name: authorName,
    avatar_url: m.author_avatar || "",
    bio: m.author_bio || "",
    inbox_link: m.author_inbox_link || "",
  };
  const avatarHtml = renderAvatarCircleHtml(authorObj, "user-avatar-sm", true);
  const color = getChatUserColor(authorId, authorName);

  // Telegram Quote Block
  let replyHtml = "";
  if (m.reply_to) {
    const parentAuthorId = Number(m.reply_to.author_id) || 0;
    const parentAuthorName = m.reply_to.author_name || "AUA Student";
    const parentColor = getChatUserColor(parentAuthorId, parentAuthorName).primary;
    replyHtml = `
      <div class="chat-quote-block" onclick="scrollToMessage(${Number(m.reply_to.id)})" style="--quote-bar-color: ${parentColor};">
        <div class="chat-quote-content">
          <span class="chat-quote-author" style="color: ${parentColor};">${escapeHtml(parentAuthorName)}</span>
          <span class="chat-quote-text">${escapeHtml(m.reply_to.snippet || "Message")}</span>
        </div>
      </div>
    `;
  }

  // Media
  let mediaHtml = "";
  if (m.image_url) {
    const isVid = m.media_type === "video" || /\.(mp4|webm|mov)$/i.test(m.image_url);
    if (isVid) {
      mediaHtml = `
        <div class="chat-media-player-wrapper">
          <video controls playsinline preload="metadata" class="chat-attached-video">
            <source src="${escapeHtml(m.image_url)}">
            Your browser does not support HTML5 video.
          </video>
        </div>
      `;
    } else {
      mediaHtml = `
        <div class="chat-media-player-wrapper">
          <a href="${escapeHtml(m.image_url)}" target="_blank" rel="noopener noreferrer">
            <img src="${escapeHtml(m.image_url)}" class="chat-attached-img" alt="Attachment" loading="lazy" />
          </a>
        </div>
      `;
    }
  }

  // Telegram Floating Quick Reaction Bar with Expand Button
  const pickerButtons = TELEGRAM_QUICK_REACTIONS.map((emoji) => `
    <button
      type="button"
      class="chat-reaction-btn"
      onclick="toggleMessageReaction(${m.id}, '${emoji}')"
      title="${emoji}"
    >${emoji}</button>
  `).join("");

  const expandBtnHtml = `
    <button
      type="button"
      class="tg-reaction-expand-btn"
      onclick="openFullReactionsGridForMsg(event, ${m.id})"
      title="All reactions"
      aria-label="View all reactions"
    >
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    </button>
  `;

  const youBadge = isOwn ? `<span class="chat-own-pill">You</span>` : "";

  return `
    <div
      class="chat-bubble-row ${isOwn ? "own-message" : ""}${isUnreadRow ? " chat-bubble-unread" : ""}"
      data-msg-id="${m.id}"
      style="--user-chat-color: ${color.primary};"
      ondblclick="handleMessageDblClick(event, ${m.id})"
      oncontextmenu="handleMessageContextMenu(event, ${m.id})"
    >
      <div class="chat-avatar-wrapper" style="--user-avatar-border: ${color.primary};">
        ${avatarHtml}
      </div>

      <div class="chat-bubble-content">
        <!-- Floating Telegram Reaction Picker -->
        <div class="chat-reaction-picker" id="reactionPicker-${m.id}">
          ${pickerButtons}
          ${expandBtnHtml}
        </div>

        <div
          class="chat-bubble"
          style="
            background: linear-gradient(135deg, ${color.subtle}, rgba(11, 18, 36, 0.94));
            border-color: ${color.border};
            box-shadow: 0 4px 18px rgba(0, 0, 0, 0.4), 0 0 16px ${color.glow};
          "
        >
          <div class="chat-bubble-header">
            <div class="chat-author-meta">
              <span class="chat-author-name-text" style="color:${color.primary};">
                ${renderClickableUserNameHtml(authorObj, "chat-author-name")}
              </span>
              ${youBadge}
            </div>
            <div style="display:inline-flex; align-items:center;">
              <span class="chat-timestamp">${formatDateTime(m.created_at)}</span>
              ${m.is_edited ? `<span class="chat-edited-tag">edited</span>` : ""}
            </div>
          </div>

          ${replyHtml}
          ${m.content_html ? `<div class="chat-bubble-text">${m.content_html}</div>` : ""}
          ${mediaHtml}
        </div>

        <!-- Telegram Reaction Chips -->
        <div class="chat-reactions-wrapper" id="chatReactions-${m.id}">
          ${renderReactionsHtml(m.id, m.reactions || [])}
        </div>
      </div>

      <!-- Mobile Swipe Reply Indicator -->
      <div class="chat-swipe-indicator">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="9 17 4 12 9 7"></polyline>
          <path d="M20 18v-2a4 4 0 0 0-4-4H4"></path>
        </svg>
      </div>
    </div>
  `;
}

let chatScrollRaf = null;

function syncChatReadUpTo(targetMsgId, immediate = false) {
  const cleanId = Number(targetMsgId) || 0;
  if (cleanId <= 0 || cleanId <= state.chatLastSyncedReadId) return;

  const executeSync = () => {
    state.chatReadSyncTimer = null;
    const sendId = Math.max(cleanId, Number(state.chatLastReadId || 0));
    if (sendId <= state.chatLastSyncedReadId) return;
    state.chatLastSyncedReadId = sendId;

    if (state.user) {
      apiFetch("/api/spam-chat/read", {
        method: "POST",
        body: JSON.stringify({ latest_message_id: sendId }),
      })
        .then((res) => {
          if (res && res.unread_count !== undefined) {
            updateUnreadBadge(res.unread_count);
          }
        })
        .catch(() => { });
    } else {
      saveGuestChatLastReadId(sendId);
    }
  };

  if (cleanId > state.chatLastReadId) {
    state.chatLastReadId = cleanId;
  }

  if (immediate) {
    if (state.chatReadSyncTimer) {
      clearTimeout(state.chatReadSyncTimer);
      state.chatReadSyncTimer = null;
    }
    executeSync();
    return;
  }

  if (state.chatReadSyncTimer) clearTimeout(state.chatReadSyncTimer);
  state.chatReadSyncTimer = setTimeout(executeSync, 320);
}

function updateChatScrollReadState() {
  const stream = document.getElementById("spamMessagesStream");
  if (!stream || state.activeView !== "spam-chat") return;
  if (stream.clientHeight <= 0) return;

  const streamRect = stream.getBoundingClientRect();
  const distanceFromBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight;
  state.chatIsScrolledUp = distanceFromBottom > 110;

  let highestVisibleId = Number(state.chatLastReadId || 0);
  let unreadBelowCount = 0;
  const currentUserId = Number(state.user?.id || 0);

  stream.querySelectorAll(".chat-bubble-row[data-msg-id]").forEach((row) => {
    const msgId = Number(row.dataset.msgId || 0);
    if (!msgId) return;
    const rect = row.getBoundingClientRect();
    if (rect.top <= streamRect.bottom - 20) {
      if (msgId > highestVisibleId) {
        highestVisibleId = msgId;
      }
    } else {
      const msgObj = state.chatMessagesMap.get(msgId);
      const msgAuthorId = Number(msgObj?.web_user_id || msgObj?.author_id || 0);
      const isOwn = Boolean(currentUserId && msgAuthorId === currentUserId);
      if (msgId > Math.max(highestVisibleId, state.chatLastReadId) && !isOwn) {
        unreadBelowCount++;
      }
    }
  });

  if (document.visibilityState === "visible" && highestVisibleId > state.chatLastReadId) {
    syncChatReadUpTo(highestVisibleId, !state.chatIsScrolledUp);
  }

  state.chatUnreadSinceScroll = unreadBelowCount;
  const scrollBtn = document.getElementById("chatScrollBottomBtn");
  const scrollLabel = document.getElementById("chatScrollBottomLabel");
  const unreadPill = document.getElementById("chatScrollUnreadCount");

  if (scrollBtn) {
    const shouldShow = state.chatIsScrolledUp || unreadBelowCount > 0;
    scrollBtn.classList.toggle("hidden", !shouldShow);
    if (scrollLabel) {
      scrollLabel.innerHTML = unreadBelowCount > 0 ? "&darr; New messages" : "&darr; Latest";
    }
    if (unreadPill) {
      if (unreadBelowCount > 0) {
        unreadPill.textContent = unreadBelowCount > 99 ? "99+" : String(unreadBelowCount);
        unreadPill.classList.remove("hidden");
      } else {
        unreadPill.classList.add("hidden");
      }
    }
  }
}

function handleChatScroll(stream) {
  if (!stream || chatScrollRaf) return;
  chatScrollRaf = requestAnimationFrame(() => {
    chatScrollRaf = null;
    if (state.activeMenuMsgId) {
      closeTelegramMessageMenu();
    }
    updateChatScrollReadState();
  });
}

function scrollChatToBottom(smooth = true) {
  const stream = document.getElementById("spamMessagesStream");
  if (!stream) return;
  state.chatAutoAnchorActive = false;
  stream.scrollTo({
    top: stream.scrollHeight,
    behavior: smooth ? "smooth" : "auto",
  });
  state.chatIsScrolledUp = false;
  state.chatUnreadSinceScroll = 0;

  let maxLoadedId = Number(state.chatLastReadId || 0);
  stream.querySelectorAll(".chat-bubble-row[data-msg-id]").forEach((row) => {
    const idNum = Number(row.dataset.msgId || 0);
    if (idNum > maxLoadedId) maxLoadedId = idNum;
  });
  if (document.visibilityState === "visible" && maxLoadedId > 0) {
    syncChatReadUpTo(maxLoadedId, true);
  }

  const scrollBtn = document.getElementById("chatScrollBottomBtn");
  if (scrollBtn) scrollBtn.classList.add("hidden");
  const unreadPill = document.getElementById("chatScrollUnreadCount");
  if (unreadPill) unreadPill.classList.add("hidden");
}

function getCleanRichChatContent(input) {
  if (!input) return "";
  let rawHtml = (input.innerHTML || "").replace(/\u200B/g, "");
  const tmp = document.createElement("div");
  tmp.innerHTML = rawHtml;

  // Prune empty formatting tags
  let cleaned = true;
  while (cleaned) {
    cleaned = false;
    tmp.querySelectorAll("b, strong, i, em, u, s, strike, del, code").forEach((el) => {
      if (!el.textContent.trim() && !el.querySelector("br, img")) {
        el.remove();
        cleaned = true;
      }
    });
  }

  const plainText = (tmp.textContent || "").trim();
  return plainText ? tmp.innerHTML.trim() : "";
}

async function sendSpamChatMessage(e) {
  if (e) e.preventDefault();
  if (!state.user) {
    showToast("Please sign in to post in Chat.", true);
    openAuthModal("login");
    return;
  }

  const input = document.getElementById("chatRichInput");
  const content = input ? getCleanRichChatContent(input) : "";

  const media_url = state.chatPendingMediaUrl || state.chatPendingImageUrl;
  const media_type = state.chatPendingMediaType;

  if (!content && !media_url) {
    showToast("Please enter a message or attach an image, GIF, or video.", true);
    return;
  }

  const sendBtn = document.getElementById("chatSendBtn");
  if (sendBtn) sendBtn.disabled = true;

  // Handle Edit mode
  if (state.chatEditingMsgId) {
    const editId = state.chatEditingMsgId;
    if (!content) {
      showToast("Message content cannot be empty.", true);
      if (sendBtn) sendBtn.disabled = false;
      return;
    }

    try {
      const res = await apiFetch(`/api/spam-chat/messages/${editId}`, {
        method: "PUT",
        body: JSON.stringify({ content: content }),
      });
      if (res && res.message) {
        cancelChatEdit();
        showToast("Message edited.");
      }
    } catch (err) {
      showToast(err.message || "Failed to edit message.", true);
    } finally {
      if (sendBtn) sendBtn.disabled = false;
      if (input && window.innerWidth > 768) input.focus();
    }
    return;
  }

  try {
    closeEmojiPicker();
    if (input) {
      input.innerHTML = "";
      savedChatSelectionRange = null;
      updateFormatToolbarActiveStates();
    }
    clearChatMediaAttachment();

    const payload = {
      content: content,
      image_url: media_url || null,
      media_type: media_type || null,
      reply_to_id: state.chatReplyTo ? state.chatReplyTo.id : null,
    };

    const res = await apiFetch("/api/spam-chat/messages", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (res && res.message) {
      cancelChatReply();
      syncChatReadUpTo(res.message.id, true);
      scrollChatToBottom(true);
    }
  } catch (err) {
    showToast(err.message || "Failed to send message.", true);
  } finally {
    if (sendBtn) sendBtn.disabled = false;
    if (input && window.innerWidth > 768) input.focus();
  }
}

function initSpamChatWebSocket() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${proto}//${window.location.host}/ws/spam-chat`;
  try {
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    ws.onopen = () => {
      try {
        if (state.token) {
          ws.send(JSON.stringify({ type: "auth", token: state.token }));
        }
      } catch { }
      if (state.user && state.notifBaselineLoaded) {
        loadNotifications();
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "new_message" && data.message) {
          const msg = data.message;
          const stream = document.getElementById("spamMessagesStream");
          if (stream && !stream.querySelector(`[data-msg-id="${msg.id}"]`)) {
            if (stream.querySelector("h3")) {
              stream.innerHTML = "";
            }
            stream.insertAdjacentHTML("beforeend", buildSpamMessageHtml(msg));
            const newRow = stream.querySelector(`[data-msg-id="${msg.id}"]`);
            if (newRow) {
              initChatTouchGestures(newRow, msg.id);
              initDesktopHoverPicker(newRow);
            }

            const isOwn = Boolean(state.user && Number(msg.web_user_id) === Number(state.user.id));
            const isVisibleChat =
              state.activeView === "spam-chat" && document.visibilityState === "visible";

            if (!isOwn && (!isVisibleChat || state.chatIsScrolledUp)) {
              if (newRow && !document.getElementById("chatUnreadDivider")) {
                newRow.insertAdjacentHTML("beforebegin", buildUnreadDividerHtml(1));
              }
              if (newRow) {
                newRow.classList.add("chat-bubble-unread");
              }
              const liveTextEl = document.querySelector("#chatUnreadDivider .chat-unread-text");
              if (liveTextEl) {
                const totalUnreadShown = stream.querySelectorAll(".chat-bubble-row.chat-bubble-unread").length;
                liveTextEl.textContent =
                  totalUnreadShown === 1
                    ? "1 Unread Message"
                    : `${totalUnreadShown} Unread Messages`;
              }
              updateChatScrollReadState();
            } else {
              scrollChatToBottom(true);
            }
          }

          const isOwnMsg = Boolean(state.user && Number(msg.web_user_id) === Number(state.user.id));
          if (state.activeView === "spam-chat") {
            if (
              state.user &&
              document.visibilityState === "visible" &&
              (isOwnMsg || !state.chatIsScrolledUp)
            ) {
              syncChatReadUpTo(msg.id, true);
            } else if (!isOwnMsg && document.visibilityState !== "visible") {
              updateUnreadBadge(state.unreadSpamCount + 1);
            }
          } else if (!isOwnMsg) {
            updateUnreadBadge(state.unreadSpamCount + 1);
          }
        } else if (data.type === "message_reaction" && data.message_id) {
          updateMessageReactionsDOM(data.message_id, data.reactions || []);
        } else if (data.type === "message_edit" && data.message) {
          const updated = data.message;
          state.chatMessagesMap.set(Number(updated.id), updated);
          const row = document.querySelector(`.chat-bubble-row[data-msg-id="${updated.id}"]`);
          if (row) {
            const textContainer = row.querySelector(".chat-bubble-text");
            if (textContainer) {
              textContainer.innerHTML = updated.content_html;
            }
            const header = row.querySelector(".chat-bubble-header");
            if (header && !header.querySelector(".chat-edited-tag")) {
              const timeEl = header.querySelector(".chat-timestamp");
              if (timeEl) {
                timeEl.insertAdjacentHTML("afterend", `<span class="chat-edited-tag">edited</span>`);
              }
            }
          }
        } else if (data.type === "message_delete" && data.message_id) {
          const delId = Number(data.message_id);
          state.chatMessagesMap.delete(delId);
          const row = document.querySelector(`.chat-bubble-row[data-msg-id="${delId}"]`);
          if (row) {
            row.style.transition = "all 0.25s ease";
            row.style.opacity = "0";
            row.style.transform = "scale(0.85)";
            setTimeout(() => row.remove(), 250);
          }
        } else if (data.type === "new_notification") {
          if (state.user && Number(data.recipient_id) === Number(state.user.id)) {
            const notif = data.notification;
            if (notif) {
              state.seenNotificationIds.add(Number(notif.id));
              state.notifications = [notif, ...state.notifications.filter((n) => Number(n.id) !== Number(notif.id))];
              state.unreadNotificationCount = (data.unread_count !== undefined) ? Number(data.unread_count) : (state.unreadNotificationCount + 1);
              updateNotificationBadge();
              const popover = document.getElementById("notificationsPopover");
              if (popover && !popover.classList.contains("hidden") && popover.style.display !== "none") {
                renderNotificationsList();
              }
              showToast(`🔔 ${notif.title}`);
              dispatchBrowserNotification(notif);
            }
          }
        } else if (data.type === "ai_session_updated") {
          if (state.user && Number(data.recipient_id) === Number(state.user.id)) {
            if (!state.aiIsGenerating) {
              applyServerAiSessionState(data);
            }
          }
        } else if (data.type === "user_invite_link_updated") {
          if (state.user && Number(data.recipient_id) === Number(state.user.id)) {
            applyLiveInviteLinkUpdate(data.invite_link || null, data.action || "created", true);
          }
        } else if (data.type === "anon_post_comment_new" && data.post_id && data.comment) {
          const pid = Number(data.post_id);
          updateAnonPostCommentCountBadge(pid, data.comment_count);
          if (state.openAnonCommentPostIds && state.openAnonCommentPostIds.has(pid)) {
            const list = state.anonCommentsByPost[pid] || [];
            if (!list.some((c) => Number(c.id) === Number(data.comment.id))) {
              list.push(data.comment);
              state.anonCommentsByPost[pid] = list;
              renderAnonPostCommentsStream(pid, true);
            }
          }
        } else if (data.type === "anon_post_comment_delete" && data.post_id && data.comment_id) {
          const pid = Number(data.post_id);
          const cid = Number(data.comment_id);
          updateAnonPostCommentCountBadge(pid, data.comment_count);
          if (state.anonCommentsByPost && state.anonCommentsByPost[pid]) {
            state.anonCommentsByPost[pid] = state.anonCommentsByPost[pid].filter(
              (c) => Number(c.id) !== cid
            );
            if (state.openAnonCommentPostIds && state.openAnonCommentPostIds.has(pid)) {
              renderAnonPostCommentsStream(pid, false);
            }
          }
        } else if (data.type === "anon_post_reaction" && data.post_id) {
          updateAnonPostReactionsDOM(data.post_id, data.reactions || []);
        } else if (data.type === "anon_comment_reaction" && data.post_id && data.comment_id) {
          updateAnonCommentReactionsDOM(data.post_id, data.comment_id, data.reactions || []);
        }
      } catch { }
    };

    ws.onclose = () => {
      setTimeout(initSpamChatWebSocket, 4000);
    };
  } catch { }
}

// Dismiss open Telegram reaction pickers, full grid, flyout, context menu, notifications popover, or profile menu when clicking outside
document.addEventListener("click", (e) => {
  if (!e.target.closest("#notificationsPopover") && !e.target.closest("#navbarNotifBtn")) {
    closeNotificationPopover();
  }
  if (!e.target.closest("#profileMenuPopover") && !e.target.closest("#navbarProfileBtn")) {
    closeProfileMenu();
  }
  if (
    !e.target.closest(".chat-reaction-picker") &&
    !e.target.closest(".tg-reaction-expand-btn") &&
    !e.target.closest("#fullReactionsPickerPanel") &&
    !e.target.closest(".anon-react-trigger-btn") &&
    !e.target.closest(".anon-comment-act-btn")
  ) {
    document.querySelectorAll(".chat-reaction-picker.visible, .chat-reaction-picker.desktop-active").forEach((p) => {
      p.classList.remove("visible");
      p.classList.remove("desktop-active");
      p.classList.remove("open-below");
    });
    document.querySelectorAll(".anon-comment-row.picker-open").forEach((r) => {
      r.classList.remove("picker-open");
    });
  }
  if (!e.target.closest("#telegramMessageMenu") && !e.target.closest(".chat-bubble-row") && !e.target.closest("#fullReactionsPickerPanel") && !e.target.closest("#tgDesktopReactionsFlyout")) {
    closeTelegramMessageMenu();
  }
  if (!e.target.closest("#fullReactionsPickerPanel") && !e.target.closest(".tg-reaction-expand-btn")) {
    closeFullReactionsGrid();
  }
});

// Cancel Telegram menu, full grid, reactions modal, notifications popover, profile menu, edit mode, or reply banner with Escape key
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    const delAccModal = document.getElementById("deleteAccountModal");
    if (delAccModal && !delAccModal.classList.contains("hidden") && delAccModal.style.display !== "none") {
      closeDeleteAccountModal();
      return;
    }
    const profMenu = document.getElementById("profileMenuPopover");
    if (profMenu && !profMenu.classList.contains("hidden") && profMenu.style.display !== "none") {
      closeProfileMenu();
      return;
    }
    const notifPop = document.getElementById("notificationsPopover");
    if (notifPop && !notifPop.classList.contains("hidden") && notifPop.style.display !== "none") {
      closeNotificationPopover();
    } else {
      const fullPicker = document.getElementById("fullReactionsPickerPanel");
      if (fullPicker && !fullPicker.classList.contains("hidden") && fullPicker.style.display !== "none") {
        closeFullReactionsGrid();
      } else if (state.viewingReactionsMsgId) {
        closeMessageReactionsModal();
      } else if (state.activeMenuMsgId) {
        closeTelegramMessageMenu();
      } else if (state.pendingDeleteMsgId) {
        closeDeleteMessageModal();
      } else if (state.chatEditingMsgId) {
        cancelChatEdit();
      } else if (state.chatReplyTo) {
        cancelChatReply();
      }
    }
  }
});

/* --------------------------------------------------------------------------
   7. <Profile> User Profile & /link Helper
   -------------------------------------------------------------------------- */

function renderProfileView() {
  const container = document.getElementById("profileViewContent");
  if (!container) return;

  if (!state.user) {
    container.innerHTML = `
      <div class="glass-card" style="text-align:center; padding:48px 20px;">
        <div style="font-size:38px; margin-bottom:10px;">👤</div>
        <h3 style="font-size:20px; font-weight:800;">Sign In to Manage Your Profile</h3>
        <p style="color:var(--text-secondary); font-size:14px; margin:8px auto 20px; max-width:460px;">
          Sign in with your <code>@edu.aua.am</code> or <code>@alumni.aua.am</code> email to customize your picture, bio, and personal <code>/link</code> inbox.
        </p>
        <div style="display:flex; justify-content:center; gap:12px;">
          <button class="btn-glass" onclick="openAuthModal('login')">Sign In</button>
          <button class="btn-illuminated" onclick="openAuthModal('register')">Register</button>
        </div>
      </div>
    `;
    return;
  }

  const u = state.user;
  registerKnownUser(u);
  const avatarDisplay = renderAvatarCircleHtml(u, "user-avatar-xl", true);

  container.innerHTML = `
    <div class="glass-panel" style="max-width: 680px; padding: 28px;">
      <form onsubmit="submitProfileUpdate(event)">
        <div style="display:flex; align-items:center; gap:20px; margin-bottom:24px; flex-wrap:wrap;">
          ${avatarDisplay}
          <div style="flex:1; min-width:200px;">
            <div style="font-size:20px; font-weight:800; display:inline-block; cursor:pointer;" onmouseenter="showAvatarHoverPreview(event, ${Number(u.id)})" onmousemove="moveAvatarHoverPreview(event)" onmouseleave="hideAvatarHoverPreview()">${escapeHtml(u.name)}</div>
            <div style="font-size:13px; color:var(--neon-blue-bright); margin-bottom:12px;">${escapeHtml(u.email)}</div>
            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
              <label class="btn-glass" style="cursor:pointer; font-size:12.5px; padding:7px 14px;">
                📷 Change Profile Picture
                <input type="file" accept="image/*" style="display:none;" onchange="handleProfileAvatarUpload(this)" />
              </label>
              <button
                type="button"
                class="btn-glass"
                style="font-size:12.5px; padding:7px 14px;"
                onclick="openUserProfileModal(${Number(u.id)})"
              >
                👁️ Preview Public Profile
              </button>
            </div>
            <input type="hidden" id="profileAvatarUrlInput" value="${escapeHtml(u.avatar_url || "")}" />
          </div>
        </div>

        <div style="margin-bottom: 16px;">
          <label class="field-label">👤 Display Name</label>
          <input type="text" id="profileNameInput" class="input-glass" value="${escapeHtml(u.name)}" required />
        </div>

        <div style="margin-bottom: 16px;">
          <label class="field-label">📝 Bio</label>
          <textarea id="profileBioInput" class="textarea-glass" rows="3" placeholder="Tell fellow AUA students a bit about yourself, your major, or interests...">${escapeHtml(u.bio || "")}</textarea>
        </div>

        <div style="margin-bottom: 22px;">
          <label class="field-label">🎭 Anonymous Inbox Link (generated via <code>/link</code> in @aua_anonymous_bot)</label>
          <input
            type="text"
            id="profileInboxLinkInput"
            class="input-glass"
            value="${escapeHtml(u.inbox_link || "")}"
            placeholder="https://t.me/aua_anonymous_bot?start=msg_..."
          />
          <div class="moodle-password-note" style="margin-top:10px; display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
            <div>
              <b>${u.inbox_link ? "Need to grab or copy your /link again?" : "Don't have an inbox link yet?"}</b><br/>
              Click the button to open <b>@aua_anonymous_bot</b> in Telegram and automatically run <code>/link</code> so you can copy &amp; paste it here!
            </div>
            <a
              href="https://t.me/aua_anonymous_bot?start=getlink"
              target="_blank"
              rel="noopener noreferrer"
              class="btn-illuminated"
              style="padding:8px 14px; font-size:12.5px; flex-shrink:0;"
            >
              ⚡ Open Bot &amp; Auto-Run /link
            </a>
          </div>
        </div>

        <div style="display:flex; gap:12px; margin-top:20px; flex-wrap:wrap;">
          <button type="submit" class="btn-illuminated" style="flex:1;">
            💾 Save Profile Changes
          </button>
          <button type="button" class="btn-danger-glass" onclick="logoutUser()" style="padding:10px 20px;">
            🚪 Sign Out
          </button>
        </div>
      </form>
    </div>
  `;
}

async function handleProfileAvatarUpload(inputEl) {
  const file = inputEl.files?.[0];
  if (!file) return;
  const currentName = document.getElementById("profileNameInput")?.value.trim() || state.user?.name || "";
  const currentBio = document.getElementById("profileBioInput")?.value.trim() ?? (state.user?.bio || "");
  const currentInbox = document.getElementById("profileInboxLinkInput")?.value.trim() ?? (state.user?.inbox_link || "");

  try {
    const fd = new FormData();
    fd.append("file", file);
    const res = await apiFetch("/api/upload", { method: "POST", body: fd });
    const newAvatarUrl = res.url;

    const saved = await apiFetch("/api/profile", {
      method: "PUT",
      body: JSON.stringify({
        name: currentName,
        bio: currentBio,
        avatar_url: newAvatarUrl,
        inbox_link: currentInbox,
      }),
    });

    state.user = saved.user;
    registerKnownUser(state.user);
    renderProfileView();
    renderNavbarAuth();
    showToast("Profile picture updated and saved! ✨");
  } catch (err) {
    showToast(err.message, true);
  }
}

async function submitProfileUpdate(e) {
  e.preventDefault();
  const name = document.getElementById("profileNameInput").value.trim();
  const bio = document.getElementById("profileBioInput").value.trim();
  const avatar_url = document.getElementById("profileAvatarUrlInput").value.trim();
  const inbox_link = document.getElementById("profileInboxLinkInput").value.trim();

  try {
    const res = await apiFetch("/api/profile", {
      method: "PUT",
      body: JSON.stringify({ name, bio, avatar_url, inbox_link }),
    });
    state.user = res.user;
    registerKnownUser(state.user);
    renderNavbarAuth();
    renderProfileView();
    showToast("Profile updated successfully! ✨");
  } catch (err) {
    showToast(err.message, true);
  }
}

/* --------------------------------------------------------------------------
   8. <Feedbacks> Instructors & Courses Reviews
   -------------------------------------------------------------------------- */

async function initFeedbacksView() {
  if (!state.fbCatalogLoaded) {
    await loadFeedbacksCatalog();
  }
  await loadAcademicFeedbacks();
}

async function loadFeedbacksCatalog() {
  try {
    const data = await apiFetch("/api/feedbacks/catalog");
    state.fbInstructors = data.instructors || [];
    state.fbCourses = data.courses || [];
    state.fbCatalogLoaded = true;
  } catch (err) {
    showToast("Could not load instructors & courses catalog: " + err.message, true);
  }
}

function getActiveFeedbackCatalog() {
  return state.fbType === "instructor" ? state.fbInstructors : state.fbCourses;
}

function switchFeedbackSubtab(type) {
  state.fbType = type === "course" ? "course" : "instructor";
  state.fbSelectedTarget = null;
  state.fbFilterTarget = null;

  document.getElementById("fbTabInstructor").classList.toggle("active", state.fbType === "instructor");
  document.getElementById("fbTabCourse").classList.toggle("active", state.fbType === "course");

  const isInst = state.fbType === "instructor";
  document.getElementById("fbFormTitle").textContent = isInst
    ? "Leave Instructor Feedback"
    : "Leave Course Feedback";
  document.getElementById("fbFormSub").textContent = isInst
    ? "Select an AUA lecturer or professor and share your experience with fellow students."
    : "Select an AUA course and share your review on content, difficulty, and workload.";
  document.getElementById("fbPickerLabel").textContent = isInst
    ? "Select Instructor / Lecturer"
    : "Select Course";
  document.getElementById("fbTargetSearch").placeholder = isInst
    ? "Search instructor name (e.g. Arsen Chilingaryan)..."
    : "Search course code or title (e.g. BAB101, Calculus)...";
  document.getElementById("fbFilterSearch").value = "";
  document.getElementById("fbFilterSearch").placeholder = isInst
    ? "Search target instructor or keywords to view feedbacks..."
    : "Search target course or keywords to view feedbacks...";

  renderSelectedFeedbackFormTarget();
  loadAcademicFeedbacks();
}

function setFeedbackRating(val) {
  state.fbRating = Math.max(1, Math.min(5, Number(val) || 5));
  const buttons = document.querySelectorAll("#fbStarPicker .star-btn");
  buttons.forEach((btn, idx) => {
    btn.classList.toggle("active", idx < state.fbRating);
  });
  const textEl = document.getElementById("fbRatingText");
  if (textEl) textEl.textContent = `${state.fbRating} / 5`;
}

function openFeedbackTargetDropdown() {
  const val = document.getElementById("fbTargetSearch")?.value || "";
  filterFeedbackTargetDropdown(val);
}

function filterFeedbackTargetDropdown(query) {
  const dropdown = document.getElementById("fbTargetDropdown");
  if (!dropdown) return;

  const q = (query || "").trim().toLowerCase();
  const catalog = getActiveFeedbackCatalog();
  const matches = catalog
    .filter((item) => {
      if (!q) return true;
      return `${item.key} ${item.title} ${item.subtitle}`.toLowerCase().includes(q);
    })
    .slice(0, 45);

  if (matches.length === 0) {
    dropdown.innerHTML = `<div style="padding:12px; color:var(--text-secondary); font-size:13px;">No matching ${state.fbType}s found.</div>`;
  } else {
    dropdown.innerHTML = matches
      .map((item, i) => {
        const ratingInfo =
          item.reviews_count > 0
            ? `<span style="color:var(--neon-blue-bright); font-size:12px;">&#9733; ${item.avg_rating} (${item.reviews_count})</span>`
            : `<span style="color:var(--text-secondary); font-size:11.5px;">No reviews yet</span>`;
        const subLabel =
          state.fbType === "instructor"
            ? `Courses: ${escapeHtml(item.subtitle || "AUA")}`
            : `Instructors: ${escapeHtml(item.subtitle || "TBA")}`;
        const encodedKey = encodeJsAttr(item.key);
        return `
          <div class="course-option" onclick="selectFeedbackFormTarget('${encodedKey}')">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
              <div class="course-option-title">${escapeHtml(item.title)}</div>
              ${ratingInfo}
            </div>
            <div class="course-option-meta">${subLabel}</div>
          </div>
        `;
      })
      .join("");
  }
  dropdown.classList.add("open");
}

function selectFeedbackFormTarget(encodedKey) {
  const key = decodeURIComponent(encodedKey);
  const catalog = getActiveFeedbackCatalog();
  const found = catalog.find((x) => x.key.toUpperCase() === key.toUpperCase());
  if (!found) return;

  openMobileFormPanel("fbFormPanel", "fbMobileFormToggleBtn", "Hide Feedback Form");
  state.fbSelectedTarget = found;
  const dropdown = document.getElementById("fbTargetDropdown");
  if (dropdown) dropdown.classList.remove("open");
  document.getElementById("fbTargetSearch").value = "";
  renderSelectedFeedbackFormTarget();
  const panel = document.getElementById("fbFormPanel");
  if (panel && window.innerWidth <= 980) {
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function clearFeedbackFormTarget() {
  state.fbSelectedTarget = null;
  renderSelectedFeedbackFormTarget();
}

function renderSelectedFeedbackFormTarget() {
  const container = document.getElementById("fbSelectedTargetContainer");
  if (!container) return;
  const t = state.fbSelectedTarget;
  if (!t) {
    container.innerHTML = "";
    return;
  }
  const subLabel =
    state.fbType === "instructor"
      ? `Courses: ${escapeHtml(t.subtitle || "AUA")}`
      : `Instructors: ${escapeHtml(t.subtitle || "TBA")}`;
  container.innerHTML = `
    <div class="selected-course-chip">
      <div>
        <div style="font-size:13.5px; font-weight:800; color:var(--text-white);">${escapeHtml(t.title)}</div>
        <div style="font-size:12px; color:var(--text-secondary); margin-top:2px;">${subLabel}</div>
      </div>
      <button type="button" class="btn-glass" style="padding:3px 9px; font-size:12px;" onclick="clearFeedbackFormTarget()">&times;</button>
    </div>
  `;
}

// Right-side Filter & Target Search Autocomplete
function openFeedbackFilterSuggestions() {
  const val = document.getElementById("fbFilterSearch")?.value || "";
  renderFeedbackFilterDropdown(val);
}

let _fbSearchTimer = null;
function onFeedbackFilterInput(val) {
  renderFeedbackFilterDropdown(val);
  clearTimeout(_fbSearchTimer);
  _fbSearchTimer = setTimeout(() => {
    state.fbFilterTarget = null;
    loadAcademicFeedbacks();
  }, 220);
}

function renderFeedbackFilterDropdown(query) {
  const dropdown = document.getElementById("fbFilterDropdown");
  if (!dropdown) return;
  const q = (query || "").trim().toLowerCase();
  if (!q) {
    dropdown.classList.remove("open");
    return;
  }
  const catalog = getActiveFeedbackCatalog();
  const matches = catalog
    .filter((item) => `${item.key} ${item.title} ${item.subtitle}`.toLowerCase().includes(q))
    .slice(0, 15);

  if (matches.length === 0) {
    dropdown.classList.remove("open");
    return;
  }

  dropdown.innerHTML = matches
    .map((item) => {
      const encodedKey = encodeJsAttr(item.key);
      return `
        <div class="course-option" onclick="selectFeedbackFilterTarget('${encodedKey}')">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
            <div class="course-option-title">${escapeHtml(item.title)}</div>
            <span style="font-size:12px; color:var(--neon-blue-bright);">
              ${item.reviews_count > 0 ? `&#9733; ${item.avg_rating} (${item.reviews_count})` : "View feedbacks"}
            </span>
          </div>
          <div class="course-option-meta">${escapeHtml(item.subtitle || "")}</div>
        </div>
      `;
    })
    .join("");
  dropdown.classList.add("open");
}

function selectFeedbackFilterTarget(encodedKey) {
  const key = decodeURIComponent(encodedKey);
  const catalog = getActiveFeedbackCatalog();
  const found = catalog.find((x) => x.key.toUpperCase() === key.toUpperCase()) || {
    key,
    title: key,
    subtitle: "",
  };
  state.fbFilterTarget = found;
  const dropdown = document.getElementById("fbFilterDropdown");
  if (dropdown) dropdown.classList.remove("open");
  document.getElementById("fbFilterSearch").value = found.title;
  loadAcademicFeedbacks();
}

function clearFeedbackTargetFilter() {
  state.fbFilterTarget = null;
  const input = document.getElementById("fbFilterSearch");
  if (input) input.value = "";
  loadAcademicFeedbacks();
}

async function loadAcademicFeedbacks() {
  const rawQuery = (document.getElementById("fbFilterSearch")?.value || "").trim();
  const params = new URLSearchParams();
  params.set("type", state.fbType);

  if (state.fbFilterTarget) {
    params.set("target_key", state.fbFilterTarget.key);
  } else if (rawQuery) {
    params.set("q", rawQuery);
  }

  const clearBtn = document.getElementById("fbClearFilterBtn");
  if (clearBtn) {
    clearBtn.style.display = state.fbFilterTarget || rawQuery ? "inline-flex" : "none";
  }

  try {
    const data = await apiFetch(`/api/feedbacks?${params.toString()}`);
    state.fbItems = data.feedbacks || [];
    state.fbSummary = data.summary || { total_reviews: 0, avg_rating: 0 };
    renderFeedbacksList();
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderStarsHtml(rating) {
  const r = Math.round(Number(rating) || 0);
  let out = "";
  for (let i = 1; i <= 5; i++) {
    out += `<span style="color:${i <= r ? "var(--neon-blue-bright)" : "rgba(148,163,184,0.3)"};">&#9733;</span>`;
  }
  return out;
}

function renderFeedbacksList() {
  const overviewEl = document.getElementById("fbTargetOverviewArea");
  const listEl = document.getElementById("feedbacksList");
  if (!listEl || !overviewEl) return;

  // Render target overview banner if a specific target is selected
  if (state.fbFilterTarget) {
    const t = state.fbFilterTarget;
    const avgStr = state.fbSummary.total_reviews > 0 ? `${state.fbSummary.avg_rating} / 5.0` : "No ratings yet";
    const encodedKey = encodeJsAttr(t.key);
    overviewEl.innerHTML = `
      <div class="target-overview-banner">
        <div>
          <div style="font-size:11.5px; font-weight:700; color:var(--neon-blue-bright); text-transform:uppercase; letter-spacing:0.06em;">
            ${state.fbType === "instructor" ? "Instructor Profile" : "Course Overview"}
          </div>
          <h3 style="font-size:20px; font-weight:800; color:var(--text-white); margin-top:2px;">
            ${escapeHtml(t.title)}
          </h3>
          ${t.subtitle
        ? `<div style="font-size:13px; color:var(--text-secondary); margin-top:3px;">
                  ${state.fbType === "instructor" ? "Courses Taught: " : "Instructors: "} ${escapeHtml(t.subtitle)}
                 </div>`
        : ""
      }
        </div>
        <div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
          <div class="rating-badge" style="font-size:14px; padding:7px 14px;">
            &#9733; ${escapeHtml(avgStr)} (${state.fbSummary.total_reviews} ${state.fbSummary.total_reviews === 1 ? "review" : "reviews"})
          </div>
          <button class="btn-illuminated" style="padding:8px 14px; font-size:12.5px;" onclick="selectFeedbackFormTarget('${encodedKey}')">
            Review This ${state.fbType === "instructor" ? "Instructor" : "Course"}
          </button>
        </div>
      </div>
    `;
  } else {
    overviewEl.innerHTML = "";
  }

  if (state.fbItems.length === 0) {
    listEl.innerHTML = `
      <div class="glass-card" style="text-align:center; padding:42px 20px;">
        <h3 style="font-size:18px; font-weight:700;">No Feedbacks Found Yet</h3>
        <p style="color:var(--text-secondary); font-size:13.5px; margin-top:6px;">
          Be the first to select ${state.fbType === "instructor" ? "an instructor" : "a course"} on the left and share your feedback!
        </p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = state.fbItems
    .map((fb) => {
      const encodedKey = encodeJsAttr(fb.target_key);
      const ownerDeleteBtn = fb.is_owner
        ? `<button class="btn-danger-glass" onclick="deleteAcademicFeedback(${fb.id})">Remove</button>`
        : "";

      const authorFooterHtml =
        !fb.is_anonymous && fb.author_id
          ? (() => {
            const authorObj = {
              id: fb.author_id,
              name: fb.author_name || "AUA Student",
              avatar_url: fb.author_avatar || "",
              bio: fb.author_bio || "",
              inbox_link: fb.author_inbox_link || "",
            };
            return `
                <div style="display:inline-flex; align-items:center; gap:7px;">
                  ${renderAvatarCircleHtml(authorObj, "user-avatar-xs", true)}
                  <span>By ${renderClickableUserNameHtml(authorObj, "fb-author-name")}</span>
                </div>
              `;
          })()
          : `
            <div style="display:inline-flex; align-items:center; gap:7px;">
              <span class="user-avatar-circle user-avatar-xs"><span class="user-avatar-fallback" style="font-size:10px;">🎭</span></span>
              <span>By <b style="color:var(--text-ice);">${escapeHtml(fb.author_name)}</b></span>
            </div>
          `;

      return `
        <div class="glass-card">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <button
              type="button"
              class="feedback-target-pill"
              onclick="selectFeedbackFilterTarget('${encodedKey}')"
              title="Click to view all feedbacks for ${escapeHtml(fb.target_title)}"
            >
              <span>${escapeHtml(fb.target_title)}</span>
            </button>

            <div style="display:flex; align-items:center; gap:10px;">
              <span class="rating-badge">
                ${renderStarsHtml(fb.rating)}
                <span style="margin-left:4px;">${fb.rating}/5</span>
              </span>
              ${ownerDeleteBtn}
            </div>
          </div>

          <div style="font-size:14.5px; color:var(--text-white); line-height:1.6; white-space:pre-wrap; margin:10px 0;">${escapeHtml(fb.comment)}</div>

          <div style="display:flex; align-items:center; justify-content:space-between; border-top:1px solid rgba(56,189,248,0.12); padding-top:8px; margin-top:10px; font-size:12px; color:var(--text-secondary);">
            ${authorFooterHtml}
            <span>${formatDateTime(fb.created_at)}</span>
          </div>
        </div>
      `;
    })
    .join("");
}

async function submitAcademicFeedback(e) {
  e.preventDefault();
  if (!state.user) {
    showToast("Please sign in with your @edu.aua.am account to leave feedback.", true);
    openAuthModal("login");
    return;
  }

  if (!state.fbSelectedTarget) {
    showToast(
      `Please select ${state.fbType === "instructor" ? "an instructor" : "a course"} from the search box first.`,
      true
    );
    return;
  }

  const comment = document.getElementById("fbCommentInput").value.trim();
  const is_anonymous = document.getElementById("fbAnonymousCheck").checked;

  try {
    await apiFetch("/api/feedbacks", {
      method: "POST",
      body: JSON.stringify({
        target_type: state.fbType,
        target_key: state.fbSelectedTarget.key,
        target_title: state.fbSelectedTarget.title,
        target_subtitle: state.fbSelectedTarget.subtitle || "",
        rating: state.fbRating,
        comment,
        is_anonymous,
      }),
    });

    document.getElementById("fbCommentInput").value = "";
    closeMobileFormPanel("fbFormPanel", "fbMobileFormToggleBtn", "+ Leave a Feedback");
    showToast("Feedback published! Thank you for helping fellow AUA students.");
    await loadFeedbacksCatalog();
    await loadAcademicFeedbacks();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function deleteAcademicFeedback(fbId) {
  if (!confirm("Remove your feedback?")) return;
  try {
    await apiFetch(`/api/feedbacks/${fbId}`, { method: "DELETE" });
    showToast("Feedback removed.");
    await loadFeedbacksCatalog();
    await loadAcademicFeedbacks();
  } catch (err) {
    showToast(err.message, true);
  }
}

/* --------------------------------------------------------------------------
   Shared Pagination Helper
   -------------------------------------------------------------------------- */

function renderPagination(container, currentPage, totalPages, callbackName) {
  if (!container) return;
  if (!totalPages || totalPages <= 1) {
    container.innerHTML = "";
    return;
  }
  let html = "";
  if (currentPage > 1) {
    html += `<button class="btn-glass" onclick="${callbackName}(${currentPage - 1})">&larr; Prev</button>`;
  }
  for (let p = 1; p <= totalPages; p++) {
    if (p === currentPage) {
      html += `<button class="btn-illuminated" style="padding:7px 14px;">${p}</button>`;
    } else if (Math.abs(p - currentPage) <= 2 || p === 1 || p === totalPages) {
      html += `<button class="btn-glass" onclick="${callbackName}(${p})">${p}</button>`;
    }
  }
  if (currentPage < totalPages) {
    html += `<button class="btn-glass" onclick="${callbackName}(${currentPage + 1})">Next &rarr;</button>`;
  }
  container.innerHTML = html;
}

/* --------------------------------------------------------------------------
   PWA Service Worker & Add-to-Home-Screen Support
   -------------------------------------------------------------------------- */

function isPwaStandaloneMode() {
  try {
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) {
      return true;
    }
    if (window.navigator && window.navigator.standalone === true) {
      return true;
    }
  } catch { }
  return false;
}

function updatePwaInstallCtaVisibility() {
  const isInstalled = isPwaStandaloneMode();
  const heroBar = document.getElementById("homePwaHeroBar");
  const bottomCard = document.getElementById("homePwaBottomCard");
  if (heroBar) {
    heroBar.classList.toggle("hidden", isInstalled);
    if (isInstalled) heroBar.setAttribute("hidden", "");
    else heroBar.removeAttribute("hidden");
  }
  if (bottomCard) {
    bottomCard.classList.toggle("hidden", isInstalled);
    if (isInstalled) bottomCard.setAttribute("hidden", "");
    else bottomCard.removeAttribute("hidden");
  }
  const directBox = document.getElementById("pwaAndroidDirectWrap");
  if (directBox) {
    const hasNative = Boolean(state.deferredPwaPrompt);
    directBox.classList.toggle("hidden", !hasNative);
    if (hasNative) directBox.removeAttribute("hidden");
    else directBox.setAttribute("hidden", "");
  }
}

function detectUserInstallPlatform() {
  const ua = (navigator.userAgent || "").toLowerCase();
  const isTelegramWebview =
    ua.includes("telegram") ||
    Boolean(window.TelegramWebviewProxy) ||
    Boolean(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData);

  if (/iphone|ipad|ipod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    return { platform: "ios", isTelegramWebview };
  }
  if (/android/.test(ua)) {
    return { platform: "android", isTelegramWebview };
  }
  return { platform: "desktop", isTelegramWebview };
}

function switchPwaGuidePlatform(platform) {
  const tabs = {
    ios: document.getElementById("pwaTabIos"),
    android: document.getElementById("pwaTabAndroid"),
    desktop: document.getElementById("pwaTabDesktop"),
  };
  const panels = {
    ios: document.getElementById("pwaGuideIos"),
    android: document.getElementById("pwaGuideAndroid"),
    desktop: document.getElementById("pwaGuideDesktop"),
  };

  for (const key of ["ios", "android", "desktop"]) {
    const isAct = key === platform;
    if (tabs[key]) tabs[key].classList.toggle("active", isAct);
    if (panels[key]) {
      panels[key].classList.toggle("hidden", !isAct);
      if (isAct) panels[key].removeAttribute("hidden");
      else panels[key].setAttribute("hidden", "");
    }
  }
}

function openPwaInstallModal() {
  const modal = document.getElementById("pwaInstallModal");
  if (!modal) return;
  const info = detectUserInstallPlatform();
  switchPwaGuidePlatform(info.platform);

  const tgNotice = document.getElementById("pwaTelegramWebviewNotice");
  if (tgNotice) {
    tgNotice.classList.toggle("hidden", !info.isTelegramWebview);
    if (info.isTelegramWebview) tgNotice.removeAttribute("hidden");
    else tgNotice.setAttribute("hidden", "");
  }
  updatePwaInstallCtaVisibility();

  modal.classList.remove("hidden");
  modal.removeAttribute("hidden");
  modal.classList.add("open");
}

function closePwaInstallModal() {
  const modal = document.getElementById("pwaInstallModal");
  if (!modal) return;
  modal.classList.remove("open");
  modal.classList.add("hidden");
  modal.setAttribute("hidden", "");
}

async function triggerNativePwaPromptFromModal() {
  if (!state.deferredPwaPrompt) return;
  try {
    state.deferredPwaPrompt.prompt();
    const choice = await state.deferredPwaPrompt.userChoice;
    if (choice && choice.outcome === "accepted") {
      closePwaInstallModal();
    }
  } catch { }
  state.deferredPwaPrompt = null;
  updatePwaInstallCtaVisibility();
}

function initPwaSupport() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => { });
  }
  initBrowserNotificationBridge();
  updatePwaInstallCtaVisibility();

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredPwaPrompt = e;
    updatePwaInstallCtaVisibility();
  });

  window.addEventListener("appinstalled", () => {
    state.deferredPwaPrompt = null;
    closePwaInstallModal();
    updatePwaInstallCtaVisibility();
    showToast("AUA Hub installed to your device! 🎉");
  });
}

async function promptPwaInstall() {
  trackWebEvent("click_pwa_install");
  if (state.deferredPwaPrompt) {
    try {
      state.deferredPwaPrompt.prompt();
      const choice = await state.deferredPwaPrompt.userChoice;
      state.deferredPwaPrompt = null;
      updatePwaInstallCtaVisibility();
      if (choice && choice.outcome === "accepted") {
        return;
      }
    } catch {
      openPwaInstallModal();
    }
    return;
  }
  openPwaInstallModal();
}

/* --------------------------------------------------------------------------
   AI Assistant (Multi-Source RAG, Dynamic Typewriter Placeholder & 5-Prompt Limit)
   -------------------------------------------------------------------------- */

const AI_PLACEHOLDER_EXAMPLES = [
  "How is Dr. Aram Hajian's grading policy and courses?",
  "Are there any upcoming tech events or masterclasses this week?",
  "Find discussions about CS courses and section swaps in chat...",
  "What do students say about course workload and exams?",
  "Search The Highlander for articles on AUA student clubs...",
  "What is the office room, email, and background for Professor...",
];

let aiTypewriterTimer = null;
let aiPlaceholderIdx = 0;
let aiPlaceholderCharIdx = 0;
let aiPlaceholderDeleting = false;
let aiTypewriterInitialized = false;
let aiSessionSyncedOnce = false;
let aiSyncInFlight = false;

function saveAiHistoryToStorage() {
  try {
    localStorage.setItem("aua_hub_ai_history", JSON.stringify(state.aiHistory || []));
    localStorage.setItem("aua_hub_ai_prompts_used", String(state.aiPromptsUsed || 0));
    if (state.aiSessionId) {
      localStorage.setItem("aua_hub_ai_session_id", state.aiSessionId);
    }
  } catch { }
}

function applyServerAiSessionState(data) {
  if (!data) return;
  if (typeof data.session_id === "string" && data.session_id) {
    state.aiSessionId = data.session_id;
  }
  if (Array.isArray(data.history)) {
    state.aiHistory = data.history;
    if (data.history.length === 0 && Number(data.prompts_used) === 0) {
      state.aiPromptsUsed = 0;
    } else {
      state.aiPromptsUsed = Math.max(
        Number(data.prompts_used) || 0,
        data.history.length
      );
    }
    saveAiHistoryToStorage();
    renderAiHistoryThread();
    updateAiQuotaUI();
  }
}

function renderAiStepsHtml(steps, allDone = true) {
  if (!Array.isArray(steps) || steps.length === 0) return "";
  return steps
    .map(
      (st, idx) => `
        <span class="ai-step-pill ${allDone ? "done" : idx === 0 ? "active-pulse" : ""}" data-step-idx="${idx}">
          <span>${escapeHtml(st.icon || "✓")}</span>
          <span>${escapeHtml(st.label || "")}</span>
        </span>
      `
    )
    .join("");
}

function bindAiViewLinkHandler() {
  if (window.__auaAiViewLinkBound) return;
  window.__auaAiViewLinkBound = true;
  document.addEventListener("click", (e) => {
    const link = e.target && e.target.closest ? e.target.closest("a[data-ai-view]") : null;
    if (!link) return;
    const targetView = String(link.getAttribute("data-ai-view") || "");
    if (/^[a-z-]+$/.test(targetView)) {
      e.preventDefault();
      if (typeof switchView === "function") {
        switchView(targetView);
      }
    }
  });
}

function sanitizeAiLinkUrl(rawUrl) {
  const u = String(rawUrl || "").trim();
  if (!u || u.length > 500 || /['"<>`\s]/.test(u)) return null;
  if (/^#[a-z-]+$/.test(u)) {
    return { type: "internal", view: u.slice(1), href: u };
  }
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return { type: "external", href: parsed.href };
  } catch (_) {
    return null;
  }
}

function renderAiSourcesBarHtml(sources) {
  bindAiViewLinkHandler();
  if (!Array.isArray(sources) || sources.length === 0) return "";
  const chips = sources
    .map((s) => {
      if (!s || typeof s !== "object") return "";
      const safeLink = sanitizeAiLinkUrl(s.url);
      if (!safeLink) return "";
      if (safeLink.type === "internal") {
        return `
            <a href="#${safeLink.view}" class="ai-source-link-chip" data-ai-view="${safeLink.view}" title="${escapeHtml(s.source_type || "Source")}">
              <span>🔗</span>
              <span>${escapeHtml(s.title || s.source_type || "Source")}</span>
            </a>
          `;
      }
      return `
          <a href="${escapeHtml(safeLink.href)}" class="ai-source-link-chip" target="_blank" rel="noopener noreferrer" title="${escapeHtml(s.source_type || "Source")}">
            <span>🔗</span>
            <span>${escapeHtml(s.title || s.source_type || "Source")}</span>
          </a>
        `;
    })
    .filter(Boolean)
    .join("");

  if (!chips) return "";
  return `
      <div class="ai-sources-bar">
        <span class="ai-sources-label">Sources:</span>
        ${chips}
      </div>
    `;
}

function clearLocalAiSessionState() {
  state.aiSessionId = "";
  state.aiHistory = [];
  state.aiPromptsUsed = 0;
  state.aiIsGenerating = false;
  aiSessionSyncedOnce = false;
  try {
    localStorage.removeItem("aua_hub_ai_history");
    localStorage.removeItem("aua_hub_ai_prompts_used");
    localStorage.removeItem("aua_hub_ai_session_id");
  } catch { }
}

function renderAiAssistantAuthState() {
  const isSignedIn = Boolean(state.user);
  const authGateEl = document.getElementById("aiAuthGateCard");
  const topControlsEl = document.getElementById("aiTopbarControls");
  const composerEl = document.getElementById("aiComposerForm");
  const welcomeEl = document.getElementById("aiWelcomeState");
  const threadEl = document.getElementById("aiChatThread");
  const limitBannerEl = document.getElementById("aiLimitBanner");
  const input = document.getElementById("aiPromptInput");
  const sendBtn = document.getElementById("aiSendBtn");
  const newChatBtn = document.getElementById("aiNewChatTopBtn");

  if (authGateEl) authGateEl.classList.toggle("hidden", isSignedIn);
  if (topControlsEl) topControlsEl.classList.toggle("hidden", !isSignedIn);
  if (composerEl) composerEl.classList.toggle("hidden", !isSignedIn);
  if (newChatBtn) newChatBtn.disabled = !isSignedIn;

  if (!isSignedIn) {
    if (welcomeEl) welcomeEl.classList.add("hidden");
    if (threadEl) {
      threadEl.innerHTML = "";
      threadEl.classList.add("hidden");
    }
    if (limitBannerEl) limitBannerEl.classList.add("hidden");
    if (input) {
      input.disabled = true;
      input.value = "";
    }
    if (sendBtn) sendBtn.disabled = true;
  }
  return isSignedIn;
}

function renderAiHistoryThread() {
  if (!renderAiAssistantAuthState()) return;
  if (state.aiIsGenerating) return;
  const welcomeEl = document.getElementById("aiWelcomeState");
  const threadEl = document.getElementById("aiChatThread");
  if (!welcomeEl || !threadEl) return;

  const history = Array.isArray(state.aiHistory) ? state.aiHistory : [];
  if (history.length === 0) {
    threadEl.innerHTML = "";
    threadEl.classList.add("hidden");
    welcomeEl.classList.remove("hidden");
    return;
  }

  welcomeEl.classList.add("hidden");
  threadEl.classList.remove("hidden");

  threadEl.innerHTML = history
    .map((item, idx) => {
      const turnId = `ai-history-turn-${idx}`;
      const stepsHtml = renderAiStepsHtml(
        Array.isArray(item.steps) && item.steps.length > 0
          ? item.steps
          : [{ icon: "✨", label: "Synthesized from AUA campus sources" }],
        true
      );
      const outputHtml = renderAiMarkdownHtml(item.answer || "");
      const sourcesHtml = renderAiSourcesBarHtml(item.sources || []);
      return `
          <div class="ai-turn-user">${escapeHtml(item.prompt || "")}</div>
          <div class="ai-turn-assistant" id="${turnId}">
            <div class="ai-assistant-avatar" aria-hidden="true">✦</div>
            <div class="ai-assistant-body">
              <div class="ai-activity-steps" id="${turnId}-steps">${stepsHtml}</div>
              <div class="ai-markdown-output" id="${turnId}-output">${outputHtml}</div>
              <div id="${turnId}-sources">${sourcesHtml}</div>
            </div>
          </div>
        `;
    })
    .join("");

  threadEl.scrollTop = threadEl.scrollHeight;
}

async function syncAiSessionWithServer(force = false) {
  if (!state.user) return;
  if (aiSyncInFlight) return;
  if (!force && aiSessionSyncedOnce) return;

  aiSyncInFlight = true;
  aiSessionSyncedOnce = true;

  try {
    const data = await apiFetch("/api/ai/session", {
      method: "POST",
      body: JSON.stringify({
        session_id: state.aiSessionId || undefined,
        client_history: state.aiHistory || [],
      }),
    });
    if (data && data.ok) {
      applyServerAiSessionState(data);
    }
  } catch {
    // Offline or transient error: rely on localStorage history
  } finally {
    aiSyncInFlight = false;
  }
}

function initAiAssistantView() {
  if (!renderAiAssistantAuthState()) return;
  renderAiHistoryThread();
  updateAiQuotaUI();
  syncAiSessionWithServer(true);
  if (!aiTypewriterInitialized) {
    aiTypewriterInitialized = true;
    startAiTypewriterLoop();
  }
  syncAiPlaceholderVisibility();
}

function syncAiPlaceholderVisibility() {
  const input = document.getElementById("aiPromptInput");
  const wrap = document.getElementById("aiDynamicPlaceholderWrap");
  if (!input || !wrap) return;
  const hasText = Boolean((input.value || "").length > 0);
  wrap.classList.toggle("hidden", hasText || state.aiPromptsUsed >= state.aiMaxPrompts);
}

function startAiTypewriterLoop() {
  if (aiTypewriterTimer) clearTimeout(aiTypewriterTimer);

  const tick = () => {
    const textEl = document.getElementById("aiDynamicPlaceholderText");
    const input = document.getElementById("aiPromptInput");
    if (!textEl) return;

    // Pause background DOM mutations while user is on another tab or page is hidden
    if (state.activeView !== "ai-assistant" || document.visibilityState === "hidden") {
      aiTypewriterTimer = setTimeout(tick, 1200);
      return;
    }

    // Pause cycling if input has user text
    if (input && input.value.length > 0) {
      aiTypewriterTimer = setTimeout(tick, 450);
      return;
    }

    const fullPhrase = AI_PLACEHOLDER_EXAMPLES[aiPlaceholderIdx % AI_PLACEHOLDER_EXAMPLES.length];

    if (!aiPlaceholderDeleting) {
      aiPlaceholderCharIdx = Math.min(fullPhrase.length, aiPlaceholderCharIdx + 1);
      textEl.textContent = fullPhrase.slice(0, aiPlaceholderCharIdx);

      if (aiPlaceholderCharIdx >= fullPhrase.length) {
        aiPlaceholderDeleting = true;
        aiTypewriterTimer = setTimeout(tick, 2100);
        return;
      }
      aiTypewriterTimer = setTimeout(tick, 38);
    } else {
      aiPlaceholderCharIdx = Math.max(0, aiPlaceholderCharIdx - 1);
      textEl.textContent = fullPhrase.slice(0, aiPlaceholderCharIdx);

      if (aiPlaceholderCharIdx === 0) {
        aiPlaceholderDeleting = false;
        aiPlaceholderIdx = (aiPlaceholderIdx + 1) % AI_PLACEHOLDER_EXAMPLES.length;
        aiTypewriterTimer = setTimeout(tick, 340);
        return;
      }
      aiTypewriterTimer = setTimeout(tick, 18);
    }
  };

  tick();
}

function handleAiInputChanged(textarea) {
  if (!textarea) return;
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(150, Math.max(32, textarea.scrollHeight))}px`;
  syncAiPlaceholderVisibility();
}

function handleAiInputFocus() {
  syncAiPlaceholderVisibility();
}

function handleAiInputBlur() {
  syncAiPlaceholderVisibility();
}

function handleAiInputKeydown(e) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submitAiPrompt(e);
  }
}

function updateAiQuotaUI() {
  if (!renderAiAssistantAuthState()) return;
  const used = Math.min(state.aiMaxPrompts, Math.max(0, Number(state.aiPromptsUsed) || 0));
  const max = state.aiMaxPrompts || 5;
  const isLocked = used >= max;

  const quotaText = document.getElementById("aiQuotaText");
  if (quotaText) {
    quotaText.textContent = `${used} / ${max} Prompts`;
  }

  const quotaPill = document.getElementById("aiSessionQuotaPill");
  if (quotaPill) {
    quotaPill.classList.toggle("exhausted", isLocked);
  }

  const segContainer = document.getElementById("aiQuotaSegments");
  if (segContainer) {
    const segs = segContainer.querySelectorAll(".ai-quota-seg");
    segs.forEach((seg, idx) => {
      seg.classList.toggle("used", idx < used);
    });
  }

  const counterEl = document.getElementById("aiComposerCounter");
  if (counterEl) {
    counterEl.textContent = isLocked
      ? "Session Limit Reached (5 / 5)"
      : `Prompt ${Math.min(max, used + 1)} of ${max}`;
  }

  const banner = document.getElementById("aiLimitBanner");
  if (banner) {
    banner.classList.toggle("hidden", !isLocked);
  }

  const composer = document.getElementById("aiComposerForm");
  if (composer) {
    composer.classList.toggle("locked", isLocked);
  }

  const input = document.getElementById("aiPromptInput");
  const sendBtn = document.getElementById("aiSendBtn");
  if (input) {
    input.disabled = isLocked || state.aiIsGenerating;
    if (isLocked) {
      input.value = "";
    }
  }
  if (sendBtn) {
    sendBtn.disabled = isLocked || state.aiIsGenerating;
  }
  syncAiPlaceholderVisibility();
}

function predictPredictedRagSteps(promptText) {
  const q = (promptText || "").toLowerCase();
  const steps = [{ icon: "🧠", label: "Analyzing query & selecting RAG tools..." }];

  if (/(professor|prof|dr|instructor|grading|course|class|workload|review|feedback|rating|cs|math|bus|econ|law)/.test(q)) {
    steps.push({ icon: "🎓", label: "Searching course & professor feedbacks..." });
  }
  if (/(professor|prof|dr|dean|chair|faculty|office|room|phone|email|directory|people|degree|education|who is)/.test(q)) {
    steps.push({ icon: "🏛️", label: "Checking AUA Directory & Faculty profiles..." });
  }
  if (/(event|events|upcoming|workshop|masterclass|seminar|conference|talk|newsroom|week|today|calendar)/.test(q)) {
    steps.push({ icon: "📅", label: "Checking AUA Newsroom events..." });
  }
  if (/(highlander|magazine|article|articles|club|clubs|student life|council)/.test(q)) {
    steps.push({ icon: "📰", label: "Searching The Highlander student magazine..." });
  }
  if (/(chat|discussion|talking|said|lounge|swap|group|telegram)/.test(q)) {
    steps.push({ icon: "💬", label: "Scanning global campus chat history..." });
  }
  if (steps.length === 1) {
    steps.push({ icon: "🎓", label: "Searching course & professor feedbacks..." });
    steps.push({ icon: "📅", label: "Checking AUA Newsroom & campus sources..." });
  }
  steps.push({ icon: "✨", label: "Synthesizing response..." });
  return steps;
}

function renderAiMarkdownHtml(mdText) {
  if (!mdText) return "";
  let htmlStr = escapeHtml(mdText);

  // Code blocks & inline code
  htmlStr = htmlStr.replace(/`([^`\n]+)`/g, "<code>$1</code>");

  // Headings
  htmlStr = htmlStr.replace(/^####\s+(.+)$/gm, "<h4>$1</h4>");
  htmlStr = htmlStr.replace(/^###\s+(.+)$/gm, "<h3>$1</h3>");
  htmlStr = htmlStr.replace(/^##\s+(.+)$/gm, "<h3>$1</h3>");

  // Bold & Italic
  htmlStr = htmlStr.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  htmlStr = htmlStr.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");

  // Markdown Links [title](url)
  bindAiViewLinkHandler();
  htmlStr = htmlStr.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+|#[a-z-]+)\)/gi,
    (match, label, url) => {
      const unescapedUrl = String(url || "").replace(/&amp;/g, "&");
      const safeLink = sanitizeAiLinkUrl(unescapedUrl);
      if (!safeLink) return label;
      if (safeLink.type === "internal") {
        return `<a href="#${safeLink.view}" data-ai-view="${safeLink.view}">${label}</a>`;
      }
      return `<a href="${escapeHtml(safeLink.href)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
    }
  );

  // Bullet lists & paragraphs
  const lines = htmlStr.split("\n");
  const out = [];
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      continue;
    }
    const bulletMatch = line.match(/^(?:[-*•])\s+(.+)$/);
    if (bulletMatch) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${bulletMatch[1]}</li>`);
    } else {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      if (line.startsWith("<h3>") || line.startsWith("<h4>")) {
        out.push(line);
      } else {
        out.push(`<p>${line}</p>`);
      }
    }
  }
  if (inList) {
    out.push("</ul>");
  }
  return out.join("");
}

async function submitAiPrompt(e) {
  if (e && typeof e.preventDefault === "function") e.preventDefault();
  if (!state.user) {
    renderAiAssistantAuthState();
    showToast("Please sign in to use AUA Hub AI.", true);
    openAuthModal("login");
    return;
  }
  if (state.aiIsGenerating) return;

  if (state.aiPromptsUsed >= state.aiMaxPrompts) {
    updateAiQuotaUI();
    return;
  }

  const input = document.getElementById("aiPromptInput");
  const promptText = (input?.value || "").trim();
  if (!promptText) return;

  // Switch from welcome hero to thread view
  const welcomeEl = document.getElementById("aiWelcomeState");
  const threadEl = document.getElementById("aiChatThread");
  if (welcomeEl) welcomeEl.classList.add("hidden");
  if (threadEl) threadEl.classList.remove("hidden");

  if (input) {
    input.value = "";
    input.style.height = "auto";
  }
  state.aiIsGenerating = true;
  updateAiQuotaUI();

  // Append user prompt bubble
  const turnId = `ai-turn-${Date.now()}`;
  const predictedSteps = predictPredictedRagSteps(promptText);

  const stepsHtml = predictedSteps
    .map(
      (st, idx) => `
        <span class="ai-step-pill ${idx === 0 ? "active-pulse" : ""}" data-step-idx="${idx}">
          <span>${st.icon}</span>
          <span>${escapeHtml(st.label)}</span>
        </span>
      `
    )
    .join("");

  if (threadEl) {
    threadEl.insertAdjacentHTML(
      "beforeend",
      `
        <div class="ai-turn-user">${escapeHtml(promptText)}</div>
        <div class="ai-turn-assistant" id="${turnId}">
          <div class="ai-assistant-avatar" aria-hidden="true">✦</div>
          <div class="ai-assistant-body">
            <div class="ai-activity-steps" id="${turnId}-steps">${stepsHtml}</div>
            <div class="ai-markdown-output" id="${turnId}-output">
              <span style="color:var(--text-secondary); font-size:13.5px;">Gathering live campus intelligence...</span>
            </div>
            <div id="${turnId}-sources"></div>
          </div>
        </div>
      `
    );
    threadEl.scrollTop = threadEl.scrollHeight;
  }

  // Animate step progression while awaiting backend response
  let activeStepIdx = 0;
  const stepTimer = setInterval(() => {
    const container = document.getElementById(`${turnId}-steps`);
    if (!container) return;
    const pills = container.querySelectorAll(".ai-step-pill");
    if (activeStepIdx < pills.length - 1) {
      pills[activeStepIdx].classList.remove("active-pulse");
      pills[activeStepIdx].classList.add("done");
      activeStepIdx += 1;
      pills[activeStepIdx].classList.add("active-pulse");
    }
  }, 850);

  try {
    const data = await apiFetch("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        prompt: promptText,
        session_id: state.aiSessionId || undefined,
        client_history: state.aiHistory || [],
      }),
    });

    clearInterval(stepTimer);

    if (data.session_id) {
      state.aiSessionId = data.session_id;
      localStorage.setItem("aua_hub_ai_session_id", data.session_id);
    }

    if (Array.isArray(data.history) && data.history.length > 0) {
      state.aiHistory = data.history;
    } else {
      state.aiHistory = Array.isArray(state.aiHistory) ? state.aiHistory : [];
      state.aiHistory.push({
        prompt: promptText,
        answer: data.answer || "",
        steps: Array.isArray(data.steps) ? data.steps : [],
        sources: Array.isArray(data.sources) ? data.sources : [],
        timestamp: new Date().toISOString(),
      });
    }

    if (typeof data.prompts_used === "number") {
      state.aiPromptsUsed = Math.max(data.prompts_used, state.aiHistory.length);
    } else {
      state.aiPromptsUsed = state.aiHistory.length;
    }
    saveAiHistoryToStorage();

    const stepsContainer = document.getElementById(`${turnId}-steps`);
    if (stepsContainer && Array.isArray(data.steps) && data.steps.length > 0) {
      stepsContainer.innerHTML = renderAiStepsHtml(data.steps, true);
    }

    const outputContainer = document.getElementById(`${turnId}-output`);
    if (outputContainer) {
      outputContainer.innerHTML = renderAiMarkdownHtml(data.answer || "");
    }

    const sourcesContainer = document.getElementById(`${turnId}-sources`);
    if (sourcesContainer && Array.isArray(data.sources) && data.sources.length > 0) {
      sourcesContainer.innerHTML = renderAiSourcesBarHtml(data.sources);
    }

    if (threadEl) {
      threadEl.scrollTop = threadEl.scrollHeight;
    }
  } catch (err) {
    clearInterval(stepTimer);
    const errMsg = err?.message || "Failed to generate AI response.";
    if (errMsg.includes("5-prompt limit")) {
      state.aiPromptsUsed = state.aiMaxPrompts;
      saveAiHistoryToStorage();
    }
    const outputContainer = document.getElementById(`${turnId}-output`);
    if (outputContainer) {
      outputContainer.innerHTML = `<p style="color:#fca5a5;">${escapeHtml(errMsg)}</p>`;
    }
  } finally {
    state.aiIsGenerating = false;
    updateAiQuotaUI();
  }
}

async function resetAiChatSession() {
  if (!state.user) {
    renderAiAssistantAuthState();
    showToast("Please sign in to use AUA Hub AI.", true);
    openAuthModal("login");
    return;
  }
  try {
    const res = await apiFetch("/api/ai/reset", {
      method: "POST",
      body: JSON.stringify({ session_id: state.aiSessionId || undefined }),
    });
    if (res && res.session_id) {
      state.aiSessionId = res.session_id;
      localStorage.setItem("aua_hub_ai_session_id", res.session_id);
    } else {
      state.aiSessionId = "";
      localStorage.removeItem("aua_hub_ai_session_id");
    }
  } catch {
    state.aiSessionId = "";
    localStorage.removeItem("aua_hub_ai_session_id");
  }

  state.aiHistory = [];
  state.aiPromptsUsed = 0;
  state.aiIsGenerating = false;
  try {
    localStorage.removeItem("aua_hub_ai_history");
    localStorage.setItem("aua_hub_ai_prompts_used", "0");
  } catch { }

  const threadEl = document.getElementById("aiChatThread");
  const welcomeEl = document.getElementById("aiWelcomeState");
  const input = document.getElementById("aiPromptInput");

  if (threadEl) {
    threadEl.innerHTML = "";
    threadEl.classList.add("hidden");
  }
  if (welcomeEl) {
    welcomeEl.classList.remove("hidden");
  }
  if (input) {
    input.disabled = false;
    input.value = "";
    input.style.height = "auto";
  }

  updateAiQuotaUI();
  showToast("Started a fresh AI chat session (0 / 5 prompts) ✨");
}

/* --------------------------------------------------------------------------
   Bootstrap on DOMContentLoaded
   -------------------------------------------------------------------------- */

function enableAsyncGoogleFonts() {
  const fontLink = document.getElementById("googleFontsCss");
  if (!fontLink) return;
  if (fontLink.sheet) {
    fontLink.media = "all";
  } else {
    fontLink.addEventListener(
      "load",
      () => {
        fontLink.media = "all";
      },
      { once: true }
    );
    // Ensure activation even if load event already fired before listener bound
    setTimeout(() => {
      if (fontLink.media !== "all") fontLink.media = "all";
    }, 1500);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  initSiteTheme();
  initDesktopNavScrollControls();
  enableAsyncGoogleFonts();
  initPwaSupport();
  renderNavbarAuth();
  updateAiQuotaUI();
  const oauthOutcome = handleOAuthCallbackQuery();
  initNavigationHistory();
  if (oauthOutcome?.authError) {
    openAuthModal("login");
    setAuthModalAlert(oauthOutcome.authError);
  }
  checkCurrentSession();

  if (state.activeView === "ai-assistant") {
    renderAiAssistantAuthState();
  }

  if (state.activeView === "spam-chat" || state.activeView === "chat") {
    initSpamChatWebSocket();
  } else {
    setTimeout(() => {
      initSpamChatWebSocket();
    }, 350);
  }

  // Defer 250KB Sonis courses catalog until after initial Home paint/interaction
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!conn || (!conn.saveData && conn.effectiveType !== "slow-2g" && conn.effectiveType !== "2g")) {
    const prefetchCatalog = () => {
      if (!state.courses || state.courses.length === 0) {
        loadCoursesCatalog(false);
      }
    };
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(() => prefetchCatalog(), { timeout: 3500 });
    } else {
      setTimeout(prefetchCatalog, 2200);
    }
  }
});

window.addEventListener("focus", () => {
  if (state.user && !state.aiIsGenerating && state.activeView === "ai-assistant") {
    syncAiSessionWithServer(true);
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    syncBrowserNotifToggleUI();
    if (state.user && state.notifBaselineLoaded) {
      loadNotifications();
    }
    if (state.user && !state.aiIsGenerating && state.activeView === "ai-assistant") {
      syncAiSessionWithServer(true);
    }
    if (state.activeView === "spam-chat") {
      updateChatScrollReadState();
    }
  }
});

/* ==========================================================================
   GPA Tracker (#gpa-tracker): AUA 4.0 GPA Calculator & AI Course Tracker
   ========================================================================== */

const AUA_GPA_4_SCALE = {
  "A+": 4.0,
  "A": 4.0,
  "A-": 3.7,
  "B+": 3.3,
  "B": 3.0,
  "B-": 2.7,
  "C+": 2.3,
  "C": 2.0,
  "C-": 1.7,
  "D+": 1.3,
  "D": 1.0,
  "D-": 0.7,
  "F": 0.0,
  "P": null,
  "NP": null,
  "W": null,
};

const AUA_DEFAULT_PERCENT_SCALE = {
  "A+": 97,
  "A": 93,
  "A-": 90,
  "B+": 87,
  "B": 83,
  "B-": 80,
  "C+": 77,
  "C": 73,
  "C-": 70,
  "D+": 67,
  "D": 63,
  "D-": 60,
  "F": 0,
};

const ORDERED_PERCENT_LETTERS = [
  "A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"
];

const GPA_CALC_STORAGE_KEY = "aua_hub_gpa_calc_v1";

state.gpaSubtab = "tracker";
state.gpaCalcRows = [];
state.gpaPriorGpa = "";
state.gpaPriorCredits = "";
state.gpaCourses = [];
state.gpaActiveCourseId = null;
state.gpaCoursesLoaded = false;
state.gpaSaveTimers = {};
state.gpaSaveStatus = "saved";
state.gpaScaleEditorOpen = false;
state.gpaLastFailedFilename = "";

function initGpaTrackerView() {
  initGpaCalculatorState();
  renderGpaCalculatorRows();
  recalculateGpaHud();
  switchGpaSubtab("tracker");
  if (state.user && state.gpaCoursesLoaded) {
    renderGpaCourseNodesBar();
    renderActiveGpaCourseEditor();
  }
}

function switchGpaSubtab(subtab) {
  state.gpaSubtab = subtab === "tracker" ? "tracker" : "calculator";
  const btnCalc = document.getElementById("gpaSubtabCalc");
  const btnTrack = document.getElementById("gpaSubtabTracker");
  const viewCalc = document.getElementById("gpaCalculatorSubview");
  const viewTrack = document.getElementById("gpaTrackerSubview");

  if (btnCalc) btnCalc.classList.toggle("active", state.gpaSubtab === "calculator");
  if (btnTrack) btnTrack.classList.toggle("active", state.gpaSubtab === "tracker");
  if (viewCalc) viewCalc.style.display = state.gpaSubtab === "calculator" ? "block" : "none";
  if (viewTrack) viewTrack.style.display = state.gpaSubtab === "tracker" ? "block" : "none";

  if (state.gpaSubtab === "tracker") {
    renderGpaTrackerAuthState();
    if (state.user && !state.gpaCoursesLoaded) {
      loadGpaUserCourses(false);
    }
  }
}

function renderGpaTrackerAuthState() {
  const gate = document.getElementById("gpaTrackerGuestGate");
  const ws = document.getElementById("gpaTrackerAuthWorkspace");
  if (!gate || !ws) return;
  if (state.user) {
    gate.classList.add("hidden");
    ws.classList.remove("hidden");
  } else {
    gate.classList.remove("hidden");
    ws.classList.add("hidden");
  }
}

function clearLocalGpaTrackerState() {
  Object.values(state.gpaSaveTimers || {}).forEach((t) => clearTimeout(t));
  state.gpaSaveTimers = {};
  state.gpaCourses = [];
  state.gpaActiveCourseId = null;
  state.gpaCoursesLoaded = false;
  renderGpaTrackerAuthState();
}

/* --------------------------------------------------------------------------
   Sub-View 1: Free AUA 4.0 GPA Calculator
   -------------------------------------------------------------------------- */

function _defaultGpaCalcRows() {
  return [
    { id: "r1", name: "Course 1", credits: 3, grade: "A" },
    { id: "r2", name: "Course 2", credits: 3, grade: "A-" },
    { id: "r3", name: "Course 3", credits: 3, grade: "B+" },
    { id: "r4", name: "Course 4", credits: 3, grade: "A" },
  ];
}

function initGpaCalculatorState() {
  if (state.gpaCalcRows && state.gpaCalcRows.length > 0) return;
  try {
    const raw = localStorage.getItem(GPA_CALC_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.rows) && parsed.rows.length > 0) {
        state.gpaCalcRows = parsed.rows;
        state.gpaPriorGpa = parsed.priorGpa || "";
        state.gpaPriorCredits = parsed.priorCredits || "";
      }
    }
  } catch { }
  if (!state.gpaCalcRows || state.gpaCalcRows.length === 0) {
    state.gpaCalcRows = _defaultGpaCalcRows();
  }
  const pGpaEl = document.getElementById("gpaPriorGpaInput");
  const pCrEl = document.getElementById("gpaPriorCreditsInput");
  if (pGpaEl && state.gpaPriorGpa !== "") pGpaEl.value = state.gpaPriorGpa;
  if (pCrEl && state.gpaPriorCredits !== "") pCrEl.value = state.gpaPriorCredits;
}

function saveGpaCalculatorDraft() {
  try {
    localStorage.setItem(
      GPA_CALC_STORAGE_KEY,
      JSON.stringify({
        rows: state.gpaCalcRows,
        priorGpa: state.gpaPriorGpa,
        priorCredits: state.gpaPriorCredits,
      })
    );
  } catch { }
}

function renderGpaCalculatorRows() {
  const container = document.getElementById("gpaCalcRowsContainer");
  if (!container) return;

  const gradeKeys = Object.keys(AUA_GPA_4_SCALE);
  container.innerHTML = state.gpaCalcRows
    .map((row, idx) => {
      const pts = AUA_GPA_4_SCALE[row.grade];
      const ptsLabel = pts === null || pts === undefined ? "—" : pts.toFixed(1);
      const optionsHtml = gradeKeys
        .map((g) => {
          const gPts = AUA_GPA_4_SCALE[g];
          const suffix = gPts === null ? " (No GPA)" : ` (${gPts.toFixed(1)})`;
          const sel = g === row.grade ? " selected" : "";
          return `<option value="${g}"${sel}>${g}${suffix}</option>`;
        })
        .join("");

      return `
        <div class="gpa-calc-row" data-row-id="${escapeHtml(row.id)}">
          <input type="text" class="input-glass gpa-calc-name-input" value="${escapeHtml(row.name)}"
            placeholder="Course ${idx + 1}" maxlength="120"
            oninput="updateGpaCalculatorRow('${escapeHtml(row.id)}', 'name', this.value)" />
          <input type="number" class="input-glass" value="${Number(row.credits ?? 3)}"
            min="0" max="30" step="0.5" aria-label="Credits"
            oninput="updateGpaCalculatorRow('${escapeHtml(row.id)}', 'credits', this.value)" />
          <select class="input-glass" aria-label="Letter Grade"
            onchange="updateGpaCalculatorRow('${escapeHtml(row.id)}', 'grade', this.value)">
            ${optionsHtml}
          </select>
          <span class="gpa-calc-pts-pill" id="gpaCalcPts_${escapeHtml(row.id)}">${ptsLabel}</span>
          <button type="button" class="gpa-row-del-btn" title="Remove course row"
            onclick="removeGpaCalculatorRow('${escapeHtml(row.id)}')">&times;</button>
        </div>
      `;
    })
    .join("");
}

function updateGpaCalculatorRow(rowId, field, value) {
  const row = (state.gpaCalcRows || []).find((r) => r.id === rowId);
  if (!row) return;
  if (field === "name") {
    row.name = String(value || "").slice(0, 120);
  } else if (field === "credits") {
    const c = parseFloat(value);
    row.credits = Number.isFinite(c) ? Math.max(0, Math.min(30, c)) : 0;
  } else if (field === "grade") {
    if (value in AUA_GPA_4_SCALE) {
      row.grade = value;
      const pill = document.getElementById(`gpaCalcPts_${rowId}`);
      if (pill) {
        const pts = AUA_GPA_4_SCALE[value];
        pill.textContent = pts === null ? "—" : pts.toFixed(1);
      }
    }
  }
  saveGpaCalculatorDraft();
  recalculateGpaHud();
}

function addGpaCalculatorRow() {
  const nextNum = (state.gpaCalcRows?.length || 0) + 1;
  state.gpaCalcRows.push({
    id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: `Course ${nextNum}`,
    credits: 3,
    grade: "A",
  });
  saveGpaCalculatorDraft();
  renderGpaCalculatorRows();
  recalculateGpaHud();
}

function removeGpaCalculatorRow(rowId) {
  if (!state.gpaCalcRows || state.gpaCalcRows.length <= 1) {
    state.gpaCalcRows = [{ id: "r1", name: "Course 1", credits: 3, grade: "A" }];
  } else {
    state.gpaCalcRows = state.gpaCalcRows.filter((r) => r.id !== rowId);
  }
  saveGpaCalculatorDraft();
  renderGpaCalculatorRows();
  recalculateGpaHud();
}

function resetGpaCalculatorRows() {
  state.gpaCalcRows = _defaultGpaCalcRows();
  state.gpaPriorGpa = "";
  state.gpaPriorCredits = "";
  const pGpaEl = document.getElementById("gpaPriorGpaInput");
  const pCrEl = document.getElementById("gpaPriorCreditsInput");
  if (pGpaEl) pGpaEl.value = "";
  if (pCrEl) pCrEl.value = "";
  saveGpaCalculatorDraft();
  renderGpaCalculatorRows();
  recalculateGpaHud();
  showToast("GPA Calculator reset to defaults.");
}

function handlePriorGpaInputsChange() {
  const pGpaEl = document.getElementById("gpaPriorGpaInput");
  const pCrEl = document.getElementById("gpaPriorCreditsInput");
  state.gpaPriorGpa = pGpaEl ? pGpaEl.value : "";
  state.gpaPriorCredits = pCrEl ? pCrEl.value : "";
  saveGpaCalculatorDraft();
  recalculateGpaHud();
}

function _gpaValueToLetter(gpa) {
  if (gpa >= 3.85) return "A";
  if (gpa >= 3.5) return "A-";
  if (gpa >= 3.15) return "B+";
  if (gpa >= 2.85) return "B";
  if (gpa >= 2.5) return "B-";
  if (gpa >= 2.15) return "C+";
  if (gpa >= 1.85) return "C";
  if (gpa >= 1.5) return "C-";
  if (gpa >= 1.15) return "D+";
  if (gpa >= 0.85) return "D";
  if (gpa >= 0.5) return "D-";
  return "F";
}

function recalculateGpaHud() {
  let gpaCredits = 0;
  let totalCredits = 0;
  let qualityPoints = 0;

  for (const row of state.gpaCalcRows || []) {
    const cr = Number(row.credits);
    if (!Number.isFinite(cr) || cr <= 0) continue;
    if (row.grade !== "W" && row.grade !== "NP") {
      totalCredits += cr;
    }
    const pts = AUA_GPA_4_SCALE[row.grade];
    if (pts !== null && pts !== undefined) {
      gpaCredits += cr;
      qualityPoints += cr * pts;
    }
  }

  const semGpa = gpaCredits > 0 ? qualityPoints / gpaCredits : 0.0;
  const semValEl = document.getElementById("gpaSemesterValue");
  const semMetaEl = document.getElementById("gpaSemesterMeta");
  const semOrbEl = document.getElementById("gpaSemesterLetterPill");

  if (semValEl) semValEl.textContent = semGpa.toFixed(2);
  if (semMetaEl) {
    semMetaEl.textContent = `${gpaCredits.toFixed(1).replace(/\.0$/, "")} GPA Credits • ${totalCredits
      .toFixed(1)
      .replace(/\.0$/, "")} Earned Credits`;
  }
  if (semOrbEl) {
    semOrbEl.textContent = gpaCredits > 0 ? _gpaValueToLetter(semGpa) : "—";
  }

  const priorGpaNum = parseFloat(state.gpaPriorGpa);
  const priorCrNum = parseFloat(state.gpaPriorCredits);
  const hasValidPrior =
    Number.isFinite(priorGpaNum) &&
    priorGpaNum >= 0 &&
    priorGpaNum <= 4.0 &&
    Number.isFinite(priorCrNum) &&
    priorCrNum > 0;

  const cumValEl = document.getElementById("gpaCumulativeValue");
  const cumMetaEl = document.getElementById("gpaCumulativeMeta");
  if (hasValidPrior) {
    const combinedCr = priorCrNum + gpaCredits;
    const combinedPts = priorGpaNum * priorCrNum + qualityPoints;
    const cumGpa = combinedCr > 0 ? combinedPts / combinedCr : 0.0;
    if (cumValEl) cumValEl.textContent = cumGpa.toFixed(2);
    if (cumMetaEl) {
      cumMetaEl.textContent = `Combined across ${combinedCr.toFixed(1).replace(/\.0$/, "")} total GPA credits`;
    }
  } else {
    if (cumValEl) cumValEl.textContent = semGpa.toFixed(2);
    if (cumMetaEl) {
      cumMetaEl.textContent = `Enter prior GPA & credits above (currently showing Semester GPA)`;
    }
  }
}

function percentToLetterFromScale(percent, scaleObj) {
  const scale = Object.assign({}, AUA_DEFAULT_PERCENT_SCALE, scaleObj || {});
  const val = Number(percent);
  if (!Number.isFinite(val)) return "A-";
  for (const ltr of ORDERED_PERCENT_LETTERS) {
    const minCut = Number(scale[ltr] ?? AUA_DEFAULT_PERCENT_SCALE[ltr] ?? 0);
    if (val >= minCut - 1e-6) {
      return ltr;
    }
  }
  return "F";
}

async function importGpaCalcFromTrackedCourses() {
  if (!state.user) {
    openAuthModal("login");
    showToast("Sign in to import your saved courses from Course Tracker.", true);
    return;
  }
  if (!state.gpaCoursesLoaded) {
    await loadGpaUserCourses(false);
  }
  if (!state.gpaCourses || state.gpaCourses.length === 0) {
    showToast("You have no saved courses in Course Tracker yet. Add one in the Course Tracker tab!", true);
    switchGpaSubtab("tracker");
    return;
  }

  state.gpaCalcRows = state.gpaCourses.map((c, idx) => {
    const metrics = computeCourseOptimalMetrics(c);
    // Use current normalized standing if at least one assignment has a score, otherwise target_percent
    const refPercent = metrics.gradedWeight > 0 ? metrics.currentStandingPercent : Number(c.target_percent ?? 90);
    const letter = percentToLetterFromScale(refPercent, c.grading_scale);
    return {
      id: `imp_${c.id}_${idx}`,
      name: c.course_name || `Course ${idx + 1}`,
      credits: Number(c.credits ?? 3),
      grade: letter in AUA_GPA_4_SCALE ? letter : "A-",
    };
  });

  saveGpaCalculatorDraft();
  renderGpaCalculatorRows();
  recalculateGpaHud();
  showToast(`Imported ${state.gpaCalcRows.length} course(s) from your Course Tracker!`);
}

/* --------------------------------------------------------------------------
   Sub-View 2: Authenticated Course Tracker & Optimal Grade Engine
   -------------------------------------------------------------------------- */

function isGpaFinalCategory(name, category = "") {
  const combined = `${name || ""} ${category || ""}`.trim().toLowerCase();
  if (!combined) return false;
  return /\bfinal\b/.test(combined);
}

function inferGpaAssignmentCategory(name, explicitCategory = "") {
  const cand = String(explicitCategory || "").trim();
  if (cand) {
    const lowC = cand.toLowerCase();
    if (/\bfinal\b/.test(lowC)) return "Final Exam";
    if (lowC.includes("quiz")) return "Quizzes";
    if (lowC.includes("homework") || lowC === "hw" || lowC === "hws" || lowC.includes("problem set")) return "Homeworks";
    if (lowC.includes("midterm")) return "Midterms";
    if (lowC.includes("lab")) return "Labs";
    return cand.slice(0, 80);
  }

  const raw = String(name || "Assignments").trim();
  const low = raw.toLowerCase();
  if (/\bfinal\b/.test(low)) return "Final Exam";
  if (low.includes("quiz")) return "Quizzes";
  if (low.includes("homework") || /\bhws?\b/.test(low) || low.includes("problem set")) return "Homeworks";
  if (low.includes("midterm")) return "Midterms";
  if (/\blabs?\b/.test(low) || low.includes("laboratory")) return "Labs";
  if (low.includes("project")) return "Projects";
  if (low.includes("paper") || low.includes("essay")) return "Papers & Essays";
  if (low.includes("presentation")) return "Presentations";
  if (low.includes("attendance") || low.includes("participation")) return "Participation";

  let stripped = raw.replace(/\s*\([^)]*\)\s*$/, "").trim();
  stripped = stripped.replace(/\s+(?:#?\d+|[IVX]{1,4})\s*$/i, "").trim();
  if (!stripped) return "Assignments";
  if (stripped.toLowerCase() === "assignment") return "Assignments";
  if (stripped.toLowerCase() === "exam" || stripped.toLowerCase() === "test") return "Exams";
  return stripped.slice(0, 80);
}

function computeCourseCategoryDropState(course) {
  const assignments = Array.isArray(course?.assignments) ? course.assignments : [];
  const categoryOrder = [];
  const categoriesMap = {};

  for (const a of assignments) {
    const cat = inferGpaAssignmentCategory(a.name, a.category);
    a.category = cat;
    if (!categoriesMap[cat]) {
      categoriesMap[cat] = {
        name: cat,
        items: [],
        isFinal: false,
        totalBaseWeight: 0,
        dropLowestCount: 0,
        maxDropsAllowed: 0,
        activeCount: 0,
        droppedCount: 0,
      };
      categoryOrder.push(cat);
    }
    categoriesMap[cat].items.push(a);
  }

  const droppedById = new Set();
  const autoDroppedById = new Set();
  const manualDroppedById = new Set();
  const effectiveWeightById = {};
  const categoryByAssignId = {};

  for (const catName of categoryOrder) {
    const group = categoriesMap[catName];
    const items = group.items;
    group.isFinal = items.some((a) => isGpaFinalCategory(a.name, catName));
    group.totalBaseWeight =
      Math.round(
        items.reduce((acc, a) => acc + Math.max(0, Number(a.weight || 0)), 0) * 100
      ) / 100;

    group.maxDropsAllowed = group.isFinal || items.length <= 1 ? 0 : items.length - 1;
    const rawDropRule = Math.max(
      0,
      ...items.map((a) => parseInt(a.category_drop_lowest ?? a.drop_lowest ?? 0, 10) || 0)
    );
    group.dropLowestCount =
      group.isFinal || items.length <= 1
        ? 0
        : Math.max(0, Math.min(group.maxDropsAllowed, rawDropRule));

    for (const a of items) {
      a.category_drop_lowest = group.dropLowestCount;
      categoryByAssignId[a.id] = catName;
      if (group.isFinal || items.length <= 1) {
        a.is_dropped = false;
        a.drop_mode = null;
      }
    }

    if (!group.isFinal && items.length > 1) {
      // 1. Collect explicit manual drops (capped at items.length - 1 so at least 1 item stays active)
      for (const a of items) {
        if (Boolean(a.is_dropped) && manualDroppedById.size < items.length - 1) {
          const currentCatManualCount = items.filter((x) => manualDroppedById.has(x.id)).length;
          if (currentCatManualCount < items.length - 1) {
            droppedById.add(a.id);
            manualDroppedById.add(a.id);
          } else {
            a.is_dropped = false;
          }
        }
      }

      const catManualDroppedCount = items.filter((x) => manualDroppedById.has(x.id)).length;
      const neededAuto = Math.max(0, group.dropLowestCount - catManualDroppedCount);

      // 2. Automatic lowest-K drops among graded items in this category
      if (neededAuto > 0) {
        const nonManualItems = items.filter((a) => !manualDroppedById.has(a.id));
        const gradedNonManual = nonManualItems.filter((a) => {
          const hasScore = a.score !== null && a.score !== undefined && String(a.score).trim() !== "";
          return hasScore && Number.isFinite(Number(a.score));
        });
        const ungradedNonManual = nonManualItems.filter((a) => {
          const hasScore = a.score !== null && a.score !== undefined && String(a.score).trim() !== "";
          return !hasScore;
        });

        const autoCandidates = gradedNonManual
          .map((a, idx) => ({ item: a, score: Number(a.score), idx }))
          .filter((x) => x.item.drop_mode !== "manual");

        // Keep at least 1 graded item active when ungraded items remain (so early-semester standing isn't zeroed),
        // and always keep at least 1 item active in the category overall.
        const maxAutoCap =
          ungradedNonManual.length > 0
            ? Math.min(neededAuto, Math.max(0, gradedNonManual.length - 1))
            : Math.min(neededAuto, Math.max(0, nonManualItems.length - 1));

        autoCandidates.sort((a, b) => {
          if (a.score !== b.score) return a.score - b.score;
          return b.idx - a.idx;
        });

        for (let i = 0; i < Math.min(maxAutoCap, autoCandidates.length); i++) {
          const pickedId = autoCandidates[i].item.id;
          droppedById.add(pickedId);
          autoDroppedById.add(pickedId);
        }
      }
    }

    // 3. Normalize weights strictly within this category
    const activeItems = items.filter((a) => !droppedById.has(a.id));
    group.activeCount = activeItems.length;
    group.droppedCount = items.length - activeItems.length;

    for (const a of items) {
      if (droppedById.has(a.id)) {
        effectiveWeightById[a.id] = 0.0;
      }
    }

    if (activeItems.length === 1) {
      effectiveWeightById[activeItems[0].id] = group.totalBaseWeight;
    } else if (activeItems.length > 1) {
      const activeBaseSum = activeItems.reduce(
        (acc, a) => acc + Math.max(0, Number(a.weight || 0)),
        0
      );
      if (activeBaseSum > 0) {
        let running = 0;
        for (let i = 0; i < activeItems.length; i++) {
          const item = activeItems[i];
          if (i === activeItems.length - 1) {
            effectiveWeightById[item.id] = Math.max(
              0,
              Math.round((group.totalBaseWeight - running) * 100) / 100
            );
          } else {
            const share =
              Math.round(
                group.totalBaseWeight *
                  (Math.max(0, Number(item.weight || 0)) / activeBaseSum) *
                  100
              ) / 100;
            effectiveWeightById[item.id] = share;
            running = Math.round((running + share) * 100) / 100;
          }
        }
      } else {
        const evenWeights = splitWeightEvenlyClient(group.totalBaseWeight, activeItems.length);
        activeItems.forEach((item, idx) => {
          effectiveWeightById[item.id] = evenWeights[idx];
        });
      }
    }
  }

  return {
    categoryOrder,
    categoriesMap,
    droppedById,
    autoDroppedById,
    manualDroppedById,
    effectiveWeightById,
    categoryByAssignId,
  };
}

function computeCourseOptimalMetrics(course) {
  const assignments = Array.isArray(course?.assignments) ? course.assignments : [];
  const target = Number(course?.target_percent ?? 90);
  const dropState = computeCourseCategoryDropState(course);

  let baseWeightSum = 0;
  let earned = 0;
  let gradedWeight = 0;
  let remainingWeight = 0;

  for (const a of assignments) {
    const nominalW = Math.max(0, Number(a.weight || 0));
    const isExtra = Boolean(a.is_extra_credit);
    if (!isExtra) {
      baseWeightSum += nominalW;
    }

    if (dropState.droppedById.has(a.id)) {
      continue;
    }

    const effW = Math.max(0, Number(dropState.effectiveWeightById[a.id] ?? nominalW));
    const hasScore = a.score !== null && a.score !== undefined && String(a.score).trim() !== "";
    if (hasScore) {
      const s = Number(a.score);
      if (Number.isFinite(s)) {
        earned += (s * effW) / 100.0;
        if (!isExtra) {
          gradedWeight += effW;
        }
      }
    } else if (!isExtra) {
      remainingWeight += effW;
    }
  }

  baseWeightSum = Math.round(baseWeightSum * 100) / 100;
  gradedWeight = Math.round(gradedWeight * 100) / 100;
  remainingWeight = Math.round(remainingWeight * 100) / 100;

  const weightMismatch = Math.abs(baseWeightSum - 100.0) > 0.05;
  const maxPossible = earned + remainingWeight;
  const currentStandingPercent = gradedWeight > 0 ? (earned / gradedWeight) * 100.0 : earned;

  let requiredUniformScore = null;
  let statusKey = "on-track";
  let statusBadgeText = "On Track";
  let verdictTitle = "";
  let verdictSub = "";

  if (remainingWeight > 0) {
    requiredUniformScore = ((target - earned) / remainingWeight) * 100.0;
    if (requiredUniformScore <= 0) {
      statusKey = "secured";
      statusBadgeText = "Secured";
      verdictTitle = `🎯 Target Secured (${earned.toFixed(1)}% locked in)`;
      verdictSub = `You have already reached your ${target.toFixed(1)}% target even with 0% on remaining items.`;
    } else if (requiredUniformScore > 100.0) {
      statusKey = "unreachable";
      statusBadgeText = "Unreachable";
      verdictTitle = `⚠️ Unreachable (Max possible: ${maxPossible.toFixed(1)}%)`;
      verdictSub = `Even with 100% on the remaining ${remainingWeight.toFixed(1)}% weight, the maximum possible score is ${maxPossible.toFixed(1)}%.`;
    } else if (requiredUniformScore <= 85.0) {
      statusKey = "on-track";
      statusBadgeText = `On Track (Need ${requiredUniformScore.toFixed(1)}%)`;
      verdictTitle = `📐 Need ${requiredUniformScore.toFixed(1)}% across remaining ${remainingWeight.toFixed(1)}% weight`;
      verdictSub = `Scoring an average of ${requiredUniformScore.toFixed(1)}% on ungraded items achieves your ${target.toFixed(1)}% target.`;
    } else {
      statusKey = "needs";
      statusBadgeText = `Needs ${requiredUniformScore.toFixed(1)}%`;
      verdictTitle = `🔥 Need ${requiredUniformScore.toFixed(1)}% across remaining ${remainingWeight.toFixed(1)}% weight`;
      verdictSub = `High average needed on remaining assessments to reach your ${target.toFixed(1)}% goal.`;
    }
  } else {
    requiredUniformScore = target - earned <= 0 ? 0 : Infinity;
    if (earned >= target - 1e-6) {
      statusKey = "secured";
      statusBadgeText = "Secured";
      verdictTitle = `🎯 Target Secured! Final Score: ${earned.toFixed(1)}%`;
      verdictSub = `All assignments are graded and your score meets your ${target.toFixed(1)}% target.`;
    } else {
      statusKey = "unreachable";
      statusBadgeText = `Final: ${earned.toFixed(1)}%`;
      verdictTitle = `All items graded — Final Score: ${earned.toFixed(1)}%`;
      verdictSub = `Target was ${target.toFixed(1)}% (short by ${(target - earned).toFixed(1)}%).`;
    }
  }

  return {
    baseWeightSum,
    weightMismatch,
    earned,
    gradedWeight,
    remainingWeight,
    maxPossible,
    currentStandingPercent,
    requiredUniformScore,
    statusKey,
    statusBadgeText,
    verdictTitle,
    verdictSub,
    target,
    dropState,
  };
}

async function loadGpaUserCourses(silent = false) {
  if (!state.user) return;
  try {
    const res = await apiFetch("/api/gpa/courses");
    if (res && res.ok) {
      state.gpaCourses = Array.isArray(res.courses) ? res.courses : [];
      state.gpaCoursesLoaded = true;
      if (
        !state.gpaActiveCourseId ||
        !state.gpaCourses.some((c) => Number(c.id) === Number(state.gpaActiveCourseId))
      ) {
        state.gpaActiveCourseId = state.gpaCourses.length > 0 ? state.gpaCourses[0].id : null;
      }
      renderGpaCourseNodesBar();
      renderActiveGpaCourseEditor();
    }
  } catch (err) {
    if (!silent) {
      showToast(err.message || "Could not load your tracked courses.", true);
    }
  }
}

function getActiveGpaCourse() {
  return (state.gpaCourses || []).find((c) => Number(c.id) === Number(state.gpaActiveCourseId)) || null;
}

function selectGpaCourseNode(courseId) {
  state.gpaActiveCourseId = Number(courseId);
  renderGpaCourseNodesBar();
  renderActiveGpaCourseEditor();
}

function renderGpaCourseNodesBar() {
  const listEl = document.getElementById("gpaCourseNodesList");
  if (!listEl) return;

  if (!state.gpaCourses || state.gpaCourses.length === 0) {
    listEl.innerHTML = `
      <span style="font-size:13px; color:var(--text-secondary);">
        No courses tracked yet — click <b>+ Add Course</b> to upload a syllabus or build manually.
      </span>
    `;
    return;
  }

  listEl.innerHTML = state.gpaCourses
    .map((c) => {
      const isAct = Number(c.id) === Number(state.gpaActiveCourseId);
      const m = computeCourseOptimalMetrics(c);
      return `
        <button type="button" role="tab" aria-selected="${isAct}"
          id="gpaNodeTab_${c.id}"
          class="gpa-course-node-btn${isAct ? " active" : ""}"
          onclick="selectGpaCourseNode(${c.id})">
          <span class="gpa-node-name">${escapeHtml(c.course_name)}</span>
          <span id="gpaNodeStatus_${c.id}" class="gpa-node-status-pill status-${m.statusKey}">
            ${escapeHtml(m.statusBadgeText)}
          </span>
        </button>
      `;
    })
    .join("");
}

function setGpaSyllabusUploaderState(mode = "idle", errorMessage = "") {
  const idleEl = document.getElementById("gpaUploadIdleContent");
  const loadEl = document.getElementById("gpaUploadLoadingContent");
  const errBanner = document.getElementById("gpaSyllabusErrorBanner");
  const errText = document.getElementById("gpaSyllabusErrorText");
  const fileInput = document.getElementById("gpaSyllabusFileInput");

  const setHidden = (el, hide) => {
    if (!el) return;
    el.classList.toggle("hidden", Boolean(hide));
    if (hide) {
      el.setAttribute("hidden", "");
    } else {
      el.removeAttribute("hidden");
    }
  };

  if (mode === "loading") {
    setHidden(idleEl, true);
    setHidden(loadEl, false);
    setHidden(errBanner, true);
  } else if (mode === "error") {
    if (fileInput) fileInput.value = "";
    setHidden(loadEl, true);
    setHidden(idleEl, false);
    if (errText) {
      errText.textContent = errorMessage || "AI could not extract grading percentages from this file.";
    }
    setHidden(errBanner, false);
  } else {
    if (fileInput) fileInput.value = "";
    setHidden(loadEl, true);
    setHidden(errBanner, true);
    setHidden(idleEl, false);
  }
}

function openGpaNewCourseDrawer() {
  const drawer = document.getElementById("gpaNewCourseDrawer");
  setGpaSyllabusUploaderState("idle");
  if (drawer) {
    drawer.classList.remove("hidden");
    drawer.removeAttribute("hidden");
  }
}

function closeGpaNewCourseDrawer() {
  const drawer = document.getElementById("gpaNewCourseDrawer");
  setGpaSyllabusUploaderState("idle");
  if (drawer) {
    drawer.classList.add("hidden");
    drawer.setAttribute("hidden", "");
  }
}

function handleGpaSyllabusDragOver(e) {
  e.preventDefault();
  e.stopPropagation();
  const dz = document.getElementById("gpaSyllabusDropzone");
  if (dz) dz.classList.add("drag-over");
}

function handleGpaSyllabusDragLeave(e) {
  e.preventDefault();
  e.stopPropagation();
  const dz = document.getElementById("gpaSyllabusDropzone");
  if (dz) dz.classList.remove("drag-over");
}

function handleGpaSyllabusDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  const dz = document.getElementById("gpaSyllabusDropzone");
  if (dz) dz.classList.remove("drag-over");
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    uploadAndCreateCourseFromSyllabus(file);
  }
}

function handleGpaSyllabusFileSelect(e) {
  const file = e.target?.files?.[0];
  if (file) {
    uploadAndCreateCourseFromSyllabus(file);
  }
  if (e.target) e.target.value = "";
}

async function uploadAndCreateCourseFromSyllabus(file) {
  if (!state.user) {
    openAuthModal("login");
    return;
  }

  setGpaSyllabusUploaderState("loading");

  const stemName = (file.name || "New Course").replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
  state.gpaLastFailedFilename = stemName || "New Course";

  try {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error("File size exceeds the 5 MB limit for syllabus uploads.");
    }

    const fd = new FormData();
    fd.append("file", file);
    const res = await apiFetch("/api/gpa/parse-syllabus", {
      method: "POST",
      body: fd,
    });

    if (!res || !res.ok || !res.syllabus || !Array.isArray(res.syllabus.assignments) || res.syllabus.assignments.length === 0) {
      const msg = (res && res.error) || "AI could not extract grading percentages from this file.";
      setGpaSyllabusUploaderState("error", msg);
      showToast(msg, true);
      return;
    }

    const syl = res.syllabus;
    const scale = Object.assign({}, AUA_DEFAULT_PERCENT_SCALE, syl.grading_scale || {});
    const defaultTarget = Number(scale["A"] ?? 93);

    const createRes = await apiFetch("/api/gpa/courses", {
      method: "POST",
      body: JSON.stringify({
        course_name: syl.course_name || stemName || "Imported Syllabus Course",
        credits: 3.0,
        target_percent: defaultTarget,
        grading_scale: scale,
        assignments: syl.assignments.map((a, idx) => ({
          id: `a_${idx + 1}`,
          name: a.name,
          category: inferGpaAssignmentCategory(a.name, a.category),
          weight: Number(a.weight || 0),
          score: null,
          is_dropped: Boolean(a.is_dropped),
          category_drop_lowest: Number(a.category_drop_lowest ?? a.drop_lowest ?? 0) || 0,
          is_extra_credit: Boolean(a.is_extra_credit),
        })),
        notes: syl.notes || "",
        syllabus_cache_id: res.syllabus_cache_id || null,
      }),
    });

    if (createRes && createRes.ok && createRes.course) {
      state.gpaCourses.push(createRes.course);
      state.gpaActiveCourseId = createRes.course.id;
      closeGpaNewCourseDrawer();
      renderGpaCourseNodesBar();
      renderActiveGpaCourseEditor();
      showToast(
        res.cached
          ? `⚡ Loaded "${createRes.course.course_name}" from instant syllabus cache!`
          : `✨ Extracted ${createRes.course.assignments.length} grading components for "${createRes.course.course_name}"!`
      );
    } else {
      setGpaSyllabusUploaderState("idle");
    }
  } catch (err) {
    const msg = err.message || "AI could not extract grading percentages from this file.";
    setGpaSyllabusUploaderState("error", msg);
    showToast(msg, true);
  }
}

function _defaultStarterAssignments() {
  return [
    { id: "a_1", name: "Quiz 1", category: "Quizzes", weight: 7.5, score: null, is_dropped: false, category_drop_lowest: 0, is_extra_credit: false },
    { id: "a_2", name: "Quiz 2", category: "Quizzes", weight: 7.5, score: null, is_dropped: false, category_drop_lowest: 0, is_extra_credit: false },
    { id: "a_3", name: "Homework 1", category: "Homeworks", weight: 7.5, score: null, is_dropped: false, category_drop_lowest: 0, is_extra_credit: false },
    { id: "a_4", name: "Homework 2", category: "Homeworks", weight: 7.5, score: null, is_dropped: false, category_drop_lowest: 0, is_extra_credit: false },
    { id: "a_5", name: "Midterm Exam", category: "Midterms", weight: 30, score: null, is_dropped: false, category_drop_lowest: 0, is_extra_credit: false },
    { id: "a_6", name: "Final Exam", category: "Final Exam", weight: 40, score: null, is_dropped: false, category_drop_lowest: 0, is_extra_credit: false },
  ];
}

async function createManualGpaCourse(prefillName = "") {
  if (!state.user) {
    openAuthModal("login");
    return;
  }
  const nameEl = document.getElementById("gpaNewManualName");
  const crEl = document.getElementById("gpaNewManualCredits");
  const tgtEl = document.getElementById("gpaNewManualTarget");

  const courseName =
    (prefillName || (nameEl ? nameEl.value : "") || "").trim() ||
    `Course ${(state.gpaCourses?.length || 0) + 1}`;
  const credits = crEl ? parseFloat(crEl.value) || 3.0 : 3.0;
  const targetPercent = tgtEl ? parseFloat(tgtEl.value) || 93.0 : 93.0;

  try {
    const res = await apiFetch("/api/gpa/courses", {
      method: "POST",
      body: JSON.stringify({
        course_name: courseName,
        credits,
        target_percent: targetPercent,
        grading_scale: AUA_DEFAULT_PERCENT_SCALE,
        assignments: _defaultStarterAssignments(),
        notes: "",
      }),
    });
    if (res && res.ok && res.course) {
      state.gpaCourses.push(res.course);
      state.gpaActiveCourseId = res.course.id;
      if (nameEl) nameEl.value = "";
      closeGpaNewCourseDrawer();
      renderGpaCourseNodesBar();
      renderActiveGpaCourseEditor();
      showToast(`Created "${res.course.course_name}" — customize your assignments below.`);
    }
  } catch (err) {
    showToast(err.message || "Failed to create course.", true);
  }
}

function createManualGpaCourseFromError() {
  setGpaSyllabusUploaderState("idle");
  const nameEl = document.getElementById("gpaNewManualName");
  if (nameEl) {
    if (!nameEl.value.trim() && state.gpaLastFailedFilename) {
      nameEl.value = state.gpaLastFailedFilename;
    }
    nameEl.focus();
    nameEl.select();
    return;
  }
  createManualGpaCourse(state.gpaLastFailedFilename || "Manual Course");
}

function _buildBlankScoreHintInfo(metrics, isExtraCredit, isDropped = false) {
  if (isDropped) {
    return {
      placeholder: "Dropped (0% weight)",
      badgeText: "Dropped",
      badgeClass: "hint-dropped",
    };
  }
  if (isExtraCredit) {
    return {
      placeholder: "Bonus % (optional)",
      badgeText: "Extra Credit",
      badgeClass: "hint-need",
    };
  }
  const req = metrics.requiredUniformScore;
  if (req === null || req === undefined) {
    return { placeholder: "Ungraded", badgeText: "", badgeClass: "" };
  }
  if (req <= 0) {
    return {
      placeholder: "Target Secured (0% needed)",
      badgeText: "Target Secured",
      badgeClass: "hint-secured",
    };
  }
  if (req > 100) {
    return {
      placeholder: `Unreachable (Max: ${metrics.maxPossible.toFixed(1)}%)`,
      badgeText: `Need ${req.toFixed(1)}%`,
      badgeClass: "hint-unreachable",
    };
  }
  return {
    placeholder: `Need ${req.toFixed(1)}%`,
    badgeText: `Need ${req.toFixed(1)}%`,
    badgeClass: "hint-need",
  };
}

function buildGpaAssignmentRowHtml(a, group, dropState, metrics) {
  const isDropped = dropState.droppedById.has(a.id);
  const isAutoDropped = dropState.autoDroppedById.has(a.id);
  const effWeight = Number(dropState.effectiveWeightById[a.id] ?? a.weight ?? 0);
  const baseWeight = Number(a.weight ?? 0);
  const weightChanged = !isDropped && Math.abs(effWeight - baseWeight) > 0.01;
  const hasScore = a.score !== null && a.score !== undefined && String(a.score).trim() !== "";
  const scoreVal = hasScore ? Number(a.score) : "";
  const hint = _buildBlankScoreHintInfo(metrics, Boolean(a.is_extra_credit), isDropped);
  const showHintBadge = (!hasScore || isDropped) && hint.badgeText;

  let weightMetaHtml = "";
  if (isDropped) {
    weightMetaHtml = `<span id="gpaEffWeightBadge_${escapeHtml(a.id)}" class="gpa-eff-weight-pill is-zero" title="Excluded from "${escapeHtml(group.name)}" — its ${baseWeight}% share is normalized across the remaining items in ${escapeHtml(group.name)}">→ 0%</span>`;
  } else if (weightChanged) {
    weightMetaHtml = `<span id="gpaEffWeightBadge_${escapeHtml(a.id)}" class="gpa-eff-weight-pill is-boosted" title="Normalized from ${baseWeight}% to ${effWeight.toFixed(2)}% within ${escapeHtml(group.name)}">→ ${effWeight.toFixed(2)}%</span>`;
  } else {
    weightMetaHtml = `<span id="gpaEffWeightBadge_${escapeHtml(a.id)}" class="gpa-eff-weight-pill hidden"></span>`;
  }

  let dropCellHtml = "";
  if (group.isFinal) {
    dropCellHtml = `
      <span class="gpa-drop-locked-pill" title="Final exams cannot be dropped">
        🔒 Final
      </span>
    `;
  } else if (group.items.length <= 1) {
    dropCellHtml = `
      <span class="gpa-drop-locked-pill" title="Click ÷ Split or + Item in this category to add items before dropping">
        1 item
      </span>
    `;
  } else {
    const dropLabelText = isDropped ? (isAutoDropped ? "Auto" : "Dropped") : "Drop";
    const dropTitle = isDropped
      ? isAutoDropped
        ? `Auto-dropped as one of the lowest scores in ${group.name}. Uncheck to keep this score.`
        : `Manually dropped — weight normalized across remaining items in ${group.name}.`
      : `Drop this item and normalize its ${baseWeight}% weight across remaining ${group.name}`;
    dropCellHtml = `
      <label id="gpaDropLabel_${escapeHtml(a.id)}" class="gpa-assign-drop-label${isDropped ? " is-dropped" : ""}" title="${escapeHtml(dropTitle)}">
        <input type="checkbox" id="gpaDropCheck_${escapeHtml(a.id)}" ${isDropped ? "checked" : ""}
          onchange="handleGpaAssignmentDropToggle('${escapeHtml(a.id)}', this.checked)" />
        <span id="gpaDropText_${escapeHtml(a.id)}">${escapeHtml(dropLabelText)}</span>
      </label>
    `;
  }

  return `
    <div class="gpa-assignment-row${isDropped ? " is-dropped-row" : ""}" id="gpaAssignRow_${escapeHtml(a.id)}" data-assign-id="${escapeHtml(a.id)}">
      <div class="gpa-name-cell-wrap">
        <input type="text" class="input-glass gpa-assign-name-input" value="${escapeHtml(a.name)}"
          placeholder="Assignment name" maxlength="140"
          oninput="handleGpaAssignmentEdit('${escapeHtml(a.id)}', 'name', this.value)" />
      </div>
      <div class="gpa-weight-cell-wrap">
        <span class="gpa-mobile-field-lbl">Weight (%)</span>
        <div class="gpa-weight-input-box">
          <input type="number" class="input-glass gpa-assign-weight-input" value="${baseWeight}"
            min="0" max="200" step="0.01" placeholder="Weight %" aria-label="Base weight percent"
            oninput="handleGpaAssignmentEdit('${escapeHtml(a.id)}', 'weight', this.value)" />
          ${weightMetaHtml}
        </div>
      </div>
      <div class="gpa-score-cell-wrap">
        <span class="gpa-mobile-field-lbl">Earned Score (%)</span>
        <div class="gpa-score-input-box">
          <input type="number" class="input-glass gpa-assign-score-input"
            data-score-for="${escapeHtml(a.id)}"
            value="${scoreVal}" min="0" max="200" step="0.1"
            placeholder="${escapeHtml(hint.placeholder)}" aria-label="Earned score percent"
            oninput="handleGpaAssignmentEdit('${escapeHtml(a.id)}', 'score', this.value)" />
          <span id="gpaHintBadge_${escapeHtml(a.id)}"
            class="gpa-req-hint-badge ${hint.badgeClass}${showHintBadge ? "" : " hidden"}">
            ${escapeHtml(hint.badgeText)}
          </span>
        </div>
      </div>
      <div class="gpa-drop-cell-wrap">
        <span class="gpa-mobile-field-lbl">Drop Status</span>
        ${dropCellHtml}
      </div>
      <div class="gpa-row-actions-cell">
        <button type="button" class="gpa-row-split-btn" title="Split into N equal items in this category (e.g. Quiz 1..4)"
          onclick="toggleGpaRowSplitInline('${escapeHtml(a.id)}')">÷</button>
        <button type="button" class="gpa-row-del-btn" title="Delete assignment row"
          onclick="removeGpaAssignmentRow('${escapeHtml(a.id)}')">&times;</button>
      </div>
      <div id="gpaSplitBar_${escapeHtml(a.id)}" class="gpa-inline-split-bar hidden" hidden>
        <span class="gpa-split-bar-label">Split <b>${escapeHtml(a.name)}</b> (${baseWeight}%) into category items:</span>
        <div class="gpa-split-bar-controls">
          <label style="font-size:11.5px; color:var(--text-secondary);">Items:</label>
          <input type="number" id="gpaSplitCount_${escapeHtml(a.id)}" class="input-glass gpa-split-count-input"
            value="4" min="2" max="25" step="1" aria-label="Number of items to split into" />
          ${!group.isFinal ? `
            <label style="font-size:11.5px; color:var(--text-secondary);">Drops:</label>
            <input type="number" id="gpaSplitDrops_${escapeHtml(a.id)}" class="input-glass gpa-split-count-input"
              value="${group.dropLowestCount || 0}" min="0" max="24" step="1" aria-label="Number of lowest items to drop" />
          ` : ""}
          <button type="button" class="btn-illuminated btn-sm"
            onclick="confirmGpaAssignmentSplit('${escapeHtml(a.id)}')">
            Split Items
          </button>
          <button type="button" class="btn-glass btn-sm"
            onclick="toggleGpaRowSplitInline('${escapeHtml(a.id)}', false)">
            Cancel
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderActiveGpaCourseEditor() {
  const container = document.getElementById("gpaActiveCourseEditor");
  if (!container) return;

  const course = getActiveGpaCourse();
  if (!course) {
    openGpaNewCourseDrawer();
    container.innerHTML = "";
    return;
  }

  const metrics = computeCourseOptimalMetrics(course);
  const dropState = metrics.dropState;
  const scale = Object.assign({}, AUA_DEFAULT_PERCENT_SCALE, course.grading_scale || {});
  const currentTargetLetter = percentToLetterFromScale(course.target_percent, scale);

  const letterOptionsHtml = ORDERED_PERCENT_LETTERS.filter((l) => l !== "F")
    .map((ltr) => {
      const cut = Number(scale[ltr] ?? AUA_DEFAULT_PERCENT_SCALE[ltr] ?? 0);
      const sel = ltr === currentTargetLetter ? " selected" : "";
      return `<option value="${ltr}"${sel}>${ltr} (${cut}%+)</option>`;
    })
    .join("");

  const scaleInputsHtml = ORDERED_PERCENT_LETTERS.filter((l) => l !== "F")
    .map((ltr) => {
      const val = Number(scale[ltr] ?? AUA_DEFAULT_PERCENT_SCALE[ltr] ?? 0);
      return `
        <div>
          <label class="field-label" style="font-size:11px;">${ltr} Min %</label>
          <input type="number" class="input-glass" style="padding:7px 9px; font-size:12.5px;"
            value="${val}" min="0" max="105" step="0.5"
            oninput="handleGpaScaleCutoffChange('${ltr}', this.value)" />
        </div>
      `;
    })
    .join("");

  const categoriesHtml = dropState.categoryOrder
    .map((catName) => {
      const group = dropState.categoriesMap[catName];
      const safeCatAttr = encodeJsAttr(catName);
      const catIcon = group.isFinal ? "🎓" : "📁";

      let dropPolicyRightHtml = "";
      if (group.isFinal) {
        dropPolicyRightHtml = `
          <span class="gpa-cat-policy-pill is-locked" title="Final exams and final assessments cannot be dropped">
            🔒 Final Assessment (No drops)
          </span>
        `;
      } else if (group.items.length <= 1) {
        dropPolicyRightHtml = `
          <span class="gpa-cat-policy-pill">
            1 item &bull; Split (÷) or + Item to enable drops
          </span>
        `;
      } else {
        const dropOptions = [];
        for (let k = 0; k <= group.maxDropsAllowed; k++) {
          const sel = k === group.dropLowestCount ? " selected" : "";
          const lbl =
            k === 0
              ? "0 drops (All count)"
              : k === 1
                ? `1 drop (Lowest 1 of ${group.items.length})`
                : `${k} drops (Lowest ${k} of ${group.items.length})`;
          dropOptions.push(`<option value="${k}"${sel}>${lbl}</option>`);
        }

        const activeSummary =
          group.droppedCount > 0
            ? `<span class="gpa-cat-active-summary" id="gpaCatSummary_${safeCatAttr}">🗑️ ${group.droppedCount} dropped &bull; ${group.activeCount} active (${(group.totalBaseWeight / Math.max(1, group.activeCount)).toFixed(2)}% each)</span>`
            : group.dropLowestCount > 0
              ? `<span class="gpa-cat-active-summary" id="gpaCatSummary_${safeCatAttr}">Auto-drops lowest ${group.dropLowestCount} as scores are entered</span>`
              : `<span class="gpa-cat-active-summary" id="gpaCatSummary_${safeCatAttr}">${group.items.length} items</span>`;

        dropPolicyRightHtml = `
          ${activeSummary}
          <label class="gpa-cat-drop-select-wrap" title="How many lowest scores in ${escapeHtml(catName)} are automatically dropped">
            <span>🗑️ Drops:</span>
            <select class="input-glass gpa-cat-drop-select"
              onchange="handleGpaCategoryDropCountChange(decodeURIComponent('${safeCatAttr}'), this.value)">
              ${dropOptions.join("")}
            </select>
          </label>
        `;
      }

      const rowsHtml = group.items
        .map((a) => buildGpaAssignmentRowHtml(a, group, dropState, metrics))
        .join("");

      const singularItemName = singularizeGpaItemName(catName);
      const footerAddBtnHtml = !group.isFinal
        ? `
          <button type="button" class="gpa-category-footer-add-btn"
            onclick="addGpaItemToCategory(decodeURIComponent('${safeCatAttr}'))">
            <span class="gpa-cat-footer-plus">＋</span>
            <span>Add Another ${escapeHtml(singularItemName)} to ${escapeHtml(catName)}</span>
            <span class="gpa-cat-footer-sub">Auto-balances ${group.totalBaseWeight.toFixed(1)}% weight across ${group.items.length + 1} items</span>
          </button>
        `
        : "";

      return `
        <div class="gpa-category-block" data-category-name="${escapeHtml(catName)}">
          <div class="gpa-category-header">
            <div class="gpa-category-header-left">
              <span class="gpa-category-title">${catIcon} ${escapeHtml(catName)}</span>
              <span class="gpa-category-weight-badge">${group.totalBaseWeight.toFixed(1)}% total</span>
            </div>
            <div class="gpa-category-header-right">
              ${dropPolicyRightHtml}
            </div>
          </div>
          <div class="gpa-category-rows">
            ${rowsHtml}
          </div>
          ${footerAddBtnHtml}
        </div>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="glass-panel gpa-course-editor-card">
      <!-- Top Course Configuration Row -->
      <div class="gpa-course-top-grid">
        <div>
          <label class="field-label" for="gpaActiveCourseName">Course Name</label>
          <input type="text" id="gpaActiveCourseName" class="input-glass" maxlength="160"
            value="${escapeHtml(course.course_name)}"
            oninput="handleGpaCourseMetaEdit('course_name', this.value)" />
        </div>
        <div>
          <label class="field-label" for="gpaActiveCourseCredits">Credits</label>
          <input type="number" id="gpaActiveCourseCredits" class="input-glass" min="0" max="30" step="0.5"
            value="${Number(course.credits ?? 3)}"
            oninput="handleGpaCourseMetaEdit('credits', this.value)" />
        </div>
        <div>
          <label class="field-label" for="gpaActiveTargetLetter">Target Letter</label>
          <select id="gpaActiveTargetLetter" class="input-glass"
            onchange="handleGpaTargetLetterChange(this.value)">
            ${letterOptionsHtml}
          </select>
        </div>
        <div>
          <label class="field-label" for="gpaActiveTargetPercent">Target (%)</label>
          <input type="number" id="gpaActiveTargetPercent" class="input-glass" min="0" max="120" step="0.5"
            value="${Number(course.target_percent ?? 90)}"
            oninput="handleGpaTargetPercentChange(this.value)" />
        </div>
        <div class="gpa-course-meta-actions">
          <span id="gpaSaveStatusPill" class="gpa-save-status-pill saved">Saved ✓</span>
          <button type="button" class="btn-glass btn-sm" onclick="saveActiveGpaCourseNow()" title="Save changes now">
            💾 Save
          </button>
          <button type="button" class="btn-glass btn-sm" onclick="toggleGpaScaleEditor()">
            ⚙️ Scale
          </button>
          <button type="button" class="btn-glass btn-sm" style="border-color:rgba(239,68,68,0.4); color:#fca5a5;"
            onclick="deleteActiveGpaCourse()">
            🗑️ Delete
          </button>
        </div>
      </div>

      <!-- Collapsible Custom Grading Scale Cutoffs -->
      <div id="gpaScaleEditorBox" class="${state.gpaScaleEditorOpen ? "" : "hidden"}" style="margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <span style="font-size:12.5px; font-weight:700; color:var(--text-ice);">
            Letter Grade Minimum % Cutoffs (Customizable per Syllabus)
          </span>
          <button type="button" class="btn-glass btn-sm" onclick="resetActiveCourseGradingScale()">
            Reset to AUA Default
          </button>
        </div>
        <div class="gpa-scale-grid">
          ${scaleInputsHtml}
        </div>
      </div>

      <!-- Non-100% Weight Warning & 1-Click Normalize Banner -->
      <div id="gpaWeightWarningBanner" class="gpa-weight-warning-bar${metrics.weightMismatch ? "" : " hidden"}" role="alert">
        <div>
          ⚠️ <strong>Weight Sum Notice:</strong> Total category weights currently sum to
          <strong id="gpaWeightSumValue">${metrics.baseWeightSum.toFixed(1)}%</strong> (expected <code>100%</code>).
        </div>
        <button type="button" class="btn-illuminated btn-sm" onclick="normalizeActiveCourseWeights()">
          ⚡ Normalize to 100%
        </button>
      </div>

      <!-- Real-Time Optimal Grade Engine Summary Tiles -->
      <div class="gpa-optimal-banner">
        <div class="gpa-metric-tile">
          <div class="gpa-metric-label">Earned Toward Final</div>
          <div id="gpaMetricEarnedVal" class="gpa-metric-val">${metrics.earned.toFixed(1)}%</div>
          <div id="gpaMetricEarnedSub" class="gpa-metric-sub">
            ${metrics.gradedWeight > 0
              ? `Standing: ${metrics.currentStandingPercent.toFixed(1)}% across ${metrics.gradedWeight.toFixed(1)}% graded`
              : "No graded assignments entered yet"}
          </div>
        </div>
        <div class="gpa-metric-tile">
          <div class="gpa-metric-label">Remaining Weight</div>
          <div id="gpaMetricRemVal" class="gpa-metric-val">${metrics.remainingWeight.toFixed(1)}%</div>
          <div id="gpaMetricRemSub" class="gpa-metric-sub">
            Max possible final: ${metrics.maxPossible.toFixed(1)}%
          </div>
        </div>
        <div class="gpa-metric-tile gpa-metric-tile-verdict">
          <div class="gpa-metric-label">Optimal Grade Engine Verdict</div>
          <div id="gpaMetricVerdictTitle" class="gpa-metric-val" style="font-size:17px;">
            ${escapeHtml(metrics.verdictTitle)}
          </div>
          <div id="gpaMetricVerdictSub" class="gpa-metric-sub">
            ${escapeHtml(metrics.verdictSub)}
          </div>
        </div>
      </div>

      <!-- Interactive Assignments Table -->
      <div class="gpa-assignments-head" aria-hidden="true">
        <span>Assignment / Component</span>
        <span>Weight (%)</span>
        <span>Earned Score (%) &bull; Optimal Hint</span>
        <span>Dropped</span>
        <span></span>
      </div>

      <div id="gpaAssignmentsListContainer">
        ${categoriesHtml}
      </div>

      <!-- Inline New Category Creator Drawer -->
      <div id="gpaNewCategoryBar" class="gpa-inline-split-bar hidden" hidden style="margin-top:12px;">
        <span class="gpa-split-bar-label">📁 <b>Add Category Group</b> (e.g. Quizzes, Homeworks, Labs, Midterms):</span>
        <div class="gpa-split-bar-controls" style="flex-wrap:wrap;">
          <input type="text" id="gpaNewCatName" class="input-glass" style="width:140px; padding:6px 10px;"
            placeholder="e.g. Quizzes" value="Quizzes" />
          <label style="font-size:11.5px; color:var(--text-secondary);">Total %:</label>
          <input type="number" id="gpaNewCatWeight" class="input-glass gpa-split-count-input"
            value="15" min="1" max="100" step="0.5" />
          <label style="font-size:11.5px; color:var(--text-secondary);">Items:</label>
          <input type="number" id="gpaNewCatCount" class="input-glass gpa-split-count-input"
            value="4" min="1" max="25" step="1" />
          <label style="font-size:11.5px; color:var(--text-secondary);">Drops:</label>
          <input type="number" id="gpaNewCatDrops" class="input-glass gpa-split-count-input"
            value="1" min="0" max="24" step="1" />
          <button type="button" class="btn-illuminated btn-sm" onclick="confirmAddGpaCategoryGroup()">
            Create Category
          </button>
          <button type="button" class="btn-glass btn-sm" onclick="toggleAddGpaCategoryBar(false)">
            Cancel
          </button>
        </div>
      </div>

      <div style="margin-top:14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn-illuminated btn-sm" onclick="addGpaAssignmentRow()">
            + Add Assignment
          </button>
          <button type="button" class="btn-glass btn-sm" onclick="toggleAddGpaCategoryBar()">
            📁 + Add Category with Drops
          </button>
        </div>
        <span style="font-size:12px; color:var(--text-secondary);">
          When an item is <b>Dropped</b>, its weight normalizes strictly within its category (Final Exam cannot be dropped).
        </span>
      </div>

      <!-- Course Notes / Special Policies (auto-growing, easy to read) -->
      <div class="gpa-notes-card">
        <div class="gpa-notes-head">
          <label class="gpa-notes-title" for="gpaActiveCourseNotes">
            <span class="gpa-notes-icon">📝</span>
            <span>Syllabus Notes &amp; Policies</span>
          </label>
          <span id="gpaNotesCounter" class="gpa-notes-counter">${(course.notes || "").length} / 1000</span>
        </div>
        <textarea id="gpaActiveCourseNotes" class="textarea-glass gpa-notes-textarea" maxlength="1000" rows="3"
          placeholder="e.g. Lowest quiz is dropped; make-up exams only with medical evidence; minimum 60% on final to pass"
          oninput="handleGpaCourseMetaEdit('notes', this.value); autosizeGpaNotes(this)">${escapeHtml(course.notes || "")}</textarea>
        <div class="gpa-notes-hint">Auto-extracted from your syllabus. Edit freely — saved automatically.</div>
      </div>
    </div>
  `;
  autosizeGpaNotes(document.getElementById("gpaActiveCourseNotes"));
}

function autosizeGpaNotes(el) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight + 2, 360)}px`;
  const counter = document.getElementById("gpaNotesCounter");
  if (counter) counter.textContent = `${el.value.length} / 1000`;
}

function refreshOptimalMetricsInPlace(course) {
  if (!course) return;
  const metrics = computeCourseOptimalMetrics(course);
  const dropState = metrics.dropState;

  // 1. Update node tab status pill & name
  const nodeTab = document.getElementById(`gpaNodeTab_${course.id}`);
  if (nodeTab) {
    const nameEl = nodeTab.querySelector(".gpa-node-name");
    if (nameEl) nameEl.textContent = course.course_name;
  }
  const nodePill = document.getElementById(`gpaNodeStatus_${course.id}`);
  if (nodePill) {
    nodePill.className = `gpa-node-status-pill status-${metrics.statusKey}`;
    nodePill.textContent = metrics.statusBadgeText;
  }

  // 2. Weight warning banner
  const warnBanner = document.getElementById("gpaWeightWarningBanner");
  const warnSum = document.getElementById("gpaWeightSumValue");
  if (warnBanner) warnBanner.classList.toggle("hidden", !metrics.weightMismatch);
  if (warnSum) warnSum.textContent = `${metrics.baseWeightSum.toFixed(1)}%`;

  // 3. Summary HUD tiles
  const earnedVal = document.getElementById("gpaMetricEarnedVal");
  const earnedSub = document.getElementById("gpaMetricEarnedSub");
  const remVal = document.getElementById("gpaMetricRemVal");
  const remSub = document.getElementById("gpaMetricRemSub");
  const vTitle = document.getElementById("gpaMetricVerdictTitle");
  const vSub = document.getElementById("gpaMetricVerdictSub");

  if (earnedVal) earnedVal.textContent = `${metrics.earned.toFixed(1)}%`;
  if (earnedSub) {
    earnedSub.textContent =
      metrics.gradedWeight > 0
        ? `Standing: ${metrics.currentStandingPercent.toFixed(1)}% across ${metrics.gradedWeight.toFixed(1)}% graded`
        : "No graded assignments entered yet";
  }
  if (remVal) remVal.textContent = `${metrics.remainingWeight.toFixed(1)}%`;
  if (remSub) remSub.textContent = `Max possible final: ${metrics.maxPossible.toFixed(1)}%`;
  if (vTitle) vTitle.textContent = metrics.verdictTitle;
  if (vSub) vSub.textContent = metrics.verdictSub;

  // 4. Update category headers live
  for (const catName of dropState.categoryOrder) {
    const group = dropState.categoriesMap[catName];
    const safeCatAttr = encodeJsAttr(catName);
    const sumEl = document.getElementById(`gpaCatSummary_${safeCatAttr}`);
    if (sumEl) {
      if (group.droppedCount > 0) {
        sumEl.textContent = `🗑️ ${group.droppedCount} dropped • ${group.activeCount} active (${(group.totalBaseWeight / Math.max(1, group.activeCount)).toFixed(2)}% each)`;
      } else if (group.dropLowestCount > 0) {
        sumEl.textContent = `Auto-drops lowest ${group.dropLowestCount} as scores are entered`;
      } else {
        sumEl.textContent = `${group.items.length} items`;
      }
    }
  }

  // 5. Update blank score placeholders, hint badges, normalized weights & auto-drop checkboxes without losing focus
  for (const a of course.assignments || []) {
    const isDropped = dropState.droppedById.has(a.id);
    const isAutoDropped = dropState.autoDroppedById.has(a.id);
    const effWeight = Number(dropState.effectiveWeightById[a.id] ?? a.weight ?? 0);
    const baseWeight = Number(a.weight ?? 0);
    const weightChanged = !isDropped && Math.abs(effWeight - baseWeight) > 0.01;
    const hasScore = a.score !== null && a.score !== undefined && String(a.score).trim() !== "";
    const hint = _buildBlankScoreHintInfo(metrics, Boolean(a.is_extra_credit), isDropped);

    const rowEl = document.getElementById(`gpaAssignRow_${a.id}`);
    if (rowEl) {
      rowEl.classList.toggle("is-dropped-row", isDropped);
    }

    const effBadge = document.getElementById(`gpaEffWeightBadge_${a.id}`);
    if (effBadge) {
      if (isDropped) {
        effBadge.className = "gpa-eff-weight-pill is-zero";
        effBadge.textContent = "→ 0%";
      } else if (weightChanged) {
        effBadge.className = "gpa-eff-weight-pill is-boosted";
        effBadge.textContent = `→ ${effWeight.toFixed(2)}%`;
      } else {
        effBadge.className = "gpa-eff-weight-pill hidden";
        effBadge.textContent = "";
      }
    }

    const dropCheck = document.getElementById(`gpaDropCheck_${a.id}`);
    if (dropCheck) {
      dropCheck.checked = isDropped;
    }
    const dropLbl = document.getElementById(`gpaDropLabel_${a.id}`);
    if (dropLbl) {
      dropLbl.classList.toggle("is-dropped", isDropped);
    }
    const dropTxt = document.getElementById(`gpaDropText_${a.id}`);
    if (dropTxt) {
      dropTxt.textContent = isDropped ? (isAutoDropped ? "Auto" : "Dropped") : "Drop";
    }

    const inputEl = document.querySelector(`.gpa-assign-score-input[data-score-for="${CSS.escape(a.id)}"]`);
    if (inputEl) {
      inputEl.placeholder = hint.placeholder;
    }
    const badgeEl = document.getElementById(`gpaHintBadge_${a.id}`);
    if (badgeEl) {
      if ((!hasScore || isDropped) && hint.badgeText) {
        badgeEl.className = `gpa-req-hint-badge ${hint.badgeClass}`;
        badgeEl.textContent = hint.badgeText;
      } else {
        badgeEl.className = "gpa-req-hint-badge hidden";
      }
    }
  }
}

function setGpaSaveStatusIndicator(status) {
  state.gpaSaveStatus = status;
  const pill = document.getElementById("gpaSaveStatusPill");
  if (!pill) return;
  pill.classList.remove("saved", "saving");
  if (status === "saved") {
    pill.classList.add("saved");
    pill.textContent = "Saved ✓";
  } else if (status === "saving") {
    pill.classList.add("saving");
    pill.textContent = "Saving...";
  } else {
    pill.textContent = "Unsaved...";
  }
}

function scheduleGpaCourseAutoSave(courseId) {
  setGpaSaveStatusIndicator("unsaved");
  if (state.gpaSaveTimers[courseId]) {
    clearTimeout(state.gpaSaveTimers[courseId]);
  }
  state.gpaSaveTimers[courseId] = setTimeout(() => {
    persistGpaCourseToBackend(courseId, true);
  }, 800);
}

async function persistGpaCourseToBackend(courseId, silent = true) {
  const course = (state.gpaCourses || []).find((c) => Number(c.id) === Number(courseId));
  if (!course || !state.user) return;
  if (state.gpaSaveTimers[courseId]) {
    clearTimeout(state.gpaSaveTimers[courseId]);
    delete state.gpaSaveTimers[courseId];
  }
  setGpaSaveStatusIndicator("saving");
  try {
    const res = await apiFetch(`/api/gpa/courses/${course.id}`, {
      method: "PUT",
      body: JSON.stringify({
        course_name: course.course_name,
        credits: course.credits,
        target_percent: course.target_percent,
        grading_scale: course.grading_scale,
        assignments: course.assignments,
        notes: course.notes,
      }),
    });
    if (res && res.ok && res.course) {
      setGpaSaveStatusIndicator("saved");
      if (!silent) {
        showToast("Course changes saved!");
      }
    }
  } catch (err) {
    setGpaSaveStatusIndicator("unsaved");
    if (!silent) {
      showToast(err.message || "Failed to save course changes.", true);
    }
  }
}

function saveActiveGpaCourseNow() {
  const course = getActiveGpaCourse();
  if (course) {
    persistGpaCourseToBackend(course.id, false);
  }
}

function handleGpaCourseMetaEdit(field, value) {
  const course = getActiveGpaCourse();
  if (!course) return;
  if (field === "course_name") {
    course.course_name = String(value || "").slice(0, 160) || "Untitled Course";
  } else if (field === "credits") {
    const cr = parseFloat(value);
    course.credits = Number.isFinite(cr) ? Math.max(0, Math.min(30, cr)) : 3.0;
  } else if (field === "notes") {
    course.notes = String(value || "").slice(0, 1000);
  }
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
}

function handleGpaTargetLetterChange(letter) {
  const course = getActiveGpaCourse();
  if (!course) return;
  const scale = Object.assign({}, AUA_DEFAULT_PERCENT_SCALE, course.grading_scale || {});
  const minPct = Number(scale[letter] ?? AUA_DEFAULT_PERCENT_SCALE[letter] ?? 90);
  course.target_percent = minPct;
  const pctInput = document.getElementById("gpaActiveTargetPercent");
  if (pctInput) pctInput.value = minPct;
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
}

function handleGpaTargetPercentChange(rawVal) {
  const course = getActiveGpaCourse();
  if (!course) return;
  const pct = parseFloat(rawVal);
  course.target_percent = Number.isFinite(pct) ? Math.max(0, Math.min(120, pct)) : 0;
  const letterSelect = document.getElementById("gpaActiveTargetLetter");
  if (letterSelect) {
    const matched = percentToLetterFromScale(course.target_percent, course.grading_scale);
    if (matched !== "F") letterSelect.value = matched;
  }
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
}

function handleGpaAssignmentEdit(assignId, field, rawVal) {
  const course = getActiveGpaCourse();
  if (!course) return;
  const item = (course.assignments || []).find((a) => a.id === assignId);
  if (!item) return;

  if (field === "name") {
    item.name = String(rawVal || "").slice(0, 140);
    if (isGpaFinalCategory(item.name, item.category)) {
      item.category = "Final Exam";
      item.is_dropped = false;
      item.drop_mode = null;
      item.category_drop_lowest = 0;
    }
  } else if (field === "weight") {
    const w = parseFloat(rawVal);
    item.weight = Number.isFinite(w) ? Math.max(0, Math.min(200, w)) : 0;
  } else if (field === "score") {
    if (rawVal === null || rawVal === undefined || String(rawVal).trim() === "") {
      item.score = null;
    } else {
      const s = parseFloat(rawVal);
      item.score = Number.isFinite(s) ? Math.max(0, Math.min(200, s)) : null;
    }
  } else if (field === "is_extra_credit") {
    item.is_extra_credit = Boolean(rawVal);
  }

  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
}

function handleGpaAssignmentDropToggle(assignId, checked) {
  const course = getActiveGpaCourse();
  if (!course || !Array.isArray(course.assignments)) return;
  const item = course.assignments.find((a) => a.id === assignId);
  if (!item) return;

  const dropState = computeCourseCategoryDropState(course);
  const catName = dropState.categoryByAssignId[assignId] || inferGpaAssignmentCategory(item.name, item.category);
  const group = dropState.categoriesMap[catName];

  if (!group || group.isFinal) {
    showToast("🔒 Final Exam / Final assessments cannot be dropped.", true);
    renderActiveGpaCourseEditor();
    return;
  }

  if (group.items.length <= 1) {
    showToast(`Split "${item.name}" (÷) or add another item to "${catName}" before dropping.`, true);
    renderActiveGpaCourseEditor();
    return;
  }

  if (checked) {
    // Verify at least 1 other item in this category will remain active
    const otherActive = group.items.filter((x) => x.id !== assignId && !dropState.droppedById.has(x.id));
    if (otherActive.length === 0) {
      const checkEl = document.getElementById(`gpaDropCheck_${assignId}`);
      if (checkEl) checkEl.checked = false;
      showToast(`At least 1 item in "${catName}" must remain active so its ${group.totalBaseWeight.toFixed(1)}% weight can be normalized.`, true);
      return;
    }
    item.is_dropped = true;
    item.drop_mode = "manual";
  } else {
    item.is_dropped = false;
    item.drop_mode = "manual";
  }

  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
}

function handleGpaCategoryDropCountChange(catName, rawCount) {
  const course = getActiveGpaCourse();
  if (!course || !Array.isArray(course.assignments)) return;
  const dropState = computeCourseCategoryDropState(course);
  const group = dropState.categoriesMap[catName];
  if (!group || group.isFinal || group.items.length <= 1) return;

  const k = Math.max(0, Math.min(group.maxDropsAllowed, parseInt(rawCount, 10) || 0));
  for (const a of group.items) {
    a.category_drop_lowest = k;
    if (k === 0) {
      a.is_dropped = false;
      a.drop_mode = null;
    } else if (a.drop_mode === "manual" && !a.is_dropped) {
      // Reset manual un-drop lock so the new auto-drop count can evaluate all graded items in this category
      a.drop_mode = null;
    }
  }

  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
  showToast(
    k > 0
      ? `🗑️ "${catName}": lowest ${k} item(s) will be dropped and normalized across ${catName}!`
      : `"${catName}": all ${group.items.length} items now count.`
  );
}

function addGpaItemToCategory(catName) {
  const course = getActiveGpaCourse();
  if (!course || !Array.isArray(course.assignments)) return;
  const dropState = computeCourseCategoryDropState(course);
  const group = dropState.categoriesMap[catName];
  if (!group) return;
  if (group.items.length >= 25) {
    showToast(`Maximum of 25 items reached for "${catName}".`, true);
    return;
  }

  const newCount = group.items.length + 1;
  const singular = singularizeGpaItemName(catName);
  const evenWeights = splitWeightEvenlyClient(group.totalBaseWeight, newCount);

  group.items.forEach((a, i) => {
    a.weight = evenWeights[i];
  });

  const lastCatItem = group.items[group.items.length - 1];
  const insertAfterIdx = course.assignments.findIndex((a) => a.id === lastCatItem.id);
  const newItem = {
    id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    name: `${singular} ${newCount}`,
    category: catName,
    weight: evenWeights[newCount - 1],
    score: null,
    is_dropped: false,
    drop_mode: null,
    category_drop_lowest: group.isFinal ? 0 : group.dropLowestCount,
    is_extra_credit: false,
  };

  if (insertAfterIdx !== -1) {
    course.assignments.splice(insertAfterIdx + 1, 0, newItem);
  } else {
    course.assignments.push(newItem);
  }

  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
  showToast(`Added "${newItem.name}" to ${catName} (${group.totalBaseWeight.toFixed(1)}% split across ${newCount} items).`);
}

function toggleAddGpaCategoryBar(forceOpen = null) {
  const bar = document.getElementById("gpaNewCategoryBar");
  if (!bar) return;
  const shouldOpen = forceOpen !== null ? Boolean(forceOpen) : bar.classList.contains("hidden");
  bar.classList.toggle("hidden", !shouldOpen);
  if (shouldOpen) {
    bar.removeAttribute("hidden");
    const nameInp = document.getElementById("gpaNewCatName");
    if (nameInp) {
      nameInp.focus();
      nameInp.select();
    }
  } else {
    bar.setAttribute("hidden", "");
  }
}

function confirmAddGpaCategoryGroup() {
  const course = getActiveGpaCourse();
  if (!course) return;
  if (!Array.isArray(course.assignments)) course.assignments = [];

  const rawName = (document.getElementById("gpaNewCatName")?.value || "Quizzes").trim();
  const catName = inferGpaAssignmentCategory(rawName, rawName);
  const totalWeight = Math.max(0.5, Math.min(100, parseFloat(document.getElementById("gpaNewCatWeight")?.value) || 15));
  const count = Math.max(1, Math.min(25, parseInt(document.getElementById("gpaNewCatCount")?.value, 10) || 4));
  const isFinal = isGpaFinalCategory(catName, catName);
  const rawDrops = parseInt(document.getElementById("gpaNewCatDrops")?.value, 10) || 0;
  const drops = isFinal || count <= 1 ? 0 : Math.max(0, Math.min(count - 1, rawDrops));

  const singular = singularizeGpaItemName(catName);
  const weights = splitWeightEvenlyClient(totalWeight, count);
  const ts = Date.now();

  for (let i = 0; i < count; i++) {
    course.assignments.push({
      id: `a_${ts}_${i + 1}_${Math.random().toString(36).slice(2, 5)}`,
      name: count === 1 ? catName : `${singular} ${i + 1}`,
      category: catName,
      weight: weights[i],
      score: null,
      is_dropped: false,
      drop_mode: null,
      category_drop_lowest: drops,
      is_extra_credit: false,
    });
  }

  toggleAddGpaCategoryBar(false);
  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
  showToast(
    `📁 Added "${catName}" (${totalWeight}% across ${count} item${count > 1 ? "s" : ""}${drops > 0 ? `, ${drops} drop(s)` : ""})!`
  );
}

function addGpaAssignmentRow() {
  const course = getActiveGpaCourse();
  if (!course) return;
  if (!Array.isArray(course.assignments)) course.assignments = [];
  const nextIdx = course.assignments.length + 1;
  course.assignments.push({
    id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    name: `Assignment ${nextIdx}`,
    category: "Assignments",
    weight: 10,
    score: null,
    is_dropped: false,
    category_drop_lowest: 0,
    is_extra_credit: false,
  });
  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
}

function removeGpaAssignmentRow(assignId) {
  const course = getActiveGpaCourse();
  if (!course || !Array.isArray(course.assignments)) return;
  const target = course.assignments.find((a) => a.id === assignId);
  if (!target) return;

  const catName = inferGpaAssignmentCategory(target.name, target.category);
  const siblings = course.assignments.filter(
    (a) => inferGpaAssignmentCategory(a.name, a.category) === catName
  );
  const catTotalWeight = Math.round(
    siblings.reduce((acc, a) => acc + Math.max(0, Number(a.weight || 0)), 0) * 100
  ) / 100;

  course.assignments = course.assignments.filter((a) => a.id !== assignId);

  // If other items remain in this category, redistribute the category's total weight across them
  const remainingSiblings = course.assignments.filter(
    (a) => inferGpaAssignmentCategory(a.name, a.category) === catName
  );
  if (remainingSiblings.length > 0 && catTotalWeight > 0) {
    const newWeights = splitWeightEvenlyClient(catTotalWeight, remainingSiblings.length);
    const maxDrops = Math.max(0, remainingSiblings.length - 1);
    remainingSiblings.forEach((a, idx) => {
      a.weight = newWeights[idx];
      if (Number(a.category_drop_lowest) > maxDrops) {
        a.category_drop_lowest = maxDrops;
      }
    });
  }

  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
}

function singularizeGpaItemName(rawName) {
  let base = String(rawName || "Assignment").trim();
  base = base.replace(/\s*\([^)]*\)\s*$/, "").trim();
  base = base.replace(/^\d+\s+/, "").trim();
  base = base.replace(/\s+#?\d+\s*$/, "").trim();
  if (!base) return "Assignment";

  const map = {
    quizzes: "Quiz",
    quiz: "Quiz",
    homeworks: "Homework",
    "homework assignments": "Homework",
    homework: "Homework",
    hws: "HW",
    labs: "Lab",
    laboratories: "Lab",
    assignments: "Assignment",
    exams: "Exam",
    midterms: "Midterm",
    projects: "Project",
    papers: "Paper",
    essays: "Essay",
    presentations: "Presentation",
    discussions: "Discussion",
    reflections: "Reflection",
    "problem sets": "Problem Set",
    tests: "Test",
  };
  const low = base.toLowerCase();
  if (map[low]) return map[low];
  if (low.endsWith("zes") && base.length > 4) return base.slice(0, -3);
  if (low.endsWith("ies") && base.length > 4) return base.slice(0, -3) + "y";
  if ((low.endsWith("ses") || low.endsWith("xes") || low.endsWith("ches") || low.endsWith("shes")) && base.length > 4) {
    return base.slice(0, -2);
  }
  if (low.endsWith("s") && !low.endsWith("ss") && !low.endsWith("us") && !low.endsWith("is") && base.length > 2) {
    return base.slice(0, -1);
  }
  return base;
}

function splitWeightEvenlyClient(totalWeight, count) {
  const n = Math.max(1, Math.min(25, parseInt(count, 10) || 1));
  const total = Math.round(Math.max(0, Number(totalWeight || 0)) * 100) / 100;
  if (n === 1) return [total];
  const base = Math.round((total / n) * 100) / 100;
  const weights = Array(n - 1).fill(base);
  const last = Math.round((total - Math.round(base * (n - 1) * 100) / 100) * 100) / 100;
  weights.push(Math.max(0, last));
  return weights;
}

function toggleGpaRowSplitInline(assignId, forceOpen = null) {
  const bar = document.getElementById(`gpaSplitBar_${assignId}`);
  if (!bar) return;
  const shouldOpen = forceOpen !== null ? Boolean(forceOpen) : bar.classList.contains("hidden");
  bar.classList.toggle("hidden", !shouldOpen);
  if (shouldOpen) {
    bar.removeAttribute("hidden");
    const inp = document.getElementById(`gpaSplitCount_${assignId}`);
    if (inp) {
      inp.focus();
      inp.select();
    }
  } else {
    bar.setAttribute("hidden", "");
  }
}

function confirmGpaAssignmentSplit(assignId, explicitCount = null) {
  const course = getActiveGpaCourse();
  if (!course || !Array.isArray(course.assignments)) return;
  const idx = course.assignments.findIndex((a) => a.id === assignId);
  if (idx === -1) return;

  const targetRow = course.assignments[idx];
  const countInput = document.getElementById(`gpaSplitCount_${assignId}`);
  const dropsInput = document.getElementById(`gpaSplitDrops_${assignId}`);
  const rawCount = explicitCount !== null ? explicitCount : (countInput ? countInput.value : 4);
  const n = parseInt(rawCount, 10);
  if (!Number.isFinite(n) || n < 2 || n > 25) {
    showToast("Please enter a split count between 2 and 25.", true);
    return;
  }

  const catName = inferGpaAssignmentCategory(targetRow.name, targetRow.category);
  const isFinal = isGpaFinalCategory(targetRow.name, catName);
  const rawDrops = dropsInput ? parseInt(dropsInput.value, 10) || 0 : (Number(targetRow.category_drop_lowest) || 0);
  const dropLowest = isFinal ? 0 : Math.max(0, Math.min(n - 1, rawDrops));

  const singular = singularizeGpaItemName(targetRow.name);
  const weights = splitWeightEvenlyClient(targetRow.weight, n);
  const ts = Date.now();
  const newRows = weights.map((w, i) => ({
    id: `a_${ts}_${i + 1}_${Math.random().toString(36).slice(2, 5)}`,
    name: `${singular} ${i + 1}`,
    category: catName,
    weight: w,
    score: null,
    is_dropped: false,
    drop_mode: null,
    category_drop_lowest: dropLowest,
    is_extra_credit: Boolean(targetRow.is_extra_credit),
  }));

  course.assignments.splice(idx, 1, ...newRows);
  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
  showToast(
    `✂️ Split "${targetRow.name}" into ${n} items in ${catName}${dropLowest > 0 ? ` (${dropLowest} lowest dropped)` : ""}!`
  );
}

function splitGpaAssignmentRow(assignId, count = null) {
  if (count !== null && count !== undefined) {
    confirmGpaAssignmentSplit(assignId, count);
    return;
  }
  toggleGpaRowSplitInline(assignId);
}

function normalizeActiveCourseWeights() {
  const course = getActiveGpaCourse();
  if (!course || !Array.isArray(course.assignments)) return;

  const baseItems = course.assignments.filter((a) => !a.is_extra_credit);
  if (baseItems.length === 0) {
    showToast("Add at least one non-extra-credit assignment to normalize weights.", true);
    return;
  }

  const currentSum = baseItems.reduce((acc, a) => acc + Math.max(0, Number(a.weight || 0)), 0);
  if (currentSum <= 0) {
    const equalShare = Math.round((100.0 / baseItems.length) * 100) / 100;
    baseItems.forEach((a, i) => {
      a.weight = i === baseItems.length - 1
        ? Math.round((100.0 - equalShare * (baseItems.length - 1)) * 100) / 100
        : equalShare;
    });
  } else {
    let running = 0;
    baseItems.forEach((a, i) => {
      if (i === baseItems.length - 1) {
        a.weight = Math.max(0, Math.round((100.0 - running) * 100) / 100);
      } else {
        const scaled = Math.round(((Math.max(0, Number(a.weight || 0)) / currentSum) * 100.0) * 100) / 100;
        a.weight = scaled;
        running += scaled;
      }
    });
  }

  renderActiveGpaCourseEditor();
  refreshOptimalMetricsInPlace(course);
  scheduleGpaCourseAutoSave(course.id);
  showToast("⚡ Normalized non-extra-credit weights to 100%!");
}

function toggleGpaScaleEditor() {
  state.gpaScaleEditorOpen = !state.gpaScaleEditorOpen;
  const box = document.getElementById("gpaScaleEditorBox");
  if (box) box.classList.toggle("hidden", !state.gpaScaleEditorOpen);
}

function handleGpaScaleCutoffChange(letter, rawVal) {
  const course = getActiveGpaCourse();
  if (!course) return;
  if (!course.grading_scale) {
    course.grading_scale = Object.assign({}, AUA_DEFAULT_PERCENT_SCALE);
  }
  const v = parseFloat(rawVal);
  if (Number.isFinite(v) && v >= 0 && v <= 105) {
    course.grading_scale[letter] = Math.round(v * 100) / 100;
    scheduleGpaCourseAutoSave(course.id);
  }
}

function resetActiveCourseGradingScale() {
  const course = getActiveGpaCourse();
  if (!course) return;
  course.grading_scale = Object.assign({}, AUA_DEFAULT_PERCENT_SCALE);
  renderActiveGpaCourseEditor();
  scheduleGpaCourseAutoSave(course.id);
  showToast("Grading scale reset to AUA default cutoffs.");
}

async function deleteActiveGpaCourse() {
  const course = getActiveGpaCourse();
  if (!course) return;
  if (!window.confirm(`Delete tracked course "${course.course_name}"?`)) return;

  if (state.gpaSaveTimers[course.id]) {
    clearTimeout(state.gpaSaveTimers[course.id]);
    delete state.gpaSaveTimers[course.id];
  }

  try {
    const res = await apiFetch(`/api/gpa/courses/${course.id}`, { method: "DELETE" });
    if (res && res.ok) {
      state.gpaCourses = state.gpaCourses.filter((c) => Number(c.id) !== Number(course.id));
      state.gpaActiveCourseId = state.gpaCourses.length > 0 ? state.gpaCourses[0].id : null;
      renderGpaCourseNodesBar();
      renderActiveGpaCourseEditor();
      showToast(`Deleted "${course.course_name}".`);
    }
  } catch (err) {
    showToast(err.message || "Failed to delete course.", true);
  }
}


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
    const conflictHits = isAdded ? [] : _findConflictsForCandidateMeetings(meetings);
    if (hideConflicts && !isAdded && conflictHits.length > 0) continue;

    matched.push({ course: c, isAdded, conflictHits, bucket });
    if (matched.length >= 45) break;
  }

  if (matched.length === 0) {
    box.innerHTML = `<div class="sched-empty-slot">No matching Jenzabar sections found${hideConflicts ? " that fit your current schedule" : ""}.</div>`;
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
        : "sched-search-row";
      const safeCodeJs = encodeJsAttr(c.course_code);
      const crText = c.credits ? `${escapeHtml(c.credits)} cr` : "";

      const warnBadge = conflictHits.length > 0
        ? `<span class="sched-search-warn">⚠ Collides with ${escapeHtml(conflictHits.join(", "))}</span>`
        : sameCourseOtherSec
        ? `<span class="sched-search-same-warn">Other section added</span>`
        : "";

      const actionBtn = isAdded
        ? `<button type="button" class="btn-danger-glass btn-sm" onclick="removeCourseFromSchedule(${Number(c.id)})">Remove</button>`
        : `<button type="button" class="${conflictHits.length > 0 ? "btn-glass" : "btn-illuminated"} btn-sm" onclick="addCourseToSchedule(${Number(c.id)})">+ Add</button>`;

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

function _renderScheduledItemCardHtml(item) {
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
          ${item.location ? `<span>&bull; ${escapeHtml(item.location)}</span>` : ""}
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
      ${item.location ? `<div class="sched-item-submeta"><span>${escapeHtml(item.location)}</span></div>` : ""}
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
        ${dayBlocks.map((b) => _renderScheduledItemCardHtml(b.item)).join("")}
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
          title="${escapeHtml(it.title)} (${escapeHtml(timeRange)})${it.location ? " • " + escapeHtml(it.location) : ""}">
          <div class="sched-cal-ev-top">
            ${topBadgeHtml}
            <button type="button" class="sched-cal-remove-btn" onclick="${removeCall}" title="Remove">&times;</button>
          </div>
          <div class="sched-cal-ev-title">${escapeHtml(it.title)}</div>
          <div class="sched-cal-ev-time">${escapeHtml(timeRange)}</div>
          ${it.location ? `<div class="sched-cal-ev-loc">${escapeHtml(it.location)}</div>` : ""}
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
