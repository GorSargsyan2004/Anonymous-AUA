"""Telegram Anonymous Group Chats handlers: browser, creation wizard, sticky nicknames, relay, and /report."""

import html
import logging
from typing import Optional

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, Message
from aiogram.utils.keyboard import InlineKeyboardBuilder
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database.crud import (
    count_active_group_members,
    create_group_chat_with_creator,
    create_group_poll,
    end_active_session,
    get_active_created_group_by_user,
    get_active_group_members,
    get_all_taken_nicknames_in_group,
    get_group_chat_by_id,
    get_group_creation_cooldown_remaining,
    get_group_member_record,
    get_or_create_user,
    get_recent_group_messages,
    get_reportable_group_participants,
    get_user_active_group_member,
    is_user_banned_from_group,
    is_user_eligible_for_group,
    is_user_in_group_waitlist,
    join_group_chat_atomic,
    leave_group_chat,
    list_eligible_active_groups,
    set_group_member_muted,
    set_user_searching,
    toggle_group_spot_waitlist,
    update_group_topic,
    validate_creator_anti_lurker,
    vote_group_poll,
)
from app.database.models import (
    GROUP_CHAT_CATEGORY_MAP,
    GROUP_CHAT_MAX_CAPACITY,
    GROUP_CHAT_MIN_CAPACITY,
    GroupChat,
    User,
    get_group_category_meta,
    normalize_group_category,
)
from app.database.session import get_db_session
from app.keyboards.inline import (
    get_feedback_keyboard,
    get_group_browser_keyboard,
    get_group_cancel_keyboard,
    get_group_capacity_step_keyboard,
    get_group_category_picker_keyboard,
    get_group_description_step_keyboard,
    get_group_details_keyboard,
    get_group_limitations_keyboard,
    get_group_members_keyboard,
    get_group_nickname_keyboard,
    get_group_poll_keyboard,
    get_group_report_reasons_keyboard,
    get_group_report_targets_keyboard,
    get_group_switch_join_keyboard,
    get_group_welcome_keyboard,
)
from app.services.group_chat_service import (
    broadcast_group_poll,
    broadcast_group_system_message,
    generate_unique_random_nickname,
    get_member_color_dot,
    group_icebreaker_tracker,
    group_reply_buffer,
    notify_group_waitlist_if_open,
    refresh_group_poll_messages,
    relay_group_message,
    validate_group_description,
    validate_group_name,
    validate_group_nickname,
    validate_group_topic,
)
from app.services.group_moderator import group_ai_moderator
from app.services.one_time_media import one_time_media_manager
from app.services.reply_manager import reply_manager
from app.states.states import (
    GroupChatCreateState,
    GroupChatJoinState,
    GroupChatReportState,
    GroupChatTopicState,
)

logger = logging.getLogger(__name__)
router = Router(name="group_chats_router")


def _get_bot_username() -> str:
    return (getattr(settings, "bot_username", None) or "aua_anonymous_bot").strip().lstrip("@")


def _build_group_browser_text(
    groups_with_counts: list,
    page: int,
    total_pages: int,
    total_count: int,
    selected_category: Optional[str] = None,
) -> str:
    """Build HTML text for the paginated group chat browser."""
    cat_line = ""
    if selected_category and selected_category in GROUP_CHAT_CATEGORY_MAP:
        meta = get_group_category_meta(selected_category)
        cat_line = f"🏷 <b>Filter:</b> {meta['emoji']} {html.escape(meta['label'])}\n"

    if not groups_with_counts or total_count == 0:
        empty_reason = (
            f"There are currently no active groups in this category matching your profile."
            if selected_category
            else "There are currently no active group chats matching your profile."
        )
        return (
            "👥 <b>Anonymous Group Chats</b> 🎭\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            f"{cat_line}"
            f"{empty_reason}\n\n"
            "✨ Tap <b>+ Create Group</b> below to start a new anonymous group chat!"
        )

    return (
        "👥 <b>Anonymous Group Chats</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"{cat_line}"
        f"Showing active groups you are eligible to join (Page <b>{page}/{total_pages}</b> · <b>{total_count}</b> total).\n\n"
        "<i>Tap a group below to view details and join, or create your own:</i>"
    )


def _build_group_details_text(group: GroupChat, current_count: int) -> str:
    """Build HTML text for the Group Details View.

    Shows:
    - Group Name & Category
    - Participants: current / max
    - Pinned Topic (if set)
    - Description: displayed only if set by the creator
    - Limitations: displayed only if set
    """
    safe_name = html.escape(group.name)
    cat_meta = get_group_category_meta(getattr(group, "category", None))
    lines = [
        f"👥 <b>{safe_name}</b> 🎭",
        "━━━━━━━━━━━━━━━━━━━━━━━━━━",
        f"🏷 <b>Category:</b> {cat_meta['emoji']} {html.escape(cat_meta['label'])}",
        f"👤 <b>Participants:</b> {current_count} / {group.max_participants}",
    ]

    if getattr(group, "ama_host_enabled", False):
        lines.append("🎙️ <b>Format:</b> AMA / Interview Host Tagged")

    if getattr(group, "current_topic", None) and str(group.current_topic).strip():
        lines.append(f"📌 <b>Topic:</b> {html.escape(str(group.current_topic).strip())}")

    if group.description and group.description.strip():
        safe_desc = html.escape(group.description.strip())
        lines.append(f"📝 <b>Description:</b> {safe_desc}")

    limitations = []
    if group.allowed_gender:
        limitations.append(f"Gender: {html.escape(group.allowed_gender.capitalize())} only")
    if group.allowed_orientation:
        limitations.append(f"Orientation: {html.escape(group.allowed_orientation.capitalize())} only")
    if group.verified_only:
        limitations.append("Verified users only")

    if limitations:
        lines.append("🔒 <b>Limitations:</b> " + " • ".join(limitations))

    return "\n".join(lines)


def _build_limitations_step_text(
    name: str,
    description: Optional[str],
    max_participants: int,
    allowed_gender: Optional[str],
    allowed_orientation: Optional[str],
    verified_only: bool,
    category: str = "discussion",
    ama_host_enabled: bool = False,
) -> str:
    """Build summary text for Step 5 (Preferences / Limitations Menu)."""
    safe_name = html.escape(name)
    cat_meta = get_group_category_meta(category)
    desc_line = f"• <b>Description:</b> {html.escape(description)}\n" if description else ""
    ama_line = (
        f"• <b>[AMA Host] Badge:</b> {'Enabled 🎙️' if ama_host_enabled else 'Off'}\n"
        if category == "interview_ama"
        else ""
    )
    lims = []
    if allowed_gender:
        lims.append(f"Gender: {allowed_gender.capitalize()} only")
    if allowed_orientation:
        lims.append(f"Orientation: {allowed_orientation.capitalize()} only")
    if verified_only:
        lims.append("Verified users only")
    lims_str = ", ".join(lims) if lims else "Open to everyone (No restrictions)"

    return (
        "⚙️ <b>Step 5/6: Group Preferences & Limitations</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• <b>Group Name:</b> {safe_name}\n"
        f"• <b>Category:</b> {cat_meta['emoji']} {html.escape(cat_meta['label'])}\n"
        f"{desc_line}"
        f"• <b>Max Participants:</b> {max_participants}\n"
        f"{ama_line}"
        f"• <b>Current Limitations:</b> {html.escape(lims_str)}\n\n"
        "🛡️ <i>Anti-Lurker Rule: You may only enable restrictions that your own profile satisfies.</i>\n\n"
        "Toggle any filter below, then tap <b>Continue →</b>:"
    )


def _build_in_group_welcome_text(
    group: GroupChat,
    nickname: str,
    current_count: int,
    is_creator: bool = False,
    user_id: Optional[int] = None,
) -> str:
    """Build confirmation message sent when creating or joining a group chat."""
    safe_name = html.escape(group.name)
    safe_nick = html.escape(nickname)
    cat_meta = get_group_category_meta(getattr(group, "category", None))
    dot = f"{get_member_color_dot(group.id, user_id)} " if user_id is not None else ""
    is_host = bool(
        getattr(group, "ama_host_enabled", False)
        and (is_creator or (user_id is not None and user_id == group.creator_id))
    )
    host_badge = " 🎙️ <i>[AMA Host]</i>" if is_host else ""
    topic_line = (
        f"• <b>Topic:</b> {html.escape(str(group.current_topic).strip())}\n"
        if getattr(group, "current_topic", None) and str(group.current_topic).strip()
        else ""
    )
    header = "🎉 <b>Group Chat Created & Joined!</b> 🎭" if is_creator else "🎉 <b>Joined Group Chat!</b> 🎭"
    return (
        f"{header}\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• <b>Group:</b> {safe_name} ({current_count}/{group.max_participants})\n"
        f"• <b>Category:</b> {cat_meta['emoji']} {html.escape(cat_meta['label'])}\n"
        f"{topic_line}"
        f"• <b>Your Nickname:</b> {dot}<b>{safe_nick}</b>{host_badge}\n\n"
        "💬 Any message or media you send now will be shared with the group under your nickname.\n\n"
        "⚡ <b>In-Group Commands:</b>\n"
        "• /members — View active members & room controls\n"
        "• /catchup — Show the last 5 messages in this room\n"
        "• /topic — View or set the room topic\n"
        "• /poll — Create an anonymous poll (<code>/poll Q | A | B</code>)\n"
        "• /icebreaker — Drop a random topic starter\n"
        "• /share — Get a shareable invite link for this room\n"
        "• /mute & /unmute — Pause notifications without losing your seat\n"
        "• /report — Report a participant to AI Moderator\n"
        "• /leave (or /stop) — Leave this group chat"
    )


async def render_group_browser_for_user(
    session: AsyncSession,
    user: User,
    page: int = 1,
    selected_category: Optional[str] = None,
    back_callback: Optional[str] = "menu:root",
) -> tuple[str, object]:
    """Fetch paginated eligible groups and return (html_text, inline_keyboard)."""
    clean_cat = (
        selected_category.strip().lower()
        if selected_category and selected_category.strip().lower() in GROUP_CHAT_CATEGORY_MAP
        else None
    )
    groups_with_counts, total_count, total_pages = await list_eligible_active_groups(
        session=session,
        user=user,
        page=page,
        page_size=5,
        category=clean_cat,
    )
    safe_page = max(1, min(page, total_pages))
    text = _build_group_browser_text(
        groups_with_counts,
        safe_page,
        total_pages,
        total_count,
        selected_category=clean_cat,
    )
    kb = get_group_browser_keyboard(
        groups_with_counts,
        page=safe_page,
        total_pages=total_pages,
        selected_category=clean_cat,
        back_callback=back_callback,
    )
    return text, kb


# ==============================================================================
# Entry Points: /groups, /rooms, and /search -> Group chats button
# ==============================================================================

@router.message(Command("groups", "rooms"))
async def handle_groups_command(message: Message, state: FSMContext) -> None:
    """Open the paginated anonymous group chat browser via /groups (or /rooms alias)."""
    await state.clear()
    user_id = message.from_user.id
    username = message.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)
        if getattr(user, "is_banned", False):
            await message.answer(
                "🚫 <b>Access Denied</b>\n\nYou have been banned from using Anonymous AUA.",
                parse_mode="HTML",
            )
            return

        if not user.sex or not user.orientation:
            await message.answer(
                "⚠️ <b>Profile not set up yet!</b>\n\n"
                "Please configure your sex and sexual orientation first.\n"
                "Send /start to complete your profile setup.",
                parse_mode="HTML",
            )
            return

        text, kb = await render_group_browser_for_user(session, user, page=1)

    await message.answer(text, reply_markup=kb, parse_mode="HTML")


def _get_browse_active_groups_keyboard(label: str = "👥 Browse Active Groups") -> InlineKeyboardMarkup:
    """Return a single-button inline keyboard that opens page 1 of the group browser."""
    builder = InlineKeyboardBuilder()
    builder.button(text=label, callback_data="grp_page:1")
    builder.adjust(1)
    return builder.as_markup()


def _get_full_group_deeplink_keyboard(group_id: int, is_waitlisted: bool = False) -> InlineKeyboardMarkup:
    """Return inline keyboard for full group deep-link view with waitlist notify toggle + browse."""
    builder = InlineKeyboardBuilder()
    notify_text = "✅ Waitlisted (Tap to cancel)" if is_waitlisted else "🔔 Notify if spot opens"
    builder.button(text=notify_text, callback_data=f"grp_notify:{group_id}:1")
    builder.button(text="👥 Browse Active Groups", callback_data="grp_page:1")
    builder.adjust(1, 1)
    return builder.as_markup()


async def handle_group_create_deeplink(message: Message, state: FSMContext) -> None:
    """Handle /start groups_create deep-link from auahub.am to launch Step 1 of group creation directly."""
    await state.clear()
    user_id = message.from_user.id
    username = message.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)

        if getattr(user, "is_banned", False):
            await message.answer(
                "🚫 <b>Access Denied</b>\n\nYou have been banned from using Anonymous AUA.",
                parse_mode="HTML",
            )
            return

        if not user.sex or not user.orientation:
            await message.answer(
                "⚠️ <b>Profile Setup Required</b>\n\n"
                "Please complete your basic profile setup first via /start, then create your group!",
                parse_mode="HTML",
            )
            return

        if user.current_partner_id is not None or user.is_searching:
            await message.answer(
                "⚠️ <b>Active 1-on-1 Session Detected</b>\n\n"
                "You cannot create a group while in a 1-on-1 chat or search queue. Send /stop first!",
                parse_mode="HTML",
            )
            return

        active_group = await get_user_active_group_member(session, user_id)
        if active_group is not None:
            _, grp = active_group
            await message.answer(
                f"⚠️ <b>Already in a Group Chat</b>\n\n"
                f"You are currently in <b>{html.escape(grp.name)}</b>. Send /leave first before creating a new group!",
                parse_mode="HTML",
            )
            return

        existing_created = await get_active_created_group_by_user(session, user_id)
        if existing_created is not None:
            await message.answer(
                f"⚠️ <b>Active Created Group Limit</b>\n\n"
                f"You already have an active created group (<b>{html.escape(existing_created.name)}</b>). "
                "Only 1 active created group per user is allowed at a time.",
                parse_mode="HTML",
            )
            return

        cooldown_rem = await get_group_creation_cooldown_remaining(session, user_id)
        if cooldown_rem > 0:
            mins, secs = cooldown_rem // 60, cooldown_rem % 60
            time_str = f"{mins}m {secs}s" if mins > 0 else f"{secs}s"
            await message.answer(
                f"⏳ <b>Creation Cooldown Active</b>\n\n"
                f"Please wait <b>{time_str}</b> before creating another group.",
                parse_mode="HTML",
            )
            return

    await state.set_state(GroupChatCreateState.waiting_for_name)
    await state.update_data(
        category="discussion",
        ama_host_enabled=False,
        allowed_gender=None,
        allowed_orientation=None,
        verified_only=False,
    )

    prompt_text = (
        "✨ <b>Create Anonymous Group Chat — Step 1/6: Group Name</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Please enter a <b>Name</b> for your group chat (3–40 characters):\n\n"
        "<i>Examples: Late Night CS Talk, Math Study Room, Campus Chill</i>"
    )
    await message.answer(
        prompt_text,
        reply_markup=get_group_cancel_keyboard(),
        parse_mode="HTML",
    )


async def handle_group_deeplink(
    message: Message,
    raw_group_id: str,
    state: FSMContext,
    bot: Bot,
) -> None:
    """Handle /start group_<id> deep-link join flow from auahub.am or shared links."""
    await state.clear()
    cleaned_id = (raw_group_id or "").strip()
    if not cleaned_id.isdigit() or int(cleaned_id) <= 0:
        await message.answer(
            "⚠️ <b>Invalid Group Link</b>\n\n"
            "This group chat link is invalid or has expired.",
            reply_markup=_get_browse_active_groups_keyboard("Browse Active Groups"),
            parse_mode="HTML",
        )
        return

    group_id = int(cleaned_id)
    user_id = message.from_user.id
    username = message.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)

        # 1. Bot Ban Check
        if getattr(user, "is_banned", False):
            await message.answer(
                "🚫 <b>Access Denied</b>\n\n"
                "You have been banned from using Anonymous AUA.",
                parse_mode="HTML",
            )
            return

        # Look up GroupChat by id
        group = await get_group_chat_by_id(session, group_id)
        if not group or not group.is_active:
            await message.answer(
                "⚠️ <b>Group Chat Closed or Not Found</b>\n\n"
                "This anonymous group chat has closed or no longer exists.",
                reply_markup=_get_browse_active_groups_keyboard("Browse Active Groups"),
                parse_mode="HTML",
            )
            return

        safe_group_name = html.escape(group.name)

        # 2. Already in This Group
        active_group_res = await get_user_active_group_member(session, user_id)
        if active_group_res is not None:
            active_member, active_group = active_group_res
            if active_group.id == group.id:
                await message.answer(
                    f'💬 You are already in "<b>{safe_group_name}</b>" as <b>{html.escape(active_member.nickname)}</b>. '
                    "Just send a message to chat!",
                    parse_mode="HTML",
                )
                return

            # 3. Session Exclusivity (different group chat) — offer 1-tap Leave & Join!
            await message.answer(
                f'⚠️ <b>Already in Another Group Chat</b>\n\n'
                f'You are currently in "<b>{html.escape(active_group.name)}</b>". '
                f'Tap below to leave your current group and join "<b>{safe_group_name}</b>", or send /leave first.',
                reply_markup=get_group_switch_join_keyboard(group.id),
                parse_mode="HTML",
            )
            return

        # 3b. Session Exclusivity (1-on-1 chat or /search queue) — offer 1-tap Leave & Join!
        if user.current_partner_id is not None or user.is_searching:
            await message.answer(
                "⚠️ <b>Active 1-on-1 Session Detected</b>\n\n"
                f'You are currently in a 1-on-1 chat or search queue. '
                f'Tap below to end your current session and join "<b>{safe_group_name}</b>", or send /stop first.',
                reply_markup=get_group_switch_join_keyboard(group.id),
                parse_mode="HTML",
            )
            return

        # 4. Group Ban Check
        if await is_user_banned_from_group(session, group.id, user_id):
            await message.answer(
                "⚠️ <b>Unable to Join Group</b>\n\n"
                "You are not able to join this group chat.",
                reply_markup=_get_browse_active_groups_keyboard("Browse Active Groups"),
                parse_mode="HTML",
            )
            return

        # 5. Profile / Registration Check
        if not user.sex or not user.orientation:
            await state.update_data(pending_group_id=group.id)
            await message.answer(
                "⚠️ <b>Profile Setup Required</b>\n\n"
                f'Before joining "<b>{safe_group_name}</b>", please complete your basic profile setup (sex and orientation).\n'
                "Send /start to set up your profile, then tap the group link again!",
                parse_mode="HTML",
            )
            return

        # 6. Capacity Check (offer 1-tap waitlist notification!)
        current_count = await count_active_group_members(session, group.id)
        if current_count >= group.max_participants:
            is_wl = await is_user_in_group_waitlist(session, group.id, user_id)
            await message.answer(
                f"🔒 <b>Group Full ({current_count}/{group.max_participants})</b>\n\n"
                f'The group "<b>{safe_group_name}</b>" is currently full.\n'
                "Tap <b>🔔 Notify if spot opens</b> and we'll ping you the moment a seat frees up!",
                reply_markup=_get_full_group_deeplink_keyboard(group.id, is_waitlisted=is_wl),
                parse_mode="HTML",
            )
            return

        # 7. Eligibility / Limitation Checks (verified_only, allowed_gender, allowed_orientation)
        eligible, reason = is_user_eligible_for_group(user, group)
        if not eligible:
            await message.answer(
                f"🔒 <b>Cannot Join {safe_group_name}</b>\n\n"
                f"{html.escape(reason)}\n"
                "You don't match this group's preferences.",
                reply_markup=_get_browse_active_groups_keyboard("Browse Eligible Groups"),
                parse_mode="HTML",
            )
            return

        # 8. Passed all checks! Attempt atomic join (auto-restores sticky nickname if returning member)
        joined_group, member, new_count, status_or_err = await join_group_chat_atomic(
            session=session,
            user=user,
            group_id=group.id,
            requested_nickname=None,
        )

        if status_or_err == "needs_nickname" and joined_group:
            taken_lower = await get_all_taken_nicknames_in_group(session, group.id)
            random_nick = generate_unique_random_nickname(taken_lower)
            await state.set_state(GroupChatJoinState.waiting_for_nickname)
            await state.update_data(
                join_group_id=group.id,
                join_back_page=1,
                suggested_random_nickname=random_nick,
            )

            cat_meta = get_group_category_meta(getattr(group, "category", None))
            desc_line = (
                f"📝 <b>Description:</b> {html.escape(group.description.strip())}\n"
                if (group.description and group.description.strip())
                else ""
            )
            topic_line = (
                f"📌 <b>Topic:</b> {html.escape(str(group.current_topic).strip())}\n"
                if (getattr(group, "current_topic", None) and str(group.current_topic).strip())
                else ""
            )
            prompt_html = (
                f"👥 <b>Joining: {safe_group_name} ({current_count}/{group.max_participants})</b>\n"
                f"🏷 <b>Category:</b> {cat_meta['emoji']} {html.escape(cat_meta['label'])}\n"
                f"{topic_line}"
                f"{desc_line}\n"
                "🎭 <b>Choose Your Nickname</b>\n"
                "Type a custom nickname (2–20 characters: letters, numbers, spaces, <code>_</code>, <code>-</code>) "
                "or tap the button below to use a random nickname:\n\n"
                "🔒 <i>Your nickname is sticky in this group and will be remembered if you leave and rejoin.</i>"
            )
            kb = get_group_nickname_keyboard(
                random_nickname=random_nick,
                cancel_callback=f"grp_view:{group.id}:1",
            )
            await message.answer(prompt_html, reply_markup=kb, parse_mode="HTML")
            return

        if status_or_err or not joined_group or not member:
            await message.answer(
                f"⚠️ <b>Could not join group:</b> {html.escape(status_or_err or 'Group unavailable.')}",
                reply_markup=_get_browse_active_groups_keyboard("Browse Active Groups"),
                parse_mode="HTML",
            )
            return

        # Sticky nickname was automatically restored!
        recent_msgs = await get_recent_group_messages(session, joined_group.id, limit=5)
        dot = get_member_color_dot(joined_group.id, user_id)
        safe_nick = html.escape(member.nickname)
        join_broadcast = f"🎭 {dot} <b>{safe_nick}</b> joined the group ({new_count}/{joined_group.max_participants})"
        await broadcast_group_system_message(
            bot=bot,
            session=session,
            group_id=joined_group.id,
            html_text=join_broadcast,
            exclude_user_id=user_id,
        )

    welcome_html = _build_in_group_welcome_text(
        joined_group,
        member.nickname,
        current_count=new_count,
        is_creator=False,
        user_id=user_id,
    )
    welcome_kb = get_group_welcome_keyboard(joined_group.id, has_recent_messages=bool(recent_msgs))
    await message.answer(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")


@router.callback_query(F.data == "search_open_groups")
async def handle_search_open_groups_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Open the group chat browser directly from the 'Group chats' button inside /search."""
    await state.clear()
    user_id = callback.from_user.id
    username = callback.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)
        if getattr(user, "is_banned", False):
            await callback.answer("Access denied.", show_alert=True)
            return
        if not user.sex or not user.orientation:
            await callback.answer("Please complete /start setup first!", show_alert=True)
            return

        text, kb = await render_group_browser_for_user(session, user, page=1)

    try:
        await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
    except TelegramAPIError:
        await callback.message.answer(text, reply_markup=kb, parse_mode="HTML")
    await callback.answer()


@router.callback_query(F.data == "grp_cat_menu")
async def handle_group_category_menu(callback: CallbackQuery) -> None:
    """Open category filter picker for the /groups browser."""
    kb = get_group_category_picker_keyboard(
        callback_prefix="grp_cat_filter",
        include_all=True,
        cancel_callback="grp_page:1",
        cancel_label="« Back to Groups",
    )
    try:
        await callback.message.edit_text(
            "🏷 <b>Filter Group Chats by Category</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Select a category below to filter active group rooms:",
            reply_markup=kb,
            parse_mode="HTML",
        )
    except TelegramAPIError:
        pass
    await callback.answer()


@router.callback_query(F.data.startswith("grp_cat_filter:"))
async def handle_group_category_filter(callback: CallbackQuery, state: FSMContext) -> None:
    """Apply selected category filter to the /groups browser."""
    await state.clear()
    raw_cat = callback.data.split(":", 1)[1].strip().lower()
    selected_cat = None if raw_cat == "all" else raw_cat

    user_id = callback.from_user.id
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=callback.from_user.username)
        text, kb = await render_group_browser_for_user(session, user, page=1, selected_category=selected_cat)

    try:
        await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
    except TelegramAPIError:
        pass
    await callback.answer()


@router.callback_query(F.data.startswith("grp_page:") | F.data.startswith("grp_refresh:"))
async def handle_group_page_or_refresh(callback: CallbackQuery, state: FSMContext) -> None:
    """Navigate pages or refresh the group chat browser list in place (preserving category filter)."""
    await state.clear()
    parts = callback.data.split(":")
    try:
        page = max(1, int(parts[1]))
    except (IndexError, ValueError):
        page = 1
    selected_cat = parts[2].strip().lower() if len(parts) > 2 and parts[2].strip() else None

    user_id = callback.from_user.id
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=callback.from_user.username)
        text, kb = await render_group_browser_for_user(session, user, page=page, selected_category=selected_cat)

    try:
        await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
    except TelegramAPIError:
        pass
    await callback.answer()


@router.callback_query(F.data == "grp_noop")
async def handle_group_noop(callback: CallbackQuery) -> None:
    """No-op handler for pagination center indicator or boundary arrows."""
    await callback.answer()


@router.callback_query(F.data == "grp_full_noop")
async def handle_group_full_noop(callback: CallbackQuery) -> None:
    """Inform user when clicking a full group button."""
    await callback.answer("This group is currently full! Tap '🔔 Notify if spot opens' to get alerted.", show_alert=True)


@router.callback_query(F.data.startswith("grp_notify:"))
async def handle_group_waitlist_toggle(callback: CallbackQuery) -> None:
    """Toggle 'Notify me when a spot opens' waitlist for a full group chat."""
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
        back_page = max(1, int(parts[2])) if len(parts) > 2 and parts[2].isdigit() else 1
    except (IndexError, ValueError):
        await callback.answer("Invalid group.", show_alert=True)
        return
    selected_cat = parts[3].strip().lower() if len(parts) > 3 and parts[3].strip() else None

    user_id = callback.from_user.id
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=callback.from_user.username)
        group = await get_group_chat_by_id(session, group_id)
        if not group or not group.is_active:
            await callback.answer("This group chat is no longer active.", show_alert=True)
            return
        if await is_user_banned_from_group(session, group_id, user_id):
            await callback.answer("You are not eligible for this group.", show_alert=True)
            return
        eligible, reason = is_user_eligible_for_group(user, group)
        if not eligible:
            await callback.answer(reason, show_alert=True)
            return

        current_count = await count_active_group_members(session, group_id)
        if current_count < group.max_participants:
            details_text = _build_group_details_text(group, current_count)
            details_kb = get_group_details_keyboard(
                group_id=group.id,
                current_count=current_count,
                max_participants=group.max_participants,
                back_page=back_page,
                selected_category=selected_cat,
            )
            try:
                await callback.message.edit_text(details_text, reply_markup=details_kb, parse_mode="HTML")
            except TelegramAPIError:
                pass
            await callback.answer("A spot is open right now! Tap Join Group.", show_alert=True)
            return

        is_now_waitlisted = await toggle_group_spot_waitlist(session, group_id, user_id)

    details_text = _build_group_details_text(group, current_count)
    details_kb = get_group_details_keyboard(
        group_id=group.id,
        current_count=current_count,
        max_participants=group.max_participants,
        back_page=back_page,
        selected_category=selected_cat,
        is_waitlisted=is_now_waitlisted,
    )
    try:
        await callback.message.edit_text(details_text, reply_markup=details_kb, parse_mode="HTML")
    except TelegramAPIError:
        pass
    await callback.answer(
        "🔔 We'll notify you as soon as a spot opens!" if is_now_waitlisted else "Waitlist alert cancelled.",
        show_alert=False,
    )


# ==============================================================================
# Group Details View (on clicking a group button)
# ==============================================================================

@router.callback_query(F.data.startswith("grp_view:"))
async def handle_group_details_view(callback: CallbackQuery, state: FSMContext) -> None:
    """Edit message in place to display Group Name, Category, Participants, Description, and Limitations."""
    await state.clear()
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
        back_page = max(1, int(parts[2])) if len(parts) > 2 and parts[2].isdigit() else 1
    except (IndexError, ValueError):
        await callback.answer("Invalid group selection.", show_alert=True)
        return
    selected_cat = parts[3].strip().lower() if len(parts) > 3 and parts[3].strip() else None

    user_id = callback.from_user.id
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=callback.from_user.username)
        group = await get_group_chat_by_id(session, group_id)
        if not group or not group.is_active:
            await callback.answer("This group chat is no longer active.", show_alert=True)
            text, kb = await render_group_browser_for_user(session, user, page=back_page, selected_category=selected_cat)
            try:
                await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
            except TelegramAPIError:
                pass
            return

        if await is_user_banned_from_group(session, group_id, user.id):
            await callback.answer("You are not eligible to join this group.", show_alert=True)
            return

        eligible, reason = is_user_eligible_for_group(user, group)
        if not eligible:
            await callback.answer(reason, show_alert=True)
            return

        current_count = await count_active_group_members(session, group_id)
        is_wl = (
            await is_user_in_group_waitlist(session, group_id, user.id)
            if current_count >= group.max_participants
            else False
        )

    details_text = _build_group_details_text(group, current_count)
    details_kb = get_group_details_keyboard(
        group_id=group.id,
        current_count=current_count,
        max_participants=group.max_participants,
        back_page=back_page,
        selected_category=selected_cat,
        is_waitlisted=is_wl,
    )
    try:
        await callback.message.edit_text(details_text, reply_markup=details_kb, parse_mode="HTML")
    except TelegramAPIError:
        pass
    await callback.answer()


# ==============================================================================
# Group Creation Flow (5-Step FSM Wizard with Anti-Abuse & Anti-Lurker Rules)
# ==============================================================================

@router.callback_query(F.data == "grp_create_start")
async def handle_group_create_start(callback: CallbackQuery, state: FSMContext) -> None:
    """Start the 5-step group creation flow after verifying exclusivity, active created limit, and cooldown."""
    user_id = callback.from_user.id
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=callback.from_user.username)

        if getattr(user, "is_banned", False):
            await callback.answer("You are banned from using Anonymous AUA.", show_alert=True)
            return

        if not user.sex or not user.orientation:
            await callback.answer("Please complete your /start profile setup first!", show_alert=True)
            return

        # 1. Exclusivity: 1-on-1 chat or search queue
        if user.current_partner_id is not None or user.is_searching:
            await callback.answer(
                "You cannot create a group while in a 1-on-1 chat or search queue. Send /stop first!",
                show_alert=True,
            )
            return

        # 2. Exclusivity: already in a group chat
        active_group = await get_user_active_group_member(session, user_id)
        if active_group is not None:
            _, grp = active_group
            await callback.answer(
                f"You are already in an active group chat ({grp.name}). Send /leave first!",
                show_alert=True,
            )
            return

        # 3. Anti-abuse: 1 active created group per user at a time
        existing_created = await get_active_created_group_by_user(session, user_id)
        if existing_created is not None:
            await callback.answer(
                f"You already have an active created group ('{existing_created.name}'). "
                "Only 1 active created group per user is allowed at a time.",
                show_alert=True,
            )
            return

        # 4. Anti-abuse: 10-minute cooldown between creations
        cooldown_rem = await get_group_creation_cooldown_remaining(session, user_id)
        if cooldown_rem > 0:
            mins, secs = cooldown_rem // 60, cooldown_rem % 60
            time_str = f"{mins}m {secs}s" if mins > 0 else f"{secs}s"
            await callback.answer(
                f"Creation cooldown active: Please wait {time_str} before creating another group.",
                show_alert=True,
            )
            return

    await state.set_state(GroupChatCreateState.waiting_for_name)
    await state.update_data(
        category="discussion",
        ama_host_enabled=False,
        allowed_gender=None,
        allowed_orientation=None,
        verified_only=False,
    )

    prompt_text = (
        "✨ <b>Create Anonymous Group Chat — Step 1/6: Group Name</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Please enter a <b>Name</b> for your group chat (3–40 characters):\n\n"
        "<i>Examples: Late Night CS Talk, Math Study Room, Campus Chill</i>"
    )
    try:
        await callback.message.edit_text(
            prompt_text,
            reply_markup=get_group_cancel_keyboard(),
            parse_mode="HTML",
        )
    except TelegramAPIError:
        await callback.message.answer(
            prompt_text,
            reply_markup=get_group_cancel_keyboard(),
            parse_mode="HTML",
        )
    await callback.answer()


@router.callback_query(F.data == "grp_create_cancel")
async def handle_group_create_cancel(callback: CallbackQuery, state: FSMContext) -> None:
    """Cancel group creation or nickname selection and return to the group browser."""
    await state.clear()
    user_id = callback.from_user.id
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=callback.from_user.username)
        text, kb = await render_group_browser_for_user(session, user, page=1)

    try:
        await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
    except TelegramAPIError:
        await callback.message.answer(text, reply_markup=kb, parse_mode="HTML")
    await callback.answer("Cancelled.")


@router.message(GroupChatCreateState.waiting_for_name, F.text)
async def handle_group_create_name_input(message: Message, state: FSMContext) -> None:
    """Step 1: Validate group name (3-40 chars) and advance to Step 2 (Description)."""
    if message.text.strip().lower() in ("/cancel", "/stop"):
        await state.clear()
        await message.answer("✅ <b>Group creation cancelled.</b>", parse_mode="HTML")
        return

    if message.text.startswith("/"):
        return

    ok, cleaned_name, err = validate_group_name(message.text)
    if not ok:
        await message.answer(
            f"⚠️ <b>Invalid Group Name:</b> {html.escape(err)}\n\nPlease enter a valid group name (3–40 chars):",
            reply_markup=get_group_cancel_keyboard(),
            parse_mode="HTML",
        )
        return

    await state.update_data(name=cleaned_name)
    await state.set_state(GroupChatCreateState.waiting_for_category)

    await message.answer(
        "🏷 <b>Step 2/6: Choose Group Category</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• <b>Group Name:</b> {html.escape(cleaned_name)}\n\n"
        "Pick the category that best describes the vibe of this room (shown on AUA Hub and /groups):",
        reply_markup=get_group_category_picker_keyboard(
            callback_prefix="grp_create_cat",
            include_all=False,
            cancel_callback="grp_create_cancel",
        ),
        parse_mode="HTML",
    )


@router.callback_query(GroupChatCreateState.waiting_for_category, F.data.startswith("grp_create_cat:"))
async def handle_group_create_category_selected(callback: CallbackQuery, state: FSMContext) -> None:
    """Step 2 Category Selected -> Step 3 (Optional Description)."""
    raw_cat = callback.data.split(":", 1)[1].strip().lower()
    cat_key = normalize_group_category(raw_cat)
    cat_meta = get_group_category_meta(cat_key)
    await state.update_data(
        category=cat_key,
        ama_host_enabled=(cat_key == "interview_ama"),
    )
    await state.set_state(GroupChatCreateState.waiting_for_description)
    data = await state.get_data()

    text = (
        "📝 <b>Step 3/6: Group Description (Optional)</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• <b>Group Name:</b> {html.escape(data.get('name', 'Group'))}\n"
        f"• <b>Category:</b> {cat_meta['emoji']} {html.escape(cat_meta['label'])}\n\n"
        "Send a short description (up to 200 characters) telling students what this group is about, "
        "or tap <b>Skip</b> below:"
    )
    try:
        await callback.message.edit_text(
            text,
            reply_markup=get_group_description_step_keyboard(),
            parse_mode="HTML",
        )
    except TelegramAPIError:
        await callback.message.answer(
            text,
            reply_markup=get_group_description_step_keyboard(),
            parse_mode="HTML",
        )
    await callback.answer()


@router.callback_query(GroupChatCreateState.waiting_for_description, F.data == "grp_desc_skip")
async def handle_group_create_desc_skip(callback: CallbackQuery, state: FSMContext) -> None:
    """Step 3 Skip: Set description=None and advance to Step 4 (Max Participants)."""
    await state.update_data(description=None)
    await state.set_state(GroupChatCreateState.waiting_for_max_participants)

    text = (
        "👥 <b>Step 4/6: Max Participants</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"Choose the maximum number of participants allowed in this group (<b>{GROUP_CHAT_MIN_CAPACITY}</b> to <b>{GROUP_CHAT_MAX_CAPACITY}</b>).\n\n"
        "Tap a quick-select button below or type any number between 3 and 15:"
    )
    try:
        await callback.message.edit_text(
            text,
            reply_markup=get_group_capacity_step_keyboard(),
            parse_mode="HTML",
        )
    except TelegramAPIError:
        await callback.message.answer(
            text,
            reply_markup=get_group_capacity_step_keyboard(),
            parse_mode="HTML",
        )
    await callback.answer()


@router.message(GroupChatCreateState.waiting_for_description, F.text)
async def handle_group_create_desc_input(message: Message, state: FSMContext) -> None:
    """Step 3 Input: Validate description (<= 200 chars) and advance to Step 4 (Max Participants)."""
    if message.text.strip().lower() in ("/cancel", "/stop"):
        await state.clear()
        await message.answer("✅ <b>Group creation cancelled.</b>", parse_mode="HTML")
        return

    if message.text.startswith("/"):
        return

    ok, cleaned_desc, err = validate_group_description(message.text)
    if not ok:
        await message.answer(
            f"⚠️ <b>Invalid Description:</b> {html.escape(err)}\n\n"
            "Please enter a description up to 200 characters, or tap <b>Skip</b>:",
            reply_markup=get_group_description_step_keyboard(),
            parse_mode="HTML",
        )
        return

    await state.update_data(description=cleaned_desc)
    await state.set_state(GroupChatCreateState.waiting_for_max_participants)

    await message.answer(
        "👥 <b>Step 4/6: Max Participants</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"Choose the maximum number of participants allowed in this group (<b>{GROUP_CHAT_MIN_CAPACITY}</b> to <b>{GROUP_CHAT_MAX_CAPACITY}</b>).\n\n"
        "Tap a quick-select button below or type any number between 3 and 15:",
        reply_markup=get_group_capacity_step_keyboard(),
        parse_mode="HTML",
    )


async def _enter_limitations_step(
    user_id: int,
    state: FSMContext,
    max_participants: int,
    message_or_callback: Message | CallbackQuery,
) -> None:
    """Transition to Step 5 (Preferences / Limitations Menu)."""
    await state.update_data(max_participants=max_participants)
    await state.set_state(GroupChatCreateState.configuring_limitations)
    data = await state.get_data()

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id)

    cat_key = normalize_group_category(data.get("category"))
    ama_host_enabled = bool(data.get("ama_host_enabled", False)) and cat_key == "interview_ama"

    text = _build_limitations_step_text(
        name=data.get("name", "Group"),
        description=data.get("description"),
        max_participants=max_participants,
        allowed_gender=data.get("allowed_gender"),
        allowed_orientation=data.get("allowed_orientation"),
        verified_only=bool(data.get("verified_only", False)),
        category=cat_key,
        ama_host_enabled=ama_host_enabled,
    )
    kb = get_group_limitations_keyboard(
        creator_sex=user.sex,
        creator_orientation=user.orientation,
        creator_is_verified=bool(getattr(user, "is_verified", False)),
        allowed_gender=data.get("allowed_gender"),
        allowed_orientation=data.get("allowed_orientation"),
        verified_only=bool(data.get("verified_only", False)),
        category=cat_key,
        ama_host_enabled=ama_host_enabled,
    )

    if isinstance(message_or_callback, CallbackQuery):
        try:
            await message_or_callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
        except TelegramAPIError:
            await message_or_callback.message.answer(text, reply_markup=kb, parse_mode="HTML")
        await message_or_callback.answer()
    else:
        await message_or_callback.answer(text, reply_markup=kb, parse_mode="HTML")


@router.callback_query(GroupChatCreateState.waiting_for_max_participants, F.data.startswith("grp_cap:"))
async def handle_group_create_capacity_button(callback: CallbackQuery, state: FSMContext) -> None:
    """Step 3 Quick-Select Button: Validate capacity in 3..15 and advance to Step 4."""
    try:
        cap = int(callback.data.split(":")[1])
    except (IndexError, ValueError):
        await callback.answer("Invalid capacity.", show_alert=True)
        return

    if not (GROUP_CHAT_MIN_CAPACITY <= cap <= GROUP_CHAT_MAX_CAPACITY):
        await callback.answer(
            f"Max participants must be between {GROUP_CHAT_MIN_CAPACITY} and {GROUP_CHAT_MAX_CAPACITY}.",
            show_alert=True,
        )
        return

    await _enter_limitations_step(callback.from_user.id, state, cap, callback)


@router.message(GroupChatCreateState.waiting_for_max_participants, F.text)
async def handle_group_create_capacity_input(message: Message, state: FSMContext) -> None:
    """Step 3 Typed Number: Validate integer in 3..15 and advance to Step 4."""
    if message.text.strip().lower() in ("/cancel", "/stop"):
        await state.clear()
        await message.answer("✅ <b>Group creation cancelled.</b>", parse_mode="HTML")
        return

    if message.text.startswith("/"):
        return

    raw = message.text.strip()
    try:
        cap = int(raw)
    except ValueError:
        await message.answer(
            f"⚠️ Please enter a whole number between <b>{GROUP_CHAT_MIN_CAPACITY}</b> and <b>{GROUP_CHAT_MAX_CAPACITY}</b>:",
            reply_markup=get_group_capacity_step_keyboard(),
            parse_mode="HTML",
        )
        return

    if not (GROUP_CHAT_MIN_CAPACITY <= cap <= GROUP_CHAT_MAX_CAPACITY):
        await message.answer(
            f"⚠️ Max participants must be between <b>{GROUP_CHAT_MIN_CAPACITY}</b> and <b>{GROUP_CHAT_MAX_CAPACITY}</b>. Please try again:",
            reply_markup=get_group_capacity_step_keyboard(),
            parse_mode="HTML",
        )
        return

    await _enter_limitations_step(message.from_user.id, state, cap, message)


@router.callback_query(
    GroupChatCreateState.configuring_limitations,
    F.data.startswith("grp_lim_gender:")
    | F.data.startswith("grp_lim_orient:")
    | F.data.startswith("grp_lim_verified:")
    | F.data.startswith("grp_lim_ama:"),
)
async def handle_group_limitations_toggle(callback: CallbackQuery, state: FSMContext) -> None:
    """Step 5 Toggles: Toggle gender, orientation, verified_only, or AMA Host tag while enforcing Anti-Lurker."""
    user_id = callback.from_user.id
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id)

    data = await state.get_data()
    allowed_gender = data.get("allowed_gender")
    allowed_orientation = data.get("allowed_orientation")
    verified_only = bool(data.get("verified_only", False))
    cat_key = normalize_group_category(data.get("category"))
    ama_host_enabled = bool(data.get("ama_host_enabled", False)) and cat_key == "interview_ama"

    cb = callback.data
    if cb.startswith("grp_lim_gender:"):
        target_gender = cb.split(":", 1)[1].strip().lower()
        if (user.sex or "").strip().lower() != target_gender:
            await callback.answer(
                "Anti-Lurker Rule: You can only restrict a group to a gender matching your own profile!",
                show_alert=True,
            )
            return
        allowed_gender = None if allowed_gender == target_gender else target_gender

    elif cb.startswith("grp_lim_orient:"):
        target_orient = cb.split(":", 1)[1].strip().lower()
        if (user.orientation or "").strip().lower() != target_orient:
            await callback.answer(
                "Anti-Lurker Rule: You can only restrict a group to an orientation matching your own profile!",
                show_alert=True,
            )
            return
        allowed_orientation = None if allowed_orientation == target_orient else target_orient

    elif cb.startswith("grp_lim_verified:"):
        action = cb.split(":", 1)[1]
        if action == "locked" or not getattr(user, "is_verified", False):
            await callback.answer(
                "Anti-Lurker Rule: Only verified AUA students (@edu.aua.am) can enable 'Only Verified Users'. Use /verify first!",
                show_alert=True,
            )
            return
        verified_only = not verified_only

    elif cb.startswith("grp_lim_ama:"):
        if cat_key == "interview_ama":
            ama_host_enabled = not ama_host_enabled

    ok, err = validate_creator_anti_lurker(user, allowed_gender, allowed_orientation, verified_only)
    if not ok:
        await callback.answer(err, show_alert=True)
        return

    await state.update_data(
        allowed_gender=allowed_gender,
        allowed_orientation=allowed_orientation,
        verified_only=verified_only,
        ama_host_enabled=ama_host_enabled,
    )

    text = _build_limitations_step_text(
        name=data.get("name", "Group"),
        description=data.get("description"),
        max_participants=int(data.get("max_participants", 10)),
        allowed_gender=allowed_gender,
        allowed_orientation=allowed_orientation,
        verified_only=verified_only,
        category=cat_key,
        ama_host_enabled=ama_host_enabled,
    )
    kb = get_group_limitations_keyboard(
        creator_sex=user.sex,
        creator_orientation=user.orientation,
        creator_is_verified=bool(getattr(user, "is_verified", False)),
        allowed_gender=allowed_gender,
        allowed_orientation=allowed_orientation,
        verified_only=verified_only,
        category=cat_key,
        ama_host_enabled=ama_host_enabled,
    )
    try:
        await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
    except TelegramAPIError:
        pass
    await callback.answer()


@router.callback_query(GroupChatCreateState.configuring_limitations, F.data == "grp_lims_continue")
async def handle_group_limitations_continue(callback: CallbackQuery, state: FSMContext) -> None:
    """Step 5 Continue -> Step 6 (Creator Nickname Selection)."""
    random_nick = generate_unique_random_nickname(set())
    await state.update_data(suggested_random_nickname=random_nick)
    await state.set_state(GroupChatCreateState.waiting_for_creator_nickname)

    text = (
        "🎭 <b>Step 6/6: Choose Your Group Nickname</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Pick an anonymous nickname that will be shown on your messages in this group:\n"
        "• 2–20 characters (letters, numbers, spaces, <code>_</code>, <code>-</code>)\n"
        "• Or tap the button below to use a random nickname!"
    )
    kb = get_group_nickname_keyboard(random_nickname=random_nick, cancel_callback="grp_create_cancel")
    try:
        await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
    except TelegramAPIError:
        await callback.message.answer(text, reply_markup=kb, parse_mode="HTML")
    await callback.answer()


async def _finalize_group_creation(
    user_id: int,
    username: Optional[str],
    chosen_nickname: str,
    state: FSMContext,
    message_or_callback: Message | CallbackQuery,
) -> None:
    """Validate nickname, create group + creator membership, clear state, and send confirmation."""
    ok, clean_nick, err = validate_group_nickname(chosen_nickname, taken_lower=set())
    if not ok:
        data = await state.get_data()
        rand_nick = data.get("suggested_random_nickname") or generate_unique_random_nickname(set())
        err_html = f"⚠️ <b>Invalid Nickname:</b> {html.escape(err)}\n\nPlease enter a valid nickname (2–20 chars):"
        kb = get_group_nickname_keyboard(random_nickname=rand_nick, cancel_callback="grp_create_cancel")
        if isinstance(message_or_callback, CallbackQuery):
            await message_or_callback.answer(err, show_alert=True)
        else:
            await message_or_callback.answer(err_html, reply_markup=kb, parse_mode="HTML")
        return

    data = await state.get_data()
    name = data.get("name", "Campus Group")
    description = data.get("description")
    category = normalize_group_category(data.get("category"))
    ama_host_enabled = bool(data.get("ama_host_enabled", False)) and category == "interview_ama"
    max_participants = int(data.get("max_participants", 10))
    allowed_gender = data.get("allowed_gender")
    allowed_orientation = data.get("allowed_orientation")
    verified_only = bool(data.get("verified_only", False))

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)
        group, member, create_err = await create_group_chat_with_creator(
            session=session,
            creator=user,
            name=name,
            description=description,
            max_participants=max_participants,
            allowed_gender=allowed_gender,
            allowed_orientation=allowed_orientation,
            verified_only=verified_only,
            creator_nickname=clean_nick,
            category=category,
            ama_host_enabled=ama_host_enabled,
        )

    await state.clear()
    if not group or not member:
        msg_err = f"⚠️ <b>Could not create group:</b> {html.escape(create_err)}"
        if isinstance(message_or_callback, CallbackQuery):
            try:
                await message_or_callback.message.edit_text(msg_err, parse_mode="HTML")
            except TelegramAPIError:
                await message_or_callback.message.answer(msg_err, parse_mode="HTML")
            await message_or_callback.answer()
        else:
            await message_or_callback.answer(msg_err, parse_mode="HTML")
        return

    welcome_html = _build_in_group_welcome_text(
        group,
        member.nickname,
        current_count=1,
        is_creator=True,
        user_id=user_id,
    )
    welcome_kb = get_group_welcome_keyboard(group.id, has_recent_messages=False)
    if isinstance(message_or_callback, CallbackQuery):
        try:
            await message_or_callback.message.edit_text(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
        except TelegramAPIError:
            await message_or_callback.message.answer(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
        await message_or_callback.answer("Group created!")
    else:
        await message_or_callback.answer(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")


@router.callback_query(GroupChatCreateState.waiting_for_creator_nickname, F.data.startswith("grp_nick_random:"))
async def handle_group_create_random_nickname(callback: CallbackQuery, state: FSMContext) -> None:
    """Step 5 Random Nickname Button: Finalize group creation with the pre-generated nickname."""
    random_nick = callback.data.split(":", 1)[1]
    await _finalize_group_creation(
        user_id=callback.from_user.id,
        username=callback.from_user.username,
        chosen_nickname=random_nick,
        state=state,
        message_or_callback=callback,
    )


@router.message(GroupChatCreateState.waiting_for_creator_nickname, F.text)
async def handle_group_create_custom_nickname(message: Message, state: FSMContext) -> None:
    """Step 5 Custom Nickname Input: Validate and finalize group creation."""
    if message.text.strip().lower() in ("/cancel", "/stop"):
        await state.clear()
        await message.answer("✅ <b>Group creation cancelled.</b>", parse_mode="HTML")
        return

    if message.text.startswith("/"):
        return

    await _finalize_group_creation(
        user_id=message.from_user.id,
        username=message.from_user.username,
        chosen_nickname=message.text,
        state=state,
        message_or_callback=message,
    )


# ==============================================================================
# Atomic Joining & Sticky Nicknames
# ==============================================================================

@router.callback_query(F.data == "grp_join_cancel")
async def handle_group_join_cancel(callback: CallbackQuery, state: FSMContext) -> None:
    """Dismiss a join/switch prompt cleanly."""
    await state.clear()
    try:
        await callback.message.edit_text("✅ <b>Cancelled.</b> Your current session was kept active.", parse_mode="HTML")
    except TelegramAPIError:
        pass
    await callback.answer("Cancelled.")


@router.callback_query(F.data.startswith("grp_switch_join:"))
async def handle_group_switch_join(callback: CallbackQuery, bot: Bot, state: FSMContext) -> None:
    """1-tap Leave Current (other group / 1-on-1 chat / search queue) & Join target group."""
    await state.clear()
    parts = callback.data.split(":")
    try:
        target_group_id = int(parts[1])
    except (IndexError, ValueError):
        await callback.answer("Invalid group.", show_alert=True)
        return

    user_id = callback.from_user.id
    username = callback.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)

        # Verify target group is active and user is eligible BEFORE leaving current session!
        target_group = await get_group_chat_by_id(session, target_group_id)
        if not target_group or not target_group.is_active:
            await callback.answer("This group chat is no longer active.", show_alert=True)
            return
        if await is_user_banned_from_group(session, target_group_id, user_id):
            await callback.answer("You are not able to join this group chat.", show_alert=True)
            return
        eligible, reason = is_user_eligible_for_group(user, target_group)
        if not eligible:
            await callback.answer(reason, show_alert=True)
            return
        curr_cnt = await count_active_group_members(session, target_group_id)
        if curr_cnt >= target_group.max_participants:
            await callback.answer("That group just filled up!", show_alert=True)
            return

        # 1. Cleanly leave any other active group
        active_grp = await get_user_active_group_member(session, user_id)
        if active_grp is not None and active_grp[1].id != target_group_id:
            leave_res = await leave_group_chat(session, user_id=user_id, group_id=active_grp[1].id)
            if leave_res:
                old_group, old_member, remaining_cnt, group_closed = leave_res
                if group_closed:
                    group_reply_buffer.clear_group(old_group.id)
                    group_icebreaker_tracker.clear_group(old_group.id)
                else:
                    old_dot = get_member_color_dot(old_group.id, user_id)
                    await broadcast_group_system_message(
                        bot=bot,
                        session=session,
                        group_id=old_group.id,
                        html_text=f"👋 {old_dot} <b>{html.escape(old_member.nickname)}</b> left the group ({remaining_cnt}/{old_group.max_participants})",
                        exclude_user_id=user_id,
                    )
                    await notify_group_waitlist_if_open(bot, session, old_group.id)

        # 2. Cleanly end any active 1-on-1 chat or cancel /search queue
        if user.current_partner_id is not None:
            end_res = await end_active_session(session, user_id=user_id)
            if end_res:
                chat_session, partner_id = end_res
                await reply_manager.clear_chat(user_id, partner_id, session=session, session_id=chat_session.id)
                one_time_media_manager.clear_session(chat_session.id)
                try:
                    await bot.send_message(
                        chat_id=partner_id,
                        text=(
                            "🛑 <b>Your partner ended the chat.</b>\n\n"
                            "How was your conversation? Leave a rating below:"
                        ),
                        reply_markup=get_feedback_keyboard(chat_session.id, user_id),
                        parse_mode="HTML",
                    )
                except Exception:
                    pass
            user = await get_or_create_user(session, user_id=user_id, username=username)
        elif user.is_searching:
            await set_user_searching(session, user_id=user_id, is_searching=False)
            user = await get_or_create_user(session, user_id=user_id, username=username)

        # 3. Proceed directly into atomic join of the target group!
        group, member, current_count, status_or_err = await join_group_chat_atomic(
            session=session,
            user=user,
            group_id=target_group_id,
            requested_nickname=None,
        )

        if status_or_err == "needs_nickname" and group:
            taken_lower = await get_all_taken_nicknames_in_group(session, target_group_id)
            random_nick = generate_unique_random_nickname(taken_lower)
            await state.set_state(GroupChatJoinState.waiting_for_nickname)
            await state.update_data(
                join_group_id=target_group_id,
                join_back_page=1,
                suggested_random_nickname=random_nick,
            )
            prompt_html = (
                f"🎭 <b>Join {html.escape(group.name)} — Choose Your Nickname</b>\n"
                "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
                "Your previous session was ended.\n"
                "Type a custom nickname (2–20 characters: letters, numbers, spaces, <code>_</code>, <code>-</code>) "
                "or tap the button below to use a random nickname:\n\n"
                "🔒 <i>Note: Your nickname is sticky in this group and will be remembered if you leave and rejoin.</i>"
            )
            kb = get_group_nickname_keyboard(
                random_nickname=random_nick,
                cancel_callback=f"grp_view:{target_group_id}:1",
            )
            try:
                await callback.message.edit_text(prompt_html, reply_markup=kb, parse_mode="HTML")
            except TelegramAPIError:
                await callback.message.answer(prompt_html, reply_markup=kb, parse_mode="HTML")
            await callback.answer("Ready to join! Pick a nickname.")
            return

        if status_or_err or not group or not member:
            await callback.answer(status_or_err or "Could not join group.", show_alert=True)
            return

        recent_msgs = await get_recent_group_messages(session, group.id, limit=5)
        dot = get_member_color_dot(group.id, user_id)
        safe_nick = html.escape(member.nickname)
        await broadcast_group_system_message(
            bot=bot,
            session=session,
            group_id=group.id,
            html_text=f"🎭 {dot} <b>{safe_nick}</b> joined the group ({current_count}/{group.max_participants})",
            exclude_user_id=user_id,
        )

    welcome_html = _build_in_group_welcome_text(
        group,
        member.nickname,
        current_count=current_count,
        is_creator=False,
        user_id=user_id,
    )
    welcome_kb = get_group_welcome_keyboard(group.id, has_recent_messages=bool(recent_msgs))
    try:
        await callback.message.edit_text(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
    except TelegramAPIError:
        await callback.message.answer(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
    await callback.answer(f"Switched & joined as {member.nickname}!")


@router.callback_query(F.data.startswith("grp_join:"))
async def handle_group_join_click(callback: CallbackQuery, bot: Bot, state: FSMContext) -> None:
    """Handle [Join Group] click: restore sticky nickname if returning, offer 1-tap switch if busy, or open nickname picker."""
    await state.clear()
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
        back_page = max(1, int(parts[2])) if len(parts) > 2 and parts[2].isdigit() else 1
    except (IndexError, ValueError):
        await callback.answer("Invalid group.", show_alert=True)
        return

    user_id = callback.from_user.id
    username = callback.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)

        # If user has an active conflict (other group or 1-on-1/search), offer 1-tap Leave & Join!
        active_grp = await get_user_active_group_member(session, user_id)
        if active_grp is not None and active_grp[1].id != group_id:
            target_grp = await get_group_chat_by_id(session, group_id)
            if target_grp and target_grp.is_active:
                try:
                    await callback.message.edit_text(
                        f"⚠️ <b>Already in Another Group Chat</b>\n\n"
                        f"You are currently in <b>{html.escape(active_grp[1].name)}</b>.\n"
                        f"Tap below to leave your current group and join <b>{html.escape(target_grp.name)}</b>:",
                        reply_markup=get_group_switch_join_keyboard(group_id),
                        parse_mode="HTML",
                    )
                except TelegramAPIError:
                    pass
                await callback.answer()
                return
        elif user.current_partner_id is not None or user.is_searching:
            target_grp = await get_group_chat_by_id(session, group_id)
            if target_grp and target_grp.is_active:
                try:
                    await callback.message.edit_text(
                        f"⚠️ <b>Active 1-on-1 Session Detected</b>\n\n"
                        f"You are currently in a 1-on-1 chat or search queue.\n"
                        f"Tap below to end your current session and join <b>{html.escape(target_grp.name)}</b>:",
                        reply_markup=get_group_switch_join_keyboard(group_id),
                        parse_mode="HTML",
                    )
                except TelegramAPIError:
                    pass
                await callback.answer()
                return

        group, member, current_count, status_or_err = await join_group_chat_atomic(
            session=session,
            user=user,
            group_id=group_id,
            requested_nickname=None,
        )

        if status_or_err == "already_in_this_group" and group and member:
            await callback.answer("You are already in this group!", show_alert=True)
            return

        if status_or_err == "needs_nickname" and group:
            taken_lower = await get_all_taken_nicknames_in_group(session, group_id)
            random_nick = generate_unique_random_nickname(taken_lower)
            await state.set_state(GroupChatJoinState.waiting_for_nickname)
            await state.update_data(
                join_group_id=group_id,
                join_back_page=back_page,
                suggested_random_nickname=random_nick,
            )

            prompt_html = (
                f"🎭 <b>Join {html.escape(group.name)} — Choose Your Nickname</b>\n"
                "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
                "Type a custom nickname (2–20 characters: letters, numbers, spaces, <code>_</code>, <code>-</code>) "
                "or tap the button below to use a random nickname:\n\n"
                "🔒 <i>Note: Your nickname is sticky in this group and will be remembered if you leave and rejoin.</i>"
            )
            kb = get_group_nickname_keyboard(
                random_nickname=random_nick,
                cancel_callback=f"grp_view:{group_id}:{back_page}",
            )
            try:
                await callback.message.edit_text(prompt_html, reply_markup=kb, parse_mode="HTML")
            except TelegramAPIError:
                await callback.message.answer(prompt_html, reply_markup=kb, parse_mode="HTML")
            await callback.answer()
            return

        if status_or_err or not group or not member:
            await callback.answer(status_or_err or "Could not join group.", show_alert=True)
            return

        # Sticky nickname was automatically restored! Broadcast join to other members
        recent_msgs = await get_recent_group_messages(session, group.id, limit=5)
        dot = get_member_color_dot(group.id, user_id)
        safe_nick = html.escape(member.nickname)
        join_broadcast = f"🎭 {dot} <b>{safe_nick}</b> joined the group ({current_count}/{group.max_participants})"
        await broadcast_group_system_message(
            bot=bot,
            session=session,
            group_id=group.id,
            html_text=join_broadcast,
            exclude_user_id=user_id,
        )

    welcome_html = _build_in_group_welcome_text(
        group,
        member.nickname,
        current_count=current_count,
        is_creator=False,
        user_id=user_id,
    )
    welcome_kb = get_group_welcome_keyboard(group.id, has_recent_messages=bool(recent_msgs))
    try:
        await callback.message.edit_text(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
    except TelegramAPIError:
        await callback.message.answer(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
    await callback.answer(f"Joined as {member.nickname}!")


async def _finalize_group_join_with_nickname(
    bot: Bot,
    user_id: int,
    username: Optional[str],
    raw_nickname: str,
    state: FSMContext,
    message_or_callback: Message | CallbackQuery,
) -> None:
    """Validate nickname for joining user, commit membership atomically, and broadcast join message."""
    data = await state.get_data()
    group_id = data.get("join_group_id")
    back_page = int(data.get("join_back_page", 1))
    if not group_id:
        await state.clear()
        return

    async with get_db_session() as session:
        taken_lower = await get_all_taken_nicknames_in_group(session, group_id)
        ok, clean_nick, err = validate_group_nickname(raw_nickname, taken_lower=taken_lower)
        if not ok:
            rand_nick = generate_unique_random_nickname(taken_lower)
            await state.update_data(suggested_random_nickname=rand_nick)
            kb = get_group_nickname_keyboard(
                random_nickname=rand_nick,
                cancel_callback=f"grp_view:{group_id}:{back_page}",
            )
            if isinstance(message_or_callback, CallbackQuery):
                await message_or_callback.answer(err, show_alert=True)
                try:
                    await message_or_callback.message.edit_reply_markup(reply_markup=kb)
                except TelegramAPIError:
                    pass
            else:
                await message_or_callback.answer(
                    f"⚠️ <b>Invalid Nickname:</b> {html.escape(err)}\n\nPlease enter another nickname (2–20 chars):",
                    reply_markup=kb,
                    parse_mode="HTML",
                )
            return

        user = await get_or_create_user(session, user_id=user_id, username=username)
        group, member, current_count, join_err = await join_group_chat_atomic(
            session=session,
            user=user,
            group_id=group_id,
            requested_nickname=clean_nick,
        )
        if join_err or not group or not member:
            await state.clear()
            err_msg = f"⚠️ <b>Could not join group:</b> {html.escape(join_err or 'Group unavailable.')}"
            if isinstance(message_or_callback, CallbackQuery):
                await message_or_callback.answer(join_err or "Could not join group.", show_alert=True)
            else:
                await message_or_callback.answer(err_msg, parse_mode="HTML")
            return

        recent_msgs = await get_recent_group_messages(session, group.id, limit=5)
        dot = get_member_color_dot(group.id, user_id)
        safe_nick = html.escape(member.nickname)
        join_broadcast = f"🎭 {dot} <b>{safe_nick}</b> joined the group ({current_count}/{group.max_participants})"
        await broadcast_group_system_message(
            bot=bot,
            session=session,
            group_id=group.id,
            html_text=join_broadcast,
            exclude_user_id=user_id,
        )

    await state.clear()
    welcome_html = _build_in_group_welcome_text(
        group,
        member.nickname,
        current_count=current_count,
        is_creator=False,
        user_id=user_id,
    )
    welcome_kb = get_group_welcome_keyboard(group.id, has_recent_messages=bool(recent_msgs))
    if isinstance(message_or_callback, CallbackQuery):
        try:
            await message_or_callback.message.edit_text(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
        except TelegramAPIError:
            await message_or_callback.message.answer(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")
        await message_or_callback.answer(f"Joined as {member.nickname}!")
    else:
        await message_or_callback.answer(welcome_html, reply_markup=welcome_kb, parse_mode="HTML")


@router.callback_query(GroupChatJoinState.waiting_for_nickname, F.data.startswith("grp_nick_random:"))
async def handle_group_join_random_nickname(callback: CallbackQuery, bot: Bot, state: FSMContext) -> None:
    """Join group using the pre-generated random nickname button."""
    random_nick = callback.data.split(":", 1)[1]
    await _finalize_group_join_with_nickname(
        bot=bot,
        user_id=callback.from_user.id,
        username=callback.from_user.username,
        raw_nickname=random_nick,
        state=state,
        message_or_callback=callback,
    )


@router.message(GroupChatJoinState.waiting_for_nickname, F.text)
async def handle_group_join_custom_nickname(message: Message, bot: Bot, state: FSMContext) -> None:
    """Join group using a typed custom nickname."""
    if message.text.strip().lower() in ("/cancel", "/stop"):
        await state.clear()
        await message.answer("✅ <b>Joining group cancelled.</b>", parse_mode="HTML")
        return

    if message.text.startswith("/"):
        return

    await _finalize_group_join_with_nickname(
        bot=bot,
        user_id=message.from_user.id,
        username=message.from_user.username,
        raw_nickname=message.text,
        state=state,
        message_or_callback=message,
    )


# ==============================================================================
# In-Group Lifecycle Commands: /leave, /members, and /report
# ==============================================================================

async def execute_leave_group_for_user(
    bot: Bot,
    session: AsyncSession,
    user_id: int,
    message: Message,
) -> bool:
    """Mark active group member inactive, broadcast departure, and confirm exit. Returns True if user was in a group."""
    res = await leave_group_chat(session, user_id=user_id)
    if not res:
        return False

    group, member, remaining_count, group_closed = res
    safe_nick = html.escape(member.nickname)
    safe_group_name = html.escape(group.name)

    if group_closed:
        group_reply_buffer.clear_group(group.id)
        group_icebreaker_tracker.clear_group(group.id)
    else:
        dot = get_member_color_dot(group.id, user_id)
        leave_broadcast = f"👋 {dot} <b>{safe_nick}</b> left the group ({remaining_count}/{group.max_participants})"
        await broadcast_group_system_message(
            bot=bot,
            session=session,
            group_id=group.id,
            html_text=leave_broadcast,
            exclude_user_id=user_id,
        )
        await notify_group_waitlist_if_open(bot, session, group.id)

    await message.answer(
        f"👋 <b>You left {safe_group_name}.</b>\n\n"
        f"Your nickname (<b>{safe_nick}</b>) remains reserved for you if you rejoin later.\n"
        "Send /groups to browse group chats or /search for a 1-on-1 chat! 🎭",
        parse_mode="HTML",
    )
    return True


@router.message(Command("leave"))
async def handle_leave_command(message: Message, bot: Bot, state: FSMContext) -> None:
    """Handle /leave command to exit an active anonymous group chat."""
    await state.clear()
    user_id = message.from_user.id
    async with get_db_session() as session:
        was_in_group = await execute_leave_group_for_user(bot, session, user_id, message)

    if not was_in_group:
        await message.answer(
            "💬 <b>You are not currently in an active group chat.</b>\n\n"
            "Send /groups to browse or create a group chat!",
            parse_mode="HTML",
        )


@router.message(Command("members"))
async def handle_members_command(message: Message) -> None:
    """Show group name, category, topic, current/max count, and list of active member nicknames with color dots."""
    user_id = message.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>\n\n"
                "Send /groups to browse or join a group chat!",
                parse_mode="HTML",
            )
            return

        _, group = active_res
        members = await get_active_group_members(session, group.id)

    safe_group_name = html.escape(group.name)
    cat_meta = get_group_category_meta(getattr(group, "category", None))
    lines = [
        f"👥 <b>{safe_group_name} — Active Members ({len(members)}/{group.max_participants})</b>",
        f"🏷 <b>Category:</b> {cat_meta['emoji']} {html.escape(cat_meta['label'])}",
    ]
    if getattr(group, "current_topic", None) and str(group.current_topic).strip():
        lines.append(f"📌 <b>Topic:</b> {html.escape(str(group.current_topic).strip())}")
    lines.append("━━━━━━━━━━━━━━━━━━━━━━━━━━")

    for idx, m in enumerate(members, start=1):
        safe_nick = html.escape(m.nickname)
        dot = get_member_color_dot(group.id, m.user_id)
        host_tag = (
            " 🎙️ <i>[AMA Host]</i>"
            if getattr(group, "ama_host_enabled", False) and m.user_id == group.creator_id
            else ""
        )
        muted_tag = " 🔕 <i>(muted)</i>" if getattr(m, "is_muted", False) else ""
        you_tag = " <i>(you)</i>" if m.user_id == user_id else ""
        lines.append(f"{idx}. {dot} <b>{safe_nick}</b>{host_tag}{muted_tag}{you_tag}")

    await message.answer(
        "\n".join(lines),
        reply_markup=get_group_members_keyboard(group.id),
        parse_mode="HTML",
    )


# ==============================================================================
# In-Group Experience Commands: /catchup, /share, /topic, /icebreaker, /poll, /mute, /unmute
# ==============================================================================

def _format_catchup_html(group: GroupChat, messages: list) -> str:
    """Format up to the last 5 messages of a group cleanly for /catchup."""
    safe_name = html.escape(group.name)
    if not messages:
        return (
            f"📜 <b>Recent Messages — {safe_name}</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "<i>No messages have been sent in this room yet. Break the ice!</i>"
        )

    lines = [
        f"📜 <b>Catch Up (Last {len(messages)}) — {safe_name}</b>",
        "━━━━━━━━━━━━━━━━━━━━━━━━━━",
    ]
    for msg in messages:
        dot = get_member_color_dot(group.id, msg.sender_user_id)
        safe_nick = html.escape(msg.sender_nickname)
        host_tag = (
            " 🎙️ <i>[AMA Host]</i>"
            if getattr(group, "ama_host_enabled", False) and msg.sender_user_id == group.creator_id
            else ""
        )
        body = (msg.text_content or f"[{msg.msg_type}]").strip()
        if len(body) > 260:
            body = body[:257] + "..."
        lines.append(f"{dot} <b>{safe_nick}</b>{host_tag}: {html.escape(body)}")
    return "\n".join(lines)


@router.message(Command("catchup"))
async def handle_catchup_command(message: Message) -> None:
    """Show the latest 5 messages in the user's active group chat."""
    user_id = message.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>",
                parse_mode="HTML",
            )
            return
        _, group = active_res
        recent = await get_recent_group_messages(session, group.id, limit=5)

    await message.answer(_format_catchup_html(group, recent), parse_mode="HTML")


@router.callback_query(F.data.startswith("grp_catchup:"))
async def handle_group_catchup_callback(callback: CallbackQuery) -> None:
    """Show the last 5 messages when tapping [📜 Catch Up (Last 5)]."""
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
    except (IndexError, ValueError):
        await callback.answer("Invalid group.", show_alert=True)
        return

    user_id = callback.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res or active_res[1].id != group_id:
            await callback.answer("You must be an active member of this group to catch up.", show_alert=True)
            return
        _, group = active_res
        recent = await get_recent_group_messages(session, group.id, limit=5)

    await callback.message.answer(_format_catchup_html(group, recent), parse_mode="HTML")
    await callback.answer()


def _build_share_invite_html(group: GroupChat, active_count: int) -> str:
    """Build a clean, forwardable anonymous group invite card with Telegram deep link."""
    bot_user = _get_bot_username()
    join_url = f"https://t.me/{bot_user}?start=group_{group.id}"
    cat_meta = get_group_category_meta(getattr(group, "category", None))
    safe_name = html.escape(group.name)
    desc_line = (
        f"\n📝 {html.escape(group.description.strip())}"
        if (group.description and group.description.strip())
        else ""
    )
    topic_line = (
        f"\n📌 <b>Current Topic:</b> {html.escape(str(group.current_topic).strip())}"
        if (getattr(group, "current_topic", None) and str(group.current_topic).strip())
        else ""
    )
    return (
        f"🎭 <b>Join our Anonymous Group Chat on AUA Hub!</b>\n\n"
        f"{cat_meta['emoji']} <b>{safe_name}</b> ({active_count}/{group.max_participants})\n"
        f"🏷 Category: {html.escape(cat_meta['label'])}"
        f"{topic_line}"
        f"{desc_line}\n\n"
        f"👉 <b>Join anonymously:</b> {join_url}\n"
        f"<i>Forward this message to friends or campus chats!</i>"
    )


@router.message(Command("share"))
async def handle_share_command(message: Message) -> None:
    """Output a forwardable invite link for the user's current active group chat."""
    user_id = message.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>\n\n"
                "Join a group via /groups first to share its invite link!",
                parse_mode="HTML",
            )
            return
        _, group = active_res
        cnt = await count_active_group_members(session, group.id)

    await message.answer(_build_share_invite_html(group, cnt), parse_mode="HTML", disable_web_page_preview=True)


@router.callback_query(F.data.startswith("grp_share:"))
async def handle_group_share_callback(callback: CallbackQuery) -> None:
    """Send a forwardable invite card when tapping [🔗 Share Link]."""
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
    except (IndexError, ValueError):
        await callback.answer("Invalid group.", show_alert=True)
        return

    user_id = callback.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res or active_res[1].id != group_id:
            await callback.answer("You are no longer in this group.", show_alert=True)
            return
        _, group = active_res
        cnt = await count_active_group_members(session, group.id)

    await callback.message.answer(
        _build_share_invite_html(group, cnt),
        parse_mode="HTML",
        disable_web_page_preview=True,
    )
    await callback.answer("Invite link ready to forward!")


@router.message(Command("topic"))
async def handle_topic_command(message: Message, bot: Bot, state: FSMContext) -> None:
    """View or update the pinned topic/prompt inside an active group chat."""
    await state.clear()
    user_id = message.from_user.id
    raw_text = (message.text or "").strip()
    arg = raw_text.split(maxsplit=1)[1].strip() if len(raw_text.split(maxsplit=1)) > 1 else ""

    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>",
                parse_mode="HTML",
            )
            return
        member, group = active_res

        if not arg:
            cur = getattr(group, "current_topic", None)
            if cur and str(cur).strip():
                await message.answer(
                    f"📌 <b>Current Room Topic:</b>\n{html.escape(str(cur).strip())}\n\n"
                    "<i>Update it with <code>/topic Your new question or topic</code>, or clear it with <code>/topic clear</code>.</i>",
                    parse_mode="HTML",
                )
            else:
                await message.answer(
                    "📌 <b>No Room Topic Set Yet</b>\n\n"
                    "Set a prompt or debate question for everyone with:\n"
                    "<code>/topic Should AUA add Friday night study sessions?</code>",
                    parse_mode="HTML",
                )
            return

        if arg.lower() == "clear":
            await update_group_topic(session, group.id, None)
            dot = get_member_color_dot(group.id, user_id)
            notice = f"📌 <b>Room topic cleared</b> by {dot} <b>{html.escape(member.nickname)}</b>."
            await broadcast_group_system_message(bot, session, group.id, notice, exclude_user_id=user_id)
            await message.answer("✅ <b>Room topic cleared.</b>", parse_mode="HTML")
            return

        ok, cleaned_topic, err = validate_group_topic(arg)
        if not ok:
            await message.answer(f"⚠️ <b>Invalid Topic:</b> {html.escape(err)}", parse_mode="HTML")
            return

        await update_group_topic(session, group.id, cleaned_topic)
        dot = get_member_color_dot(group.id, user_id)
        notice = (
            f"📌 <b>Topic updated</b> by {dot} <b>{html.escape(member.nickname)}</b>:\n"
            f"<i>{html.escape(cleaned_topic)}</i>"
        )
        await broadcast_group_system_message(bot, session, group.id, notice, exclude_user_id=user_id)
        await message.answer(f"✅ <b>Room topic updated:</b>\n<i>{html.escape(cleaned_topic)}</i>", parse_mode="HTML")


@router.callback_query(F.data.startswith("grp_topic_prompt:"))
async def handle_group_topic_prompt_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Prompt user to type a new room topic via FSM when tapping [📌 Set Topic]."""
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
    except (IndexError, ValueError):
        await callback.answer("Invalid group.", show_alert=True)
        return

    user_id = callback.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res or active_res[1].id != group_id:
            await callback.answer("You are no longer in this group.", show_alert=True)
            return

    await state.set_state(GroupChatTopicState.waiting_for_topic)
    await state.update_data(topic_group_id=group_id)
    await callback.message.answer(
        "📌 <b>Set Room Topic</b>\n\n"
        "Send the topic or question you want to pin for this room (3–200 chars), or send /cancel:",
        parse_mode="HTML",
    )
    await callback.answer()


@router.message(GroupChatTopicState.waiting_for_topic, F.text)
async def handle_group_topic_fsm_input(message: Message, bot: Bot, state: FSMContext) -> None:
    """Save a typed room topic from FSM prompt."""
    if message.text.strip().lower() in ("/cancel", "/stop"):
        await state.clear()
        await message.answer("✅ <b>Topic update cancelled.</b>", parse_mode="HTML")
        return
    if message.text.startswith("/"):
        await state.clear()
        return

    ok, cleaned_topic, err = validate_group_topic(message.text)
    if not ok:
        await message.answer(
            f"⚠️ <b>Invalid Topic:</b> {html.escape(err)}\nPlease try again or send /cancel:",
            parse_mode="HTML",
        )
        return

    user_id = message.from_user.id
    await state.clear()
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer("💬 <b>You are no longer in an active group chat.</b>", parse_mode="HTML")
            return
        member, group = active_res
        await update_group_topic(session, group.id, cleaned_topic)
        dot = get_member_color_dot(group.id, user_id)
        notice = (
            f"📌 <b>Topic updated</b> by {dot} <b>{html.escape(member.nickname)}</b>:\n"
            f"<i>{html.escape(cleaned_topic)}</i>"
        )
        await broadcast_group_system_message(bot, session, group.id, notice, exclude_user_id=user_id)

    await message.answer(f"✅ <b>Room topic updated:</b>\n<i>{html.escape(cleaned_topic)}</i>", parse_mode="HTML")


async def _trigger_group_icebreaker(
    bot: Bot,
    session: AsyncSession,
    group: GroupChat,
    requester_user_id: int,
    requester_nickname: str,
) -> tuple[bool, str]:
    """Check cooldown and broadcast a category-aware icebreaker to all active members (including requester)."""
    allowed, retry_sec = group_icebreaker_tracker.check_cooldown(group.id)
    if not allowed:
        return False, f"⏳ Icebreaker cooldown active — please wait {retry_sec}s before dropping another one."

    cat_meta = get_group_category_meta(getattr(group, "category", None))
    prompt = group_icebreaker_tracker.pick_and_record(group.id, getattr(group, "category", None))
    dot = get_member_color_dot(group.id, requester_user_id)
    ice_html = (
        f"🎲 <b>Icebreaker</b> ({cat_meta['emoji']} {html.escape(cat_meta['label'])})\n"
        f"<i>\"{html.escape(prompt)}\"</i>\n"
        f"<i>— dropped by {dot} {html.escape(requester_nickname)}</i>"
    )
    await broadcast_group_system_message(
        bot=bot,
        session=session,
        group_id=group.id,
        html_text=ice_html,
        exclude_user_id=None,
    )
    return True, ""


@router.message(Command("icebreaker"))
async def handle_icebreaker_command(message: Message, bot: Bot) -> None:
    """Broadcast a category-tailored icebreaker question to the active group chat."""
    user_id = message.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>",
                parse_mode="HTML",
            )
            return
        member, group = active_res
        ok, err = await _trigger_group_icebreaker(bot, session, group, user_id, member.nickname)

    if not ok:
        await message.answer(err, parse_mode="HTML")


@router.callback_query(F.data.startswith("grp_icebreaker:"))
async def handle_group_icebreaker_callback(callback: CallbackQuery, bot: Bot) -> None:
    """Broadcast an icebreaker when tapping [🎲 Icebreaker]."""
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
    except (IndexError, ValueError):
        await callback.answer("Invalid group.", show_alert=True)
        return

    user_id = callback.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res or active_res[1].id != group_id:
            await callback.answer("You are no longer in this group.", show_alert=True)
            return
        member, group = active_res
        ok, err = await _trigger_group_icebreaker(bot, session, group, user_id, member.nickname)

    if not ok:
        await callback.answer(err, show_alert=True)
        return
    await callback.answer("Icebreaker sent!")


@router.message(Command("poll"))
async def handle_poll_command(message: Message, bot: Bot) -> None:
    """Create an anonymous quick poll inside an active group: /poll Question | Option A | Option B [| C | D]."""
    user_id = message.from_user.id
    raw_text = (message.text or "").strip()
    arg = raw_text.split(maxsplit=1)[1].strip() if len(raw_text.split(maxsplit=1)) > 1 else ""

    if not arg or "|" not in arg:
        await message.answer(
            "📊 <b>Create an Anonymous Quick Poll</b>\n\n"
            "Format: <code>/poll Question | Option 1 | Option 2 | Option 3</code>\n"
            "• Supports <b>2 to 4</b> options separated by <code>|</code>\n"
            "• Votes are 100% anonymous — only totals and percentages are shown!\n\n"
            "<i>Example:</i>\n"
            "<code>/poll Best study spot? | Library | Pab | Home</code>",
            parse_mode="HTML",
        )
        return

    segments = [seg.strip() for seg in arg.split("|") if seg.strip()]
    if len(segments) < 3:
        await message.answer(
            "⚠️ Please provide a question and at least <b>2 options</b> separated by <code>|</code>.\n"
            "Example: <code>/poll Coffee or Tea? | Coffee | Tea</code>",
            parse_mode="HTML",
        )
        return

    question = segments[0]
    options = segments[1:5]

    ok_q, clean_q, err_q = validate_group_topic(question)
    if not ok_q:
        await message.answer(f"⚠️ <b>Invalid Poll Question:</b> {html.escape(err_q)}", parse_mode="HTML")
        return

    cleaned_options = []
    for opt in options:
        if len(opt) > 60:
            await message.answer("⚠️ Each poll option must be 60 characters or fewer.", parse_mode="HTML")
            return
        if "http://" in opt.lower() or "https://" in opt.lower() or "t.me/" in opt.lower():
            await message.answer("⚠️ Poll options cannot contain links or URLs.", parse_mode="HTML")
            return
        cleaned_options.append(opt)

    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>",
                parse_mode="HTML",
            )
            return
        member, group = active_res
        poll = await create_group_poll(
            session=session,
            group_id=group.id,
            creator_user_id=user_id,
            creator_nickname=member.nickname,
            question=clean_q,
            options=cleaned_options,
        )
        counts = [0] * len(cleaned_options)
        kb = get_group_poll_keyboard(poll.id, cleaned_options, counts)
        await broadcast_group_poll(
            bot=bot,
            session=session,
            group_id=group.id,
            poll=poll,
            options=cleaned_options,
            counts=counts,
            total_votes=0,
            reply_markup=kb,
        )


@router.callback_query(F.data.startswith("grp_poll_vote:"))
async def handle_group_poll_vote_callback(callback: CallbackQuery, bot: Bot) -> None:
    """Record an anonymous vote and live-refresh every member's poll card."""
    parts = callback.data.split(":")
    try:
        poll_id = int(parts[1])
        opt_idx = int(parts[2])
    except (IndexError, ValueError):
        await callback.answer("Invalid poll vote.", show_alert=True)
        return

    user_id = callback.from_user.id
    async with get_db_session() as session:
        poll, options, counts, total_votes, status = await vote_group_poll(
            session=session,
            poll_id=poll_id,
            user_id=user_id,
            option_index=opt_idx,
        )
        if not poll:
            await callback.answer(status or "Poll unavailable.", show_alert=True)
            return

        if status == "already_voted_same":
            await callback.answer("You already voted for this option!")
            return

        kb = get_group_poll_keyboard(poll.id, options, counts)
        await refresh_group_poll_messages(
            bot=bot,
            session=session,
            poll=poll,
            options=options,
            counts=counts,
            total_votes=total_votes,
            reply_markup=kb,
        )

    await callback.answer("Vote updated anonymously!" if status == "changed" else "Vote recorded anonymously!")


@router.message(Command("mute"))
async def handle_mute_command(message: Message) -> None:
    """Pause incoming group notifications without losing your seat or sticky nickname."""
    user_id = message.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>",
                parse_mode="HTML",
            )
            return
        member, group = active_res
        if getattr(member, "is_muted", False):
            await message.answer(
                f"🔕 <b>{html.escape(group.name)}</b> is already muted. Send /unmute (or any message) to resume.",
                parse_mode="HTML",
            )
            return
        await set_group_member_muted(session, group.id, user_id, True)

    await message.answer(
        f"🔕 <b>Muted {html.escape(group.name)}</b>\n\n"
        "You kept your seat and sticky nickname, and won't receive relayed messages while muted.\n"
        "• Send /unmute (or send any normal message) to resume anytime\n"
        "• Use /catchup when you're back to read the last 5 messages!",
        parse_mode="HTML",
    )


@router.message(Command("unmute"))
async def handle_unmute_command(message: Message) -> None:
    """Resume group notifications after /mute."""
    user_id = message.from_user.id
    async with get_db_session() as session:
        active_res = await get_user_active_group_member(session, user_id)
        if not active_res:
            await message.answer(
                "💬 <b>You are not currently in an active group chat.</b>",
                parse_mode="HTML",
            )
            return
        member, group = active_res
        await set_group_member_muted(session, group.id, user_id, False)
        recent = await get_recent_group_messages(session, group.id, limit=5)

    kb = None
    if recent:
        builder = InlineKeyboardBuilder()
        builder.button(text="📜 Catch Up (Last 5)", callback_data=f"grp_catchup:{group.id}")
        builder.adjust(1)
        kb = builder.as_markup()

    await message.answer(
        f"🔔 <b>Unmuted {html.escape(group.name)}!</b> You will now receive messages again.",
        reply_markup=kb,
        parse_mode="HTML",
    )


async def open_group_report_menu(
    session: AsyncSession,
    user_id: int,
    group: GroupChat,
    message: Message,
    state: FSMContext,
) -> None:
    """Display inline list of reportable participants (active + recently-left in 100-msg window)."""
    allowed, cooldown_msg = group_ai_moderator.check_anti_stampede_and_cooldown(group.id, user_id)
    if not allowed:
        await message.answer(cooldown_msg, parse_mode="HTML")
        return

    participants = await get_reportable_group_participants(
        session=session,
        group_id=group.id,
        reporter_user_id=user_id,
    )
    if not participants:
        await message.answer(
            "ℹ️ <b>No reportable participants found in this group yet.</b>",
            parse_mode="HTML",
        )
        return

    await state.set_state(GroupChatReportState.selecting_target)
    await state.update_data(report_group_id=group.id)

    kb = get_group_report_targets_keyboard(participants, group_id=group.id)
    await message.answer(
        "🚨 <b>Report Group Participant to AI Moderator</b> 🛡️\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Select the participant you are reporting (includes active members and anyone who spoke in the last 100 messages and left):\n\n"
        "🤖 <i>Note: Our Multi-Party AI Moderator evaluates the full 100-message context across all participants.</i>",
        reply_markup=kb,
        parse_mode="HTML",
    )


@router.callback_query(F.data == "grp_rep_cancel")
async def handle_group_report_cancel(callback: CallbackQuery, state: FSMContext) -> None:
    """Cancel in-group report selection."""
    await state.clear()
    try:
        await callback.message.edit_text("✅ <b>Group report cancelled.</b>", parse_mode="HTML")
    except TelegramAPIError:
        pass
    await callback.answer("Cancelled.")


@router.callback_query(F.data.startswith("grp_rep_target:"))
async def handle_group_report_target_selected(callback: CallbackQuery, state: FSMContext) -> None:
    """Prompt reporter for a quick reason button or typed explanation for the selected target."""
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
        target_uid = int(parts[2])
    except (IndexError, ValueError):
        await callback.answer("Invalid selection.", show_alert=True)
        return

    async with get_db_session() as session:
        member_rec = await get_group_member_record(session, group_id, target_uid)
        target_nick = member_rec.nickname if member_rec else "Participant"

    await state.set_state(GroupChatReportState.waiting_for_reason)
    await state.update_data(
        report_group_id=group_id,
        report_target_user_id=target_uid,
        report_target_nickname=target_nick,
    )

    safe_nick = html.escape(target_nick)
    text = (
        f"🚨 <b>Reporting: {safe_nick}</b> 🛡️\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Select a violation category below, or type a brief description of what happened:"
    )
    kb = get_group_report_reasons_keyboard(group_id=group_id, target_user_id=target_uid)
    try:
        await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML")
    except TelegramAPIError:
        await callback.message.answer(text, reply_markup=kb, parse_mode="HTML")
    await callback.answer()


_REASON_KEY_LABELS = {
    "harassment": "Harassment / Bullying",
    "hate_speech": "Hate Speech / Slurs",
    "spam_scam": "Spam / Scam",
    "nsfw_illegal": "NSFW / Illegal Content",
    "other": "Other Community Rule Violation",
}


@router.callback_query(F.data.startswith("grp_rep_reason:"))
async def handle_group_report_reason_button(callback: CallbackQuery, bot: Bot, state: FSMContext) -> None:
    """Execute multi-party AI moderation when a quick reason button is clicked."""
    parts = callback.data.split(":")
    try:
        group_id = int(parts[1])
        target_uid = int(parts[2])
        reason_key = parts[3]
    except (IndexError, ValueError):
        await callback.answer("Invalid report action.", show_alert=True)
        return

    await state.clear()
    reason_label = _REASON_KEY_LABELS.get(reason_key, "Community rule violation")
    reporter_id = callback.from_user.id

    try:
        await callback.message.edit_text(
            "🤖 <b>Multi-Party AI Safety Moderator Evaluating Group Transcript...</b>\n\n"
            "Analyzing the latest 100 messages across all participants. Please wait...",
            parse_mode="HTML",
        )
    except TelegramAPIError:
        pass
    await callback.answer()

    async with get_db_session() as session:
        _, reply_html, _ = await group_ai_moderator.run_group_moderation(
            bot=bot,
            session=session,
            group_id=group_id,
            reporter_user_id=reporter_id,
            reported_user_id=target_uid,
            reason_text=reason_label,
        )

    try:
        await callback.message.edit_text(reply_html, parse_mode="HTML")
    except TelegramAPIError:
        await callback.message.answer(reply_html, parse_mode="HTML")


@router.message(GroupChatReportState.waiting_for_reason, F.text)
async def handle_group_report_reason_text(message: Message, bot: Bot, state: FSMContext) -> None:
    """Execute multi-party AI moderation when a custom text reason is typed."""
    if message.text.strip().lower() in ("/cancel", "/stop"):
        await state.clear()
        await message.answer("✅ <b>Group report cancelled.</b>", parse_mode="HTML")
        return

    if message.text.startswith("/"):
        return

    data = await state.get_data()
    group_id = data.get("report_group_id")
    target_uid = data.get("report_target_user_id")
    await state.clear()

    if not group_id or not target_uid:
        await message.answer("⚠️ <b>Report session expired.</b> Send /report to try again.", parse_mode="HTML")
        return

    status_msg = await message.answer(
        "🤖 <b>Multi-Party AI Safety Moderator Evaluating Group Transcript...</b>\n\n"
        "Analyzing the latest 100 messages across all participants. Please wait...",
        parse_mode="HTML",
    )

    async with get_db_session() as session:
        _, reply_html, _ = await group_ai_moderator.run_group_moderation(
            bot=bot,
            session=session,
            group_id=int(group_id),
            reporter_user_id=message.from_user.id,
            reported_user_id=int(target_uid),
            reason_text=message.text.strip(),
        )

    try:
        await status_msg.edit_text(reply_html, parse_mode="HTML")
    except TelegramAPIError:
        await message.answer(reply_html, parse_mode="HTML")
