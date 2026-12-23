"""Inline keyboards for user onboarding, post-session feedback, and admin actions."""

from datetime import datetime, timezone
import math
from typing import List, Optional, Sequence
from aiogram.types import InlineKeyboardMarkup
from aiogram.utils.keyboard import InlineKeyboardBuilder


def get_sex_keyboard() -> InlineKeyboardMarkup:
    """Return inline keyboard for selecting user sex during onboarding."""
    builder = InlineKeyboardBuilder()
    builder.button(text="👨 Male", callback_data="onboarding_sex:male")
    builder.button(text="👩 Female", callback_data="onboarding_sex:female")
    builder.adjust(2)
    return builder.as_markup()


def get_orientation_keyboard() -> InlineKeyboardMarkup:
    """Return inline keyboard for selecting user sexual orientation during onboarding."""
    builder = InlineKeyboardBuilder()
    builder.button(text="👫 Straight", callback_data="onboarding_orientation:straight")
    builder.button(text="🌈 Bisexual", callback_data="onboarding_orientation:bisexual")
    builder.button(text="👭 Lesbian", callback_data="onboarding_orientation:lesbian")
    builder.button(text="👬 Gay", callback_data="onboarding_orientation:gay")
    builder.adjust(2, 2)
    return builder.as_markup()


def get_preferences_keyboard(
    selected_sexes: Sequence[str],
    selected_orientations: Sequence[str],
    show_typing: bool = True,
    back_callback: Optional[str] = None,
    back_label: str = "« Back to Settings",
) -> InlineKeyboardMarkup:
    """Return inline keyboard with checkboxes for matching preferences and typing status.

    CRITICAL REQUIREMENT: Do NOT use any LGBT flags near the orientations.
    Clean checkboxes only:
      - Male, Female
      - Straight, Bisexual, Lesbian, Gay
      - Typing status toggle ("✅ Show 'Typing...' Status" or "⬜ Show 'Typing...' Status")
      - Save Preferences
    """
    builder = InlineKeyboardBuilder()

    # Sex checkboxes
    sexes_lower = [s.lower().strip() for s in selected_sexes]
    male_check = "✅" if "male" in sexes_lower else "⬜"
    female_check = "✅" if "female" in sexes_lower else "⬜"
    builder.button(text=f"{male_check} Male", callback_data="pref_toggle:sex:male")
    builder.button(text=f"{female_check} Female", callback_data="pref_toggle:sex:female")

    # Orientation checkboxes (NO LGBT FLAGS)
    orients_lower = [o.lower().strip() for o in selected_orientations]
    str_check = "✅" if "straight" in orients_lower else "⬜"
    bi_check = "✅" if "bisexual" in orients_lower else "⬜"
    les_check = "✅" if "lesbian" in orients_lower else "⬜"
    gay_check = "✅" if "gay" in orients_lower else "⬜"

    builder.button(text=f"{str_check} Straight", callback_data="pref_toggle:orient:straight")
    builder.button(text=f"{bi_check} Bisexual", callback_data="pref_toggle:orient:bisexual")
    builder.button(text=f"{les_check} Lesbian", callback_data="pref_toggle:orient:lesbian")
    builder.button(text=f"{gay_check} Gay", callback_data="pref_toggle:orient:gay")

    # Typing status toggle
    typing_check = "✅" if show_typing else "⬜"
    builder.button(
        text=f"{typing_check} Show 'Typing...' Status",
        callback_data="pref_toggle:typing",
    )

    # Action / Save button
    builder.button(text="💾 Save Preferences", callback_data="pref_save")
    if back_callback:
        builder.button(text=back_label, callback_data=back_callback)
        builder.adjust(2, 2, 2, 1, 1, 1)
    else:
        builder.adjust(2, 2, 2, 1, 1)
    return builder.as_markup()


def get_search_mode_keyboard(
    current_mode: Optional[str] = None,
    is_currently_searching: bool = False,
    back_callback: Optional[str] = None,
    back_label: str = "🏠 Main Menu",
) -> InlineKeyboardMarkup:
    """Return inline keyboard for selecting the matchmaking search mode on /search."""
    norm = (current_mode or "").strip().lower()
    builder = InlineKeyboardBuilder()

    modes = [
        ("friendship", "🤝 Making friendships"),
        ("killing_time", "⏳ Killing time"),
        ("romance", "💘 Looking for romance"),
        ("preferences", "⚙️ By set /preferences"),
    ]
    for key, label in modes:
        suffix = " ✓" if norm == key else ""
        builder.button(text=f"{label}{suffix}", callback_data=f"search_mode:{key}")

    builder.button(text="👥 Group chats", callback_data="search_open_groups")
    builder.button(text="🛠️ Edit /preferences", callback_data="search_open_prefs")
    pattern = [1, 1, 1, 1, 1]
    if is_currently_searching:
        builder.button(text="🛑 Cancel Search", callback_data="search_stop_queue")
        pattern.append(2)
    else:
        pattern.append(1)

    if back_callback:
        builder.button(text=back_label, callback_data=back_callback)
        pattern.append(1)

    builder.adjust(*pattern)
    return builder.as_markup()


def get_feedback_keyboard(
    session_id: int,
    partner_id: int,
    current_type: Optional[str] = None,
) -> InlineKeyboardMarkup:
    """Return streamlined inline keyboard for post-chat feedback and blocking.
    If current_type is specified, shows checkmark on active choice and adds a Done button.
    """
    builder = InlineKeyboardBuilder()
    like_text = "✅ Great Chat" if current_type == "like" else "👍 Great Chat"
    dislike_text = "✅ Not for me" if current_type == "dislike" else "👎 Not for me"
    builder.button(text=like_text, callback_data=f"fb:{session_id}:{partner_id}:like")
    builder.button(text=dislike_text, callback_data=f"fb:{session_id}:{partner_id}:dislike")
    builder.button(text="🚫 Don't connect again", callback_data=f"block_prompt:{session_id}:{partner_id}")
    builder.button(text="⚠️ Report Issue...", callback_data=f"report_menu:{session_id}:{partner_id}")
    if current_type:
        builder.button(text="🔙 Done", callback_data=f"fb_done:{session_id}:{partner_id}")
        builder.adjust(2, 1, 1, 1)
    else:
        builder.adjust(2, 1, 1)
    return builder.as_markup()


def get_feedback_manage_keyboard(
    session_id: int,
    partner_id: int,
    current_type: str,
) -> InlineKeyboardMarkup:
    """Return management keyboard allowing user to change or reset their submitted rating."""
    builder = InlineKeyboardBuilder()
    if current_type == "like":
        builder.button(text="🔄 Open to Rematch", callback_data=f"fb_rematch_ok:{session_id}:{partner_id}")
        builder.button(text="🕊️ Close Chapter...", callback_data=f"fb_sunset_prompt:{session_id}:{partner_id}")
        builder.button(text="✏️ Change Rating", callback_data=f"fb_edit:{session_id}:{partner_id}")
        builder.button(text="🗑️ Reset / Undo", callback_data=f"fb_reset:{session_id}:{partner_id}")
        builder.button(text="⚠️ Report Issue...", callback_data=f"report_menu:{session_id}:{partner_id}")
        builder.adjust(2, 2, 1)
    elif current_type == "dislike":
        builder.button(text="🔄 Open to Rematch", callback_data=f"fb_rematch_ok:{session_id}:{partner_id}")
        builder.button(text="🚫 Avoid Matching...", callback_data=f"block_prompt:{session_id}:{partner_id}:dislike")
        builder.button(text="✏️ Change Rating", callback_data=f"fb_edit:{session_id}:{partner_id}")
        builder.button(text="🗑️ Reset / Undo", callback_data=f"fb_reset:{session_id}:{partner_id}")
        builder.button(text="⚠️ Report Issue...", callback_data=f"report_menu:{session_id}:{partner_id}")
        builder.adjust(2, 2, 1)
    else:
        builder.button(text="✏️ Change Rating", callback_data=f"fb_edit:{session_id}:{partner_id}")
        builder.button(text="🗑️ Reset / Undo", callback_data=f"fb_reset:{session_id}:{partner_id}")
        builder.button(text="⚠️ Report Issue...", callback_data=f"report_menu:{session_id}:{partner_id}")
        builder.button(text="🚫 Don't connect again", callback_data=f"block_prompt:{session_id}:{partner_id}")
        builder.adjust(2, 2)
    return builder.as_markup()


def get_recent_partners_keyboard(
    sessions: list,
    user_id: int,
    in_active_chat: bool = False,
    active_session_id: Optional[int] = None,
    active_partner_id: Optional[int] = None,
    page: int = 1,
    total_pages: int = 1,
    page_size: int = 5,
    back_callback: Optional[str] = None,
) -> InlineKeyboardMarkup:
    """Return inline keyboard listing recent partners for feedback/reporting with pagination."""
    builder = InlineKeyboardBuilder()
    adjust_pattern = []

    if in_active_chat and active_session_id and active_partner_id:
        builder.button(
            text="🚨 Current Partner (Active Chat)",
            callback_data=f"emerg_report_prompt:{active_session_id}:{active_partner_id}",
        )
        adjust_pattern.append(1)

    now = datetime.now(timezone.utc)
    start_idx = (max(1, page) - 1) * page_size
    for i, s in enumerate(sessions):
        p_id = s.user2_id if s.user1_id == user_id else s.user1_id
        t = s.ended_at or s.last_activity_at or s.started_at
        if t and t.tzinfo is None:
            t = t.replace(tzinfo=timezone.utc)
        if t:
            diff_sec = max(0, (now - t).total_seconds())
            if diff_sec < 60:
                time_str = "just now"
            elif diff_sec < 3600:
                time_str = f"{int(diff_sec // 60)}m ago"
            elif diff_sec < 86400:
                time_str = f"{int(diff_sec // 3600)}h ago"
            else:
                time_str = f"{int(diff_sec // 86400)}d ago"
        else:
            time_str = "recently"

        msgs = s.messages_count or 0
        partner_num = start_idx + i + 1
        btn_text = f"👤 Partner #{partner_num} · {time_str} ({msgs} msg{'s' if msgs != 1 else ''})"
        cb_data = f"past_partner:{s.id}:{p_id}:{page}" if page > 1 else f"past_partner:{s.id}:{p_id}"
        builder.button(text=btn_text, callback_data=cb_data)
        adjust_pattern.append(1)

    if total_pages > 1:
        prev_data = f"recent_page:{page - 1}" if page > 1 else "recent_noop"
        next_data = f"recent_page:{page + 1}" if page < total_pages else "recent_noop"
        builder.button(text="[<]", callback_data=prev_data)
        builder.button(text=f"[{page}/{total_pages}]", callback_data="recent_noop")
        builder.button(text="[>]", callback_data=next_data)
        adjust_pattern.append(3)

    if back_callback:
        builder.button(text="« 1-on-1 Chat", callback_data=back_callback)
        builder.button(text="🏠 Main Menu", callback_data="menu:root")
        adjust_pattern.append(2)
    else:
        builder.button(text="🔙 Close", callback_data="past_partner_close")
        adjust_pattern.append(1)

    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_past_partner_action_keyboard(session_id: int, partner_id: int, page: int = 1) -> InlineKeyboardMarkup:
    """Return inline keyboard with actions for a selected past partner."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🔄 Request Reconnect", callback_data=f"reconn_prompt:{session_id}:{partner_id}")
    builder.button(text="👍 Great Chat", callback_data=f"fb:{session_id}:{partner_id}:like")
    builder.button(text="👎 Not for me", callback_data=f"fb:{session_id}:{partner_id}:dislike")
    builder.button(text="⚠️ Report Issue...", callback_data=f"report_menu:{session_id}:{partner_id}")
    builder.button(text="🚫 Don't connect again", callback_data=f"block_prompt:{session_id}:{partner_id}")
    back_cb = f"recent_page:{page}" if page > 1 else "recent_list"
    builder.button(text="🔙 Back to Recent List", callback_data=back_cb)
    builder.adjust(1, 2, 2, 1)
    return builder.as_markup()


def get_reconnect_reason_keyboard(session_id: int, partner_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard with 1-tap preset notes for requesting reconnection."""
    builder = InlineKeyboardBuilder()
    builder.button(text="⚡ Disconnected by accident", callback_data=f"reconn_send:{session_id}:{partner_id}:accident")
    builder.button(text="💬 Want to continue our convo", callback_data=f"reconn_send:{session_id}:{partner_id}:continue")
    builder.button(text="✨ Forgot to tell you something", callback_data=f"reconn_send:{session_id}:{partner_id}:forgot")
    builder.button(text="📨 Send without note", callback_data=f"reconn_send:{session_id}:{partner_id}:none")
    builder.button(text="🔙 Back", callback_data=f"past_partner:{session_id}:{partner_id}")
    builder.adjust(1, 1, 1, 1, 1)
    return builder.as_markup()


def get_reconnect_incoming_keyboard(request_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard for recipient of a reconnection request."""
    builder = InlineKeyboardBuilder()
    builder.button(text="✅ Accept & Connect", callback_data=f"reconn_accept:{request_id}")
    builder.button(text="❌ Decline", callback_data=f"reconn_decline:{request_id}")
    builder.button(text="🚫 Block Partner", callback_data=f"reconn_block:{request_id}")
    builder.adjust(1, 2)
    return builder.as_markup()


def get_reconnect_ready_keyboard(request_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard for sender to connect after recipient accepted while sender was busy."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🔗 Connect Now", callback_data=f"reconn_connect_now:{request_id}")
    builder.button(text="❌ Dismiss", callback_data=f"reconn_dismiss:{request_id}")
    builder.adjust(1, 1)
    return builder.as_markup()


def get_block_duration_keyboard(
    session_id: int,
    partner_id: int,
    back_callback: Optional[str] = None,
) -> InlineKeyboardMarkup:
    """Return inline keyboard with cooldown options for not matching again."""
    builder = InlineKeyboardBuilder()
    builder.button(text="⏰ 1 Day", callback_data=f"block_dur:{partner_id}:1d")
    builder.button(text="⏰ 3 Days", callback_data=f"block_dur:{partner_id}:3d")
    builder.button(text="⏰ 1 Week", callback_data=f"block_dur:{partner_id}:7d")
    builder.button(text="⛔ Permanently", callback_data=f"block_dur:{partner_id}:perm")
    back_data = back_callback if back_callback else f"fb_back:{session_id}:{partner_id}"
    builder.button(text="🔙 Back", callback_data=back_data)
    builder.adjust(2, 2, 1)
    return builder.as_markup()


def get_sunset_duration_keyboard(session_id: int, partner_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard with cooldown options for closing chapter on a good conversation."""
    builder = InlineKeyboardBuilder()
    builder.button(text="⏰ 1 Day", callback_data=f"fb_sunset_dur:{partner_id}:1d")
    builder.button(text="⏰ 3 Days", callback_data=f"fb_sunset_dur:{partner_id}:3d")
    builder.button(text="⏰ 1 Week", callback_data=f"fb_sunset_dur:{partner_id}:7d")
    builder.button(text="🕊️ Permanent", callback_data=f"fb_sunset_dur:{partner_id}:perm")
    builder.button(text="🔙 Back", callback_data=f"fb_back_like:{session_id}:{partner_id}")
    builder.adjust(2, 2, 1)
    return builder.as_markup()


def get_blocklist_keyboard(
    blocks: list,
    page: int,
    total_pages: int,
    back_callback: Optional[str] = None,
    back_label: str = "« Back",
) -> InlineKeyboardMarkup:
    """Return inline keyboard rendering blocked partners as date buttons with [<] [2/3] [>] pagination."""
    builder = InlineKeyboardBuilder()
    now = datetime.now(timezone.utc)

    # Add blocked partner buttons (1 per row, showing date, remaining time, and category)
    for block in blocks:
        created = block.created_at
        if created and created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        date_str = created.strftime("%Y-%m-%d %H:%M") if created else "Recently"

        is_chapter = getattr(block, "reason", None) == "closed_chapter"
        tag = "Chapter" if is_chapter else "Block"
        prefix = "🕊️" if is_chapter else "🚫"

        if block.expires_at is None:
            dur_str = "(perm)"
        else:
            exp = block.expires_at
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            rem_sec = max(0, (exp - now).total_seconds())
            if rem_sec < 3600:
                rem_str = f"{max(1, int(rem_sec // 60))}m left"
            elif rem_sec < 86400:
                rem_str = f"{max(1, int(rem_sec // 3600))}h left"
            else:
                rem_str = f"{max(1, int(math.ceil(rem_sec / 86400)))}d left"
            dur_str = f"(temp) · {rem_str}"

        builder.button(
            text=f"{prefix} {date_str} {dur_str} ({tag})",
            callback_data=f"bl_select:{block.id}:{page}",
        )

    adjust_pattern = [1] * len(blocks)

    # Pagination row
    if total_pages > 1:
        prev_data = f"bl_page:{page - 1}" if page > 1 else "bl_noop"
        next_data = f"bl_page:{page + 1}" if page < total_pages else "bl_noop"

        builder.button(text="[<]", callback_data=prev_data)
        builder.button(text=f"[{page}/{total_pages}]", callback_data="bl_noop")
        builder.button(text="[>]", callback_data=next_data)
        adjust_pattern.append(3)

    if back_callback:
        builder.button(text=back_label, callback_data=back_callback)
        if back_callback != "menu:root":
            builder.button(text="🏠 Main Menu", callback_data="menu:root")
            adjust_pattern.append(2)
        else:
            adjust_pattern.append(1)

    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_unblock_confirmation_keyboard(block_id: int, page: int, is_chapter: bool = False) -> InlineKeyboardMarkup:
    """Return inline keyboard prompting confirmation to unblock or reopen chapter with a partner."""
    builder = InlineKeyboardBuilder()
    confirm_text = "✨ Reopen Chapter" if is_chapter else "✅ Yes, Unblock"
    builder.button(text=confirm_text, callback_data=f"bl_unblock_confirm:{block_id}:{page}")
    builder.button(text="🔙 Cancel", callback_data=f"bl_page:{page}")
    builder.adjust(2)
    return builder.as_markup()


def get_report_options_keyboard(session_id: int, partner_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard with specific issue categories and back button."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🚨 Blackmail / Threats", callback_data=f"report_start:{session_id}:{partner_id}")
    builder.button(text="⚠️ Harassment / Abuse", callback_data=f"report_start:{session_id}:{partner_id}")
    builder.button(text="🚫 Spam / Promo", callback_data=f"fb:{session_id}:{partner_id}:spam")
    builder.button(text="🏫 Not from AUA", callback_data=f"fb:{session_id}:{partner_id}:not_aua")
    builder.button(text="🔙 Back", callback_data=f"fb_back:{session_id}:{partner_id}")
    builder.adjust(2, 2, 1)
    return builder.as_markup()


def get_emergency_report_keyboard(session_id: int, partner_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard for in-chat emergency /report command."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🛑 End Chat & Report", callback_data=f"emerg_report:{session_id}:{partner_id}")
    builder.button(text="🛡️ Block & Report Partner", callback_data=f"emerg_block_report:{session_id}:{partner_id}")
    builder.button(text="✖️ Cancel", callback_data="emerg_cancel")
    builder.adjust(1, 1, 1)
    return builder.as_markup()


def get_bot_feedback_keyboard() -> InlineKeyboardMarkup:
    """Return inline keyboard prompting user for bot improvement suggestions."""
    builder = InlineKeyboardBuilder()
    builder.button(text="💡 Give suggestions", callback_data="suggest_start")
    builder.button(text="✖️ Dismiss", callback_data="suggest_dismiss")
    builder.adjust(2)
    return builder.as_markup()


def get_admin_suggestion_keyboard(suggestion_id: int, user_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard allowing admin to reply to a student suggestion."""
    builder = InlineKeyboardBuilder()
    builder.button(
        text="✍️ Reply to Student",
        callback_data=f"admin_reply_sug:{suggestion_id}:{user_id}",
    )
    builder.adjust(1)
    return builder.as_markup()


def get_admin_report_keyboard(report_id: int, reported_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard for administrator actions on a reported user."""
    builder = InlineKeyboardBuilder()
    builder.button(
        text="🚫 Ban User",
        callback_data=f"admin_ban_user:{reported_id}",
    )
    builder.button(
        text="⚖️ Penalize User",
        callback_data=f"admin_penalize:{report_id}:{reported_id}",
    )
    builder.button(
        text="✅ Dismiss",
        callback_data=f"admin_dismiss:{report_id}",
    )
    builder.adjust(1, 2)
    return builder.as_markup()


def get_inactivity_warning_keyboard(session_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard prompting users about inactive/ghost chat."""
    builder = InlineKeyboardBuilder()
    builder.button(text="💬 I'm Here", callback_data=f"inact_keep:{session_id}")
    builder.button(text="🌙 Sleep Mode / Pause", callback_data=f"inact_pause:{session_id}")
    builder.button(text="⏭️ Next Partner", callback_data=f"inact_next:{session_id}")
    builder.button(text="🛑 End Chat", callback_data=f"inact_stop:{session_id}")
    builder.adjust(2, 2)
    return builder.as_markup()


def get_gender_mismatch_keyboard(inferred_gender: str) -> InlineKeyboardMarkup:
    """Return inline keyboard for student to resolve gender conflict or appeal."""
    builder = InlineKeyboardBuilder()
    label = "👨 Switch Profile to Male" if inferred_gender.lower() == "male" else "👩 Switch Profile to Female"
    builder.button(
        text=label,
        callback_data=f"resolve_gender_switch:{inferred_gender.lower()}",
    )
    builder.button(
        text="📩 Appeal to Admin",
        callback_data="gender_appeal_start",
    )
    builder.adjust(1, 1)
    return builder.as_markup()


def get_admin_gender_appeal_keyboard(user_id: int) -> InlineKeyboardMarkup:
    """Return inline keyboard for administrator to review gender appeal."""
    builder = InlineKeyboardBuilder()
    builder.button(
        text="👨 Approve Male",
        callback_data=f"admin_gender_appr:{user_id}:male",
    )
    builder.button(
        text="👩 Approve Female",
        callback_data=f"admin_gender_appr:{user_id}:female",
    )
    builder.button(
        text="❌ Reject Appeal",
        callback_data=f"admin_gender_rej:{user_id}",
    )
    builder.adjust(2, 1)
    return builder.as_markup()


# ==============================================================================
# Anonymous Message Inbox (/link) Keyboards
# ==============================================================================

def get_inbox_owner_keyboard(
    has_active_link: bool,
    token: Optional[str] = None,
    bot_username: str = "aua_anonymous_bot",
    back_callback: Optional[str] = None,
    back_label: str = "« Inbox & Invites",
) -> InlineKeyboardMarkup:
    """Return management keyboard for personal anonymous inbox link."""
    builder = InlineKeyboardBuilder()
    pattern: List[int] = []
    if has_active_link and token:
        share_url = (
            f"https://t.me/share/url?url=https://t.me/{bot_username}?start=msg_{token}"
            "&text=🎭%20Send%20me%20an%20anonymous%20message%20or%20question!"
        )
        builder.button(text="📤 Share Link", url=share_url)
        builder.button(text="🗑️ Destroy & Deactivate Link", callback_data="inbox_destroy")
        pattern.extend([1, 1])
    else:
        builder.button(text="➕ Generate New Link", callback_data="inbox_generate")
        pattern.append(1)

    if back_callback:
        builder.button(text=back_label, callback_data=back_callback)
        if back_callback != "menu:root":
            builder.button(text="🏠 Main Menu", callback_data="menu:root")
            pattern.append(2)
        else:
            pattern.append(1)

    builder.adjust(*pattern)
    return builder.as_markup()


def get_inbox_message_keyboard(thread_token: str) -> InlineKeyboardMarkup:
    """Return inline action buttons for an inbox message received by owner."""
    builder = InlineKeyboardBuilder()
    builder.button(text="💬 Reply", callback_data=f"inbox_reply:{thread_token}")
    builder.button(text="🚫 Block", callback_data=f"inbox_block_confirm:{thread_token}")
    builder.button(text="🚨 Report", callback_data=f"inbox_report_prompt:{thread_token}")

    # Fun reactions
    emojis = ["❤️", "😂", "🔥", "😮", "🙈"]
    for emo in emojis:
        builder.button(text=emo, callback_data=f"inbox_react:{thread_token}:{emo}")

    builder.adjust(3, 5)
    return builder.as_markup()


def get_inbox_block_confirm_keyboard(thread_token: str) -> InlineKeyboardMarkup:
    """Return confirmation keyboard before permanently blocking an anonymous sender."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🚫 Confirm Block", callback_data=f"inbox_block_do:{thread_token}")
    builder.button(text="❌ Cancel", callback_data=f"inbox_block_cancel:{thread_token}")
    builder.adjust(2)
    return builder.as_markup()


def get_inbox_report_confirm_keyboard(thread_token: str) -> InlineKeyboardMarkup:
    """Return confirmation keyboard before reporting an anonymous message to AI Moderator."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🚨 Confirm Report to AI", callback_data=f"inbox_report_do:{thread_token}")
    builder.button(text="❌ Cancel", callback_data=f"inbox_report_cancel:{thread_token}")
    builder.adjust(1, 1)
    return builder.as_markup()


def get_inbox_reply_keyboard(thread_token: str) -> InlineKeyboardMarkup:
    """Return reply-back and report button when partner responds."""
    builder = InlineKeyboardBuilder()
    builder.button(text="💬 Reply Back", callback_data=f"inbox_reply:{thread_token}")
    builder.button(text="🚨 Report", callback_data=f"inbox_report_prompt:{thread_token}")
    builder.adjust(2)
    return builder.as_markup()


def get_inbox_prompt_keyboard() -> InlineKeyboardMarkup:
    """Return helper keyboard when drafting an anonymous message."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🎲 Random Question Idea", callback_data="inbox_random_prompt")
    builder.button(text="❌ Cancel", callback_data="inbox_cancel")
    builder.adjust(1, 1)
    return builder.as_markup()


# ==============================================================================
# Direct Chat Invitation Links (/invite) Keyboards
# ==============================================================================

def get_invite_menu_keyboard(
    has_active: bool = False,
    back_callback: Optional[str] = None,
    back_label: str = "« Inbox & Invites",
) -> InlineKeyboardMarkup:
    """Return menu to create one-time or persistent direct chat invites."""
    builder = InlineKeyboardBuilder()
    builder.button(text="⚡ Create One-Time Invite", callback_data="invite_create:one_time")
    builder.button(text="♾️ Create Persistent Invite", callback_data="invite_create:persistent")
    pattern = [1, 1]
    if has_active:
        builder.button(text="📋 My Active Invites", callback_data="invite_list")
        pattern.append(1)
    if back_callback:
        builder.button(text=back_label, callback_data=back_callback)
        if back_callback != "menu:root":
            builder.button(text="🏠 Main Menu", callback_data="menu:root")
            pattern = [1, 1, 2, 2]
        else:
            pattern = [1, 1, 2, 1]
    builder.adjust(*pattern)
    return builder.as_markup()


def get_invite_item_keyboard(invite_code: str) -> InlineKeyboardMarkup:
    """Return action buttons for an active chat invite link."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🗑️ Destroy / Revoke Link", callback_data=f"invite_destroy:{invite_code}")
    builder.button(text="🔙 Back to Invites", callback_data="invite_menu")
    builder.adjust(1, 1)
    return builder.as_markup()


# ==============================================================================
# Privacy Policy & Data Deletion Keyboards
# ==============================================================================

def get_privacy_menu_keyboard(
    back_callback: Optional[str] = None,
    back_label: str = "« Stats & Help",
) -> InlineKeyboardMarkup:
    """Return navigation keyboard for the Privacy Policy sections."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🛡️ 1. Anonymity & Data", callback_data="privacy_view:data")
    builder.button(text="⚖️ 2. Code of Conduct & Rules", callback_data="privacy_view:rules")
    builder.button(text="📖 Read Full Policy", callback_data="privacy_view:full")
    builder.button(text="🗑️ Delete My Data (/delete_me)", callback_data="delete_me_prompt")
    pattern = [1, 1, 1, 1]
    if back_callback:
        builder.button(text=back_label, callback_data=back_callback)
        if back_callback != "menu:root":
            builder.button(text="🏠 Main Menu", callback_data="menu:root")
            pattern = [1, 1, 2, 2]
        else:
            pattern = [1, 1, 2, 1]
    builder.adjust(*pattern)
    return builder.as_markup()


def get_privacy_back_keyboard() -> InlineKeyboardMarkup:
    """Return back button to return to main Privacy Policy menu."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🔙 Back to Privacy Menu", callback_data="privacy_view:menu")
    return builder.as_markup()


def get_delete_me_confirmation_keyboard() -> InlineKeyboardMarkup:
    """Return confirmation keyboard before deleting user account permanently."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🗑️ Yes, Delete Everything", callback_data="delete_me_confirm")
    builder.button(text="❌ Cancel", callback_data="delete_me_cancel")
    builder.adjust(1, 1)
    return builder.as_markup()


def get_verification_reminder_keyboard() -> InlineKeyboardMarkup:
    """Return action buttons for the 24-hour verification reminder:
    - [ 🎓 Verify Status ]
    - [ ⏳ Remind in a week ]
    - [ 🚫 Never show again ]
    """
    builder = InlineKeyboardBuilder()
    builder.button(text="🎓 Verify Now (/verify)", callback_data="verif_remind_start")
    builder.button(text="⏳ Remind in a week", callback_data="verif_remind_week")
    builder.button(text="🚫 Never show this again", callback_data="verif_remind_never")
    builder.adjust(1, 2)
    return builder.as_markup()


# ==============================================================================
# Telegram Anonymous Group Chats Keyboards
# ==============================================================================

from app.database.models import GROUP_CHAT_CATEGORIES, get_group_category_meta


def get_group_browser_keyboard(
    groups_with_counts: Sequence[tuple],
    page: int = 1,
    total_pages: int = 1,
    selected_category: Optional[str] = None,
    back_callback: Optional[str] = None,
    back_label: str = "🏠 Main Menu",
) -> InlineKeyboardMarkup:
    """Return paginated group chat list keyboard (max 5 groups/page).

    - Each group button displays the category emoji, group name, and participant count vs max:
      Example: '💬 Late Night CS Talk (4/10)'
    - Pagination row directly beneath list: [<] [page/total_pages] [>]
    - Action row below pagination: [+ Create Group], [🏷 Category], and [🔄 Refresh]
    - If no eligible active groups exist, show clean empty state with [+ Create Group], [🏷 Category], and [🔄 Refresh].
    """
    builder = InlineKeyboardBuilder()
    adjust_pattern: List[int] = []

    safe_total_pages = max(1, total_pages)
    safe_page = max(1, min(page, safe_total_pages))
    cat_suffix = f":{selected_category}" if selected_category else ""

    for group, active_count in groups_with_counts[:5]:
        cat_meta = get_group_category_meta(getattr(group, "category", None))
        btn_label = f"{cat_meta['emoji']} {group.name} ({active_count}/{group.max_participants})"
        builder.button(
            text=btn_label,
            callback_data=f"grp_view:{group.id}:{safe_page}{cat_suffix}",
        )
        adjust_pattern.append(1)

    if selected_category:
        sel_meta = get_group_category_meta(selected_category)
        cat_btn_label = f"🏷 {sel_meta['short_label']}"
    else:
        cat_btn_label = "🏷 Category"

    if len(groups_with_counts) > 0:
        prev_cb = f"grp_page:{safe_page - 1}{cat_suffix}" if safe_page > 1 else "grp_noop"
        next_cb = f"grp_page:{safe_page + 1}{cat_suffix}" if safe_page < safe_total_pages else "grp_noop"
        builder.button(text="<", callback_data=prev_cb)
        builder.button(text=f"{safe_page}/{safe_total_pages}", callback_data="grp_noop")
        builder.button(text=">", callback_data=next_cb)
        adjust_pattern.append(3)

        builder.button(text="+ Create", callback_data="grp_create_start")
        builder.button(text=cat_btn_label, callback_data="grp_cat_menu")
        builder.button(text="🔄 Refresh", callback_data=f"grp_refresh:{safe_page}{cat_suffix}")
        adjust_pattern.append(3)
    else:
        builder.button(text="+ Create Group", callback_data="grp_create_start")
        builder.button(text=cat_btn_label, callback_data="grp_cat_menu")
        builder.button(text="🔄 Refresh", callback_data=f"grp_refresh:1{cat_suffix}")
        adjust_pattern.append(3)

    if back_callback:
        builder.button(text=back_label, callback_data=back_callback)
        adjust_pattern.append(1)

    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_group_category_picker_keyboard(
    callback_prefix: str = "grp_cat",
    include_all: bool = False,
    cancel_callback: str = "grp_create_cancel",
    cancel_label: str = "Cancel",
) -> InlineKeyboardMarkup:
    """Return 2-column category picker keyboard for group creation or /groups filtering."""
    builder = InlineKeyboardBuilder()
    adjust_pattern: List[int] = []

    if include_all:
        builder.button(text="🌐 All Categories", callback_data=f"{callback_prefix}:all")
        adjust_pattern.append(1)

    for idx in range(0, len(GROUP_CHAT_CATEGORIES), 2):
        row_items = GROUP_CHAT_CATEGORIES[idx : idx + 2]
        for item in row_items:
            builder.button(
                text=f"{item['emoji']} {item['label']}",
                callback_data=f"{callback_prefix}:{item['key']}",
            )
        adjust_pattern.append(len(row_items))

    builder.button(text=cancel_label, callback_data=cancel_callback)
    adjust_pattern.append(1)

    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_group_details_keyboard(
    group_id: int,
    current_count: int,
    max_participants: int,
    back_page: int = 1,
    selected_category: Optional[str] = None,
    is_waitlisted: bool = False,
) -> InlineKeyboardMarkup:
    """Return keyboard for group details view with [Join Group] (or [Group Full] + [Notify]) and [« Back]."""
    builder = InlineKeyboardBuilder()
    cat_suffix = f":{selected_category}" if selected_category else ""
    if current_count >= max_participants:
        builder.button(text="Group Full", callback_data="grp_full_noop")
        notify_text = "✅ Waitlisted (Tap to cancel)" if is_waitlisted else "🔔 Notify if spot opens"
        builder.button(text=notify_text, callback_data=f"grp_notify:{group_id}:{back_page}{cat_suffix}")
        builder.button(text="« Back", callback_data=f"grp_page:{back_page}{cat_suffix}")
        builder.adjust(2, 1)
    else:
        builder.button(text="Join Group", callback_data=f"grp_join:{group_id}:{back_page}{cat_suffix}")
        builder.button(text="« Back", callback_data=f"grp_page:{back_page}{cat_suffix}")
        builder.adjust(1, 1)
    return builder.as_markup()


def get_group_cancel_keyboard() -> InlineKeyboardMarkup:
    """Return simple [Cancel] keyboard for group creation steps."""
    builder = InlineKeyboardBuilder()
    builder.button(text="Cancel", callback_data="grp_create_cancel")
    builder.adjust(1)
    return builder.as_markup()


def get_group_description_step_keyboard() -> InlineKeyboardMarkup:
    """Return [Skip] and [Cancel] keyboard for optional group description step."""
    builder = InlineKeyboardBuilder()
    builder.button(text="Skip", callback_data="grp_desc_skip")
    builder.button(text="Cancel", callback_data="grp_create_cancel")
    builder.adjust(2)
    return builder.as_markup()


def get_group_capacity_step_keyboard() -> InlineKeyboardMarkup:
    """Return quick-select capacity buttons (5, 8, 10, 15) + [Cancel]."""
    builder = InlineKeyboardBuilder()
    for cap in (5, 8, 10, 15):
        builder.button(text=str(cap), callback_data=f"grp_cap:{cap}")
    builder.button(text="Cancel", callback_data="grp_create_cancel")
    builder.adjust(4, 1)
    return builder.as_markup()


def get_group_limitations_keyboard(
    creator_sex: Optional[str],
    creator_orientation: Optional[str],
    creator_is_verified: bool,
    allowed_gender: Optional[str] = None,
    allowed_orientation: Optional[str] = None,
    verified_only: bool = False,
    category: str = "discussion",
    ama_host_enabled: bool = False,
) -> InlineKeyboardMarkup:
    """Return toggleable limitations keyboard enforcing the Anti-Lurker Rule in UI options.

    Creators can ONLY enable restrictions that their own profile currently satisfies.
    When category == 'interview_ama', also offers an optional visual [AMA Host] badge toggle.
    """
    builder = InlineKeyboardBuilder()
    adjust_pattern: List[int] = []

    c_sex = (creator_sex or "").strip().lower()
    if c_sex:
        is_gender_restricted = (allowed_gender or "").strip().lower() == c_sex
        gender_label = (
            f"✅ Gender: {c_sex.capitalize()} only"
            if is_gender_restricted
            else f"⬜ Gender: Any (Tap for {c_sex.capitalize()} only)"
        )
        builder.button(text=gender_label, callback_data=f"grp_lim_gender:{c_sex}")
        adjust_pattern.append(1)

    c_orient = (creator_orientation or "").strip().lower()
    if c_orient:
        is_orient_restricted = (allowed_orientation or "").strip().lower() == c_orient
        orient_label = (
            f"✅ Orientation: {c_orient.capitalize()} only"
            if is_orient_restricted
            else f"⬜ Orientation: Any (Tap for {c_orient.capitalize()} only)"
        )
        builder.button(text=orient_label, callback_data=f"grp_lim_orient:{c_orient}")
        adjust_pattern.append(1)

    if creator_is_verified:
        verif_label = (
            "✅ Only Verified Users (@edu.aua.am)"
            if verified_only
            else "⬜ Only Verified Users: Off"
        )
        builder.button(text=verif_label, callback_data="grp_lim_verified:toggle")
        adjust_pattern.append(1)
    else:
        builder.button(
            text="🔒 Only Verified Users (Requires /verify)",
            callback_data="grp_lim_verified:locked",
        )
        adjust_pattern.append(1)

    if category == "interview_ama":
        ama_label = (
            "✅ 🎙️ Show [AMA Host] Tag on My Messages"
            if ama_host_enabled
            else "⬜ 🎙️ Show [AMA Host] Tag: Off"
        )
        builder.button(text=ama_label, callback_data="grp_lim_ama:toggle")
        adjust_pattern.append(1)

    builder.button(text="Continue →", callback_data="grp_lims_continue")
    builder.button(text="Cancel", callback_data="grp_create_cancel")
    adjust_pattern.append(2)

    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_group_welcome_keyboard(
    group_id: int,
    has_recent_messages: bool = False,
) -> InlineKeyboardMarkup:
    """Return quick action buttons attached to the group welcome message."""
    builder = InlineKeyboardBuilder()
    adjust_pattern: List[int] = []
    if has_recent_messages:
        builder.button(text="📜 Catch Up (Last 5)", callback_data=f"grp_catchup:{group_id}")
        adjust_pattern.append(1)
    builder.button(text="🔗 Share Link", callback_data=f"grp_share:{group_id}")
    builder.button(text="🎲 Icebreaker", callback_data=f"grp_icebreaker:{group_id}")
    adjust_pattern.append(2)
    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_group_members_keyboard(group_id: int) -> InlineKeyboardMarkup:
    """Return quick room controls under /members."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🔗 Share Group Link", callback_data=f"grp_share:{group_id}")
    builder.button(text="📌 Set Topic", callback_data=f"grp_topic_prompt:{group_id}")
    builder.button(text="🎲 Icebreaker", callback_data=f"grp_icebreaker:{group_id}")
    builder.adjust(1, 2)
    return builder.as_markup()


def get_group_switch_join_keyboard(target_group_id: int) -> InlineKeyboardMarkup:
    """Return 1-tap 'Leave Current & Join This Group' keyboard when user has an active session conflict."""
    builder = InlineKeyboardBuilder()
    builder.button(
        text="🔄 Leave Current & Join This Group",
        callback_data=f"grp_switch_join:{target_group_id}",
    )
    builder.button(text="Cancel", callback_data="grp_join_cancel")
    builder.adjust(1, 1)
    return builder.as_markup()


def get_group_poll_keyboard(
    poll_id: int,
    options: Sequence[str],
    counts: Sequence[int],
) -> InlineKeyboardMarkup:
    """Return inline voting buttons for an anonymous in-group poll."""
    builder = InlineKeyboardBuilder()
    adjust_pattern: List[int] = []
    for idx, opt in enumerate(options):
        cnt = counts[idx] if idx < len(counts) else 0
        short_opt = opt if len(opt) <= 32 else (opt[:29] + "...")
        builder.button(
            text=f"{idx + 1}. {short_opt} ({cnt})",
            callback_data=f"grp_poll_vote:{poll_id}:{idx}",
        )
        adjust_pattern.append(1)
    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_group_nickname_keyboard(
    random_nickname: str,
    cancel_callback: str = "grp_create_cancel",
) -> InlineKeyboardMarkup:
    """Return nickname picker keyboard with pre-generated random nickname and [Cancel]."""
    builder = InlineKeyboardBuilder()
    builder.button(
        text=f"🎲 Use Random Nickname (e.g., {random_nickname})",
        callback_data=f"grp_nick_random:{random_nickname}",
    )
    builder.button(text="Cancel", callback_data=cancel_callback)
    builder.adjust(1, 1)
    return builder.as_markup()


def get_group_report_targets_keyboard(
    participants: Sequence[dict],
    group_id: int,
) -> InlineKeyboardMarkup:
    """Return inline keyboard of reportable active + recently-left group members."""
    builder = InlineKeyboardBuilder()
    adjust_pattern: List[int] = []

    for p in participants:
        uid = p["user_id"]
        nick = p["nickname"]
        is_act = p.get("is_active", True)
        label = f"🎭 {nick}" if is_act else f"🚪 {nick} (left)"
        builder.button(
            text=label,
            callback_data=f"grp_rep_target:{group_id}:{uid}",
        )
        adjust_pattern.append(1)

    builder.button(text="Cancel", callback_data="grp_rep_cancel")
    adjust_pattern.append(1)
    builder.adjust(*adjust_pattern)
    return builder.as_markup()


def get_group_report_reasons_keyboard(
    group_id: int,
    target_user_id: int,
) -> InlineKeyboardMarkup:
    """Return quick reason buttons for group chat moderation reporting."""
    builder = InlineKeyboardBuilder()
    reasons = [
        ("harassment", "⚠️ Harassment"),
        ("hate_speech", "🚫 Hate Speech"),
        ("spam_scam", "📢 Spam/Scam"),
        ("nsfw_illegal", "🔞 NSFW/Illegal"),
        ("other", "📝 Other"),
    ]
    for key, label in reasons:
        builder.button(
            text=label,
            callback_data=f"grp_rep_reason:{group_id}:{target_user_id}:{key}",
        )
    builder.button(text="Cancel", callback_data="grp_rep_cancel")
    builder.adjust(2, 2, 1, 1)
    return builder.as_markup()


# ==============================================================================
# Root Main Menu (/menu, /panel) & Hierarchical Sub-Menu Tree Keyboards
# ==============================================================================

def get_open_main_menu_keyboard(label: str = "🏠 Main Menu") -> InlineKeyboardMarkup:
    """Return a single-button keyboard that opens the root Main Menu."""
    builder = InlineKeyboardBuilder()
    builder.button(text=label, callback_data="menu:root")
    builder.adjust(1)
    return builder.as_markup()


def get_menu_back_keyboard(
    back_callback: str = "menu:root",
    back_label: str = "« Back",
    include_home: bool = True,
) -> InlineKeyboardMarkup:
    """Return consistent tree back-navigation keyboard for leaf screens."""
    builder = InlineKeyboardBuilder()
    builder.button(text=back_label, callback_data=back_callback)
    if include_home and back_callback != "menu:root":
        builder.button(text="🏠 Main Menu", callback_data="menu:root")
        builder.adjust(2)
    else:
        builder.adjust(1)
    return builder.as_markup()


def get_main_menu_keyboard(
    in_1on1: bool = False,
    is_searching: bool = False,
    active_group_id: Optional[int] = None,
    is_group_muted: bool = False,
    is_onetime: bool = False,
) -> InlineKeyboardMarkup:
    """Return the root Main Menu (/menu, /panel) with context-aware live controls + 6 core hubs."""
    builder = InlineKeyboardBuilder()
    pattern: List[int] = []

    if in_1on1:
        builder.button(text="⏭️ Next Partner", callback_data="menu:act:chat_next")
        builder.button(text="🛑 End Chat", callback_data="menu:act:chat_stop")
        pattern.append(2)

        onetime_label = "🔒 View-Once: ON" if is_onetime else "🔓 View-Once: OFF"
        builder.button(text="🌙 Pause / Sleep", callback_data="menu:act:chat_pause")
        builder.button(text=onetime_label, callback_data="menu:act:toggle_onetime:root")
        pattern.append(2)

        builder.button(text="🚨 Report Partner", callback_data="menu:act:chat_report")
        pattern.append(1)
    elif active_group_id is not None:
        builder.button(text="👥 Members", callback_data="menu:act:grp_members")
        builder.button(text="📜 Catch Up (Last 5)", callback_data="menu:act:grp_catchup")
        pattern.append(2)

        builder.button(text="🎲 Icebreaker", callback_data="menu:act:grp_icebreaker")
        builder.button(text="🔗 Share Link", callback_data="menu:act:grp_share")
        pattern.append(2)

        mute_label = "🔔 Unmute Room" if is_group_muted else "🔕 Mute Room"
        builder.button(text="📌 Set Topic", callback_data="menu:act:grp_topic")
        builder.button(text=mute_label, callback_data="menu:act:grp_mute_toggle")
        pattern.append(2)

        builder.button(text="📊 Create Poll", callback_data="menu:act:grp_poll_help")
        builder.button(text="🚨 Report Member", callback_data="menu:act:grp_report")
        pattern.append(2)

        builder.button(text="👋 Leave Group", callback_data="menu:act:grp_leave")
        pattern.append(1)
    elif is_searching:
        builder.button(text="🛑 Cancel Search Queue", callback_data="menu:act:search_cancel")
        pattern.append(1)

    # Core 6-hub navigation tree (2 per row)
    builder.button(text="💬 1-on-1 Chat", callback_data="menu:chat")
    builder.button(text="👥 Group Chats", callback_data="menu:groups")
    pattern.append(2)

    builder.button(text="🎭 Inbox & Invites", callback_data="menu:links")
    builder.button(text="🌐 AUA Hub Web", callback_data="menu:web")
    pattern.append(2)

    builder.button(text="⚙️ Profile & Settings", callback_data="menu:settings")
    builder.button(text="📊 Stats & Help", callback_data="menu:info")
    pattern.append(2)

    builder.adjust(*pattern)
    return builder.as_markup()


def get_menu_chat_keyboard(
    in_1on1: bool = False,
    is_searching: bool = False,
    is_onetime: bool = False,
) -> InlineKeyboardMarkup:
    """Return the 1-on-1 Chat sub-menu keyboard."""
    builder = InlineKeyboardBuilder()
    pattern: List[int] = []

    if in_1on1:
        builder.button(text="⏭️ Next Partner", callback_data="menu:act:chat_next")
        builder.button(text="🛑 End Chat", callback_data="menu:act:chat_stop")
        pattern.append(2)
        builder.button(text="🌙 Pause / Sleep", callback_data="menu:act:chat_pause")
        builder.button(text="🚨 Report Partner", callback_data="menu:act:chat_report")
        pattern.append(2)
    elif is_searching:
        builder.button(text="🛑 Cancel Current Search", callback_data="menu:act:search_cancel")
        pattern.append(1)

    builder.button(text="🔍 Find a Partner (Search Modes)", callback_data="menu:act:search")
    pattern.append(1)
    builder.button(text="📜 Recent Partners & Reconnect", callback_data="menu:act:recent")
    pattern.append(1)
    builder.button(text="🚫 Blocklist & Chapters", callback_data="menu:act:blocklist:chat")
    pattern.append(1)

    onetime_label = "🔒 View-Once Media: ON (Tap to turn off)" if is_onetime else "🔓 View-Once Media: OFF (Tap to enable)"
    builder.button(text=onetime_label, callback_data="menu:act:toggle_onetime:chat")
    pattern.append(1)

    builder.button(text="« Main Menu", callback_data="menu:root")
    pattern.append(1)

    builder.adjust(*pattern)
    return builder.as_markup()


def get_menu_links_keyboard(
    has_inbox_link: bool = False,
    active_invites_count: int = 0,
) -> InlineKeyboardMarkup:
    """Return the Inbox & Invites sub-menu keyboard."""
    builder = InlineKeyboardBuilder()
    inbox_label = "📩 My Anonymous Inbox (Active ✓)" if has_inbox_link else "📩 My Anonymous Inbox (/link)"
    inv_label = (
        f"🔗 Direct 1-on-1 Invites ({active_invites_count} active)"
        if active_invites_count > 0
        else "🔗 Direct 1-on-1 Invites (/invite)"
    )
    builder.button(text=inbox_label, callback_data="menu:act:inbox")
    builder.button(text=inv_label, callback_data="menu:act:invite")
    builder.button(text="« Main Menu", callback_data="menu:root")
    builder.adjust(1, 1, 1)
    return builder.as_markup()


def get_menu_web_keyboard() -> InlineKeyboardMarkup:
    """Return the AUA Hub Web integration sub-menu keyboard."""
    builder = InlineKeyboardBuilder()
    builder.button(text="🔄 Course Swap / Have-Need (/swap)", callback_data="swap:hub")
    builder.button(text="📝 Publish Anonymous Post (/post)", callback_data="menu:act:post")
    builder.button(text="🔄 Sync Account & Inbox (/sync)", callback_data="menu:act:sync")
    builder.button(text="🌐 Open auahub.am ↗", url="https://auahub.am")
    builder.button(text="🧅 Web / Tor Drop ↗", url="https://drop.auahub.am")
    builder.button(text="« Main Menu", callback_data="menu:root")
    builder.adjust(1, 1, 1, 2, 1)
    return builder.as_markup()


def get_menu_settings_keyboard(
    is_verified: bool = False,
    show_typing: bool = True,
) -> InlineKeyboardMarkup:
    """Return the Profile & Settings sub-menu keyboard."""
    builder = InlineKeyboardBuilder()
    builder.button(text="✨ Vibe & Interests (/vibe)", callback_data="menu:act:vibe")
    builder.button(text="⚙️ Matching Preferences", callback_data="menu:act:preferences")
    builder.button(text="👤 Update Sex / Orientation", callback_data="menu:act:profile")
    verif_label = "✅ AUA Student Verified 🎓" if is_verified else "🎓 Verify AUA Email (@edu.aua.am)"
    builder.button(text=verif_label, callback_data="menu:act:verify")
    typing_label = "⌨️ Typing Indicator: ON" if show_typing else "⌨️ Typing Indicator: OFF (Stealth)"
    builder.button(text=typing_label, callback_data="menu:act:toggle_typing")
    builder.button(text="🚫 Blocklist & Chapters", callback_data="menu:act:blocklist:settings")
    builder.button(text="🗑️ Delete Account & Data", callback_data="menu:act:delete_me")
    builder.button(text="« Main Menu", callback_data="menu:root")
    builder.adjust(1, 1, 1, 1, 1, 1, 1, 1)
    return builder.as_markup()


def get_menu_info_keyboard() -> InlineKeyboardMarkup:
    """Return the Stats, Safety & Help sub-menu keyboard."""
    builder = InlineKeyboardBuilder()
    builder.button(text="📊 Community Stats", callback_data="menu:act:stats")
    builder.button(text="🛡️ Safety Shield", callback_data="menu:act:safety")
    builder.button(text="📜 Privacy & Rules", callback_data="menu:act:privacy")
    builder.button(text="📖 Commands Guide", callback_data="menu:act:help")
    builder.button(text="💡 Send Suggestion to Admins", callback_data="menu:act:suggestion")
    builder.button(text="« Main Menu", callback_data="menu:root")
    builder.adjust(2, 2, 1, 1)
    return builder.as_markup()


# ==============================================================================
# Vibe Profile (Mini MBTI Quiz & Interest Tags) Keyboards
# ==============================================================================

def get_vibe_hub_keyboard(
    has_mbti: bool = False,
    interests_count: int = 0,
    show_on_match: bool = True,
    has_any_vibe: bool = False,
    from_romance: bool = False,
) -> InlineKeyboardMarkup:
    """Return the main /vibe profile setup & management keyboard."""
    from app.services.vibe_matcher import MAX_VIBE_INTERESTS

    rom_flag = "1" if from_romance else "0"
    builder = InlineKeyboardBuilder()
    pattern: List[int] = []

    if from_romance and has_any_vibe:
        builder.button(text="💘 Start Romance Search Now", callback_data="vibe_rom_search")
        pattern.append(1)

    quiz_label = "🔄 Retake Personality Quiz (8 Qs)" if has_mbti else "🧠 Take 30s Personality Quiz (8 Qs)"
    builder.button(text=quiz_label, callback_data=f"vibe:q::{rom_flag}")
    pattern.append(1)

    builder.button(text="🔤 I Already Know My MBTI", callback_data=f"vibe:pick_mbti:{rom_flag}")
    pattern.append(1)

    builder.button(
        text=f"🎯 Pick Interests ({interests_count}/{MAX_VIBE_INTERESTS})",
        callback_data=f"vibe:interests:{rom_flag}",
    )
    pattern.append(1)

    vis_label = "👁️ Show My MBTI on Match: ON" if show_on_match else "🙈 Show My MBTI on Match: OFF (Hidden)"
    builder.button(text=vis_label, callback_data=f"vibe:toggle_vis:{rom_flag}")
    pattern.append(1)

    if has_any_vibe:
        builder.button(text="🗑️ Clear Vibe Profile", callback_data=f"vibe:clear:{rom_flag}")
        pattern.append(1)

    builder.button(text="« Settings", callback_data="menu:settings")
    builder.button(text="🏠 Main Menu", callback_data="menu:root")
    pattern.append(2)

    builder.adjust(*pattern)
    return builder.as_markup()


def get_vibe_quiz_question_keyboard(
    answers: str = "",
    from_romance: bool = False,
) -> InlineKeyboardMarkup:
    """Return stateless 4-level strength buttons (for 8 core questions) or binary buttons (for tie-breakers)."""
    from app.services.vibe_matcher import evaluate_vibe_quiz_progress

    rom_flag = "1" if from_romance else "0"
    prog = evaluate_vibe_quiz_progress(answers)
    builder = InlineKeyboardBuilder()
    pattern: List[int] = []

    if prog["is_tiebreaker"]:
        builder.button(text="🔵 Option A fits me more", callback_data=f"vibe:q:{answers}a:{rom_flag}")
        builder.button(text="🟠 Option B fits me more", callback_data=f"vibe:q:{answers}b:{rom_flag}")
        pattern.extend([1, 1])
    else:
        builder.button(text="🔵 Definitely A", callback_data=f"vibe:q:{answers}3:{rom_flag}")
        builder.button(text="🔹 Mostly A", callback_data=f"vibe:q:{answers}2:{rom_flag}")
        builder.button(text="🔸 Mostly B", callback_data=f"vibe:q:{answers}1:{rom_flag}")
        builder.button(text="🟠 Definitely B", callback_data=f"vibe:q:{answers}0:{rom_flag}")
        pattern.extend([2, 2])

    if len(answers) > 0:
        prev_ans = answers[:-1]
        builder.button(text="« Previous Question", callback_data=f"vibe:q:{prev_ans}:{rom_flag}")
        pattern.append(1)
    else:
        builder.button(text="🔤 I Already Know My MBTI", callback_data=f"vibe:pick_mbti:{rom_flag}")
        pattern.append(1)

    if from_romance:
        builder.button(text="⏭️ Skip & Search Romance", callback_data="vibe_rom_skip")
        pattern.append(1)
    else:
        builder.button(text="« Back to Vibe Profile", callback_data=f"vibe:hub:{rom_flag}")
        pattern.append(1)

    builder.adjust(*pattern)
    return builder.as_markup()


def get_vibe_mbti_picker_keyboard(
    current_mbti: Optional[str] = None,
    from_romance: bool = False,
) -> InlineKeyboardMarkup:
    """Return a clean 4x4 grid of all 16 MBTI types for users who already know their type."""
    from app.services.vibe_matcher import MBTI_ORDERED_LIST

    rom_flag = "1" if from_romance else "0"
    cur = (current_mbti or "").strip().upper()
    builder = InlineKeyboardBuilder()
    for code in MBTI_ORDERED_LIST:
        label = f"✓ {code}" if code == cur else code
        builder.button(text=label, callback_data=f"vibe:set_mbti:{code}:{rom_flag}")
    builder.button(text="« Back to Vibe Profile", callback_data=f"vibe:hub:{rom_flag}")
    builder.adjust(4, 4, 4, 4, 1)
    return builder.as_markup()


def get_vibe_interests_keyboard(
    selected_keys: Sequence[str],
    from_romance: bool = False,
) -> InlineKeyboardMarkup:
    """Return 2-column interest tag toggle checkboxes (max 5)."""
    from app.services.vibe_matcher import VIBE_INTERESTS

    rom_flag = "1" if from_romance else "0"
    sel_set = set(selected_keys)
    builder = InlineKeyboardBuilder()
    for item in VIBE_INTERESTS:
        key = item["key"]
        prefix = "✅ " if key in sel_set else "⬜ "
        builder.button(
            text=f"{prefix}{item['emoji']} {item['label']}",
            callback_data=f"vibe:int:{key}:{rom_flag}",
        )

    pattern = [2] * (len(VIBE_INTERESTS) // 2)
    if len(VIBE_INTERESTS) % 2:
        pattern.append(1)

    if from_romance:
        builder.button(text="💘 Save & Start Romance Search", callback_data="vibe_rom_search")
        builder.button(text="« Back to Vibe Profile", callback_data=f"vibe:hub:{rom_flag}")
        pattern.extend([1, 1])
    else:
        builder.button(text="💾 Done", callback_data=f"vibe:hub:{rom_flag}")
        pattern.append(1)

    builder.adjust(*pattern)
    return builder.as_markup()


def get_vibe_romance_prompt_keyboard() -> InlineKeyboardMarkup:
    """Return optional 1-time prompt when selecting 'Looking for romance' without a Vibe Profile."""
    builder = InlineKeyboardBuilder()
    builder.button(text="✨ Take 30s Personality & Interests Quiz", callback_data="vibe_rom_start")
    builder.button(text="⏭️ Skip & Search Now", callback_data="vibe_rom_skip")
    builder.button(text="« Back to Search Modes", callback_data="menu:act:search")
    builder.adjust(1, 1, 1)
    return builder.as_markup()






