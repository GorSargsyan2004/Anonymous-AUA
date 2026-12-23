"""Root Main Menu (/menu, /panel) and hierarchical UI navigation tree for Anonymous AUA Bot."""

from datetime import datetime, timezone
import html
import logging
import math
from typing import Optional

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database.crud import (
    count_active_group_members,
    count_recent_sessions_for_user,
    end_active_session,
    get_active_group_members,
    get_active_session_by_user_id,
    get_or_create_user,
    get_public_community_stats,
    get_recent_group_messages,
    get_recent_sessions_for_user,
    get_user_active_group_member,
    get_user_active_inbox,
    get_user_active_invites,
    get_user_blocks,
    pause_chat_session,
    set_group_member_muted,
    set_user_searching,
    set_user_typing_preference,
)
from app.database.models import get_group_category_meta
from app.database.session import get_db_session
from app.keyboards.inline import (
    get_blocklist_keyboard,
    get_delete_me_confirmation_keyboard,
    get_emergency_report_keyboard,
    get_feedback_keyboard,
    get_group_members_keyboard,
    get_inbox_owner_keyboard,
    get_invite_menu_keyboard,
    get_main_menu_keyboard,
    get_menu_back_keyboard,
    get_menu_chat_keyboard,
    get_menu_info_keyboard,
    get_menu_links_keyboard,
    get_menu_settings_keyboard,
    get_menu_web_keyboard,
    get_preferences_keyboard,
    get_privacy_menu_keyboard,
    get_recent_partners_keyboard,
    get_search_mode_keyboard,
    get_sex_keyboard,
)
from app.services.group_chat_service import (
    get_member_color_dot,
)
from app.services.matcher import get_default_preferences
from app.services.one_time_media import one_time_media_manager
from app.services.reply_manager import reply_manager
from app.states.states import (
    GroupChatTopicState,
    OnboardingState,
    PreferencesState,
    SuggestionState,
    VerificationState,
    WebBridgeState,
)

logger = logging.getLogger(__name__)
router = Router(name="menu_router")


async def _edit_or_send(
    target: Message | CallbackQuery,
    text: str,
    reply_markup: Optional[InlineKeyboardMarkup] = None,
    disable_web_page_preview: bool = True,
) -> None:
    """Safely edit a callback message in place, falling back to sending a new message."""
    if hasattr(target, "message") and target.message is not None and hasattr(target.message, "edit_text"):
        try:
            await target.message.edit_text(
                text,
                reply_markup=reply_markup,
                parse_mode="HTML",
                disable_web_page_preview=disable_web_page_preview,
            )
        except TelegramAPIError:
            await target.message.answer(
                text,
                reply_markup=reply_markup,
                parse_mode="HTML",
                disable_web_page_preview=disable_web_page_preview,
            )
    else:
        await target.answer(
            text,
            reply_markup=reply_markup,
            parse_mode="HTML",
            disable_web_page_preview=disable_web_page_preview,
        )


async def build_main_menu_view(
    session: AsyncSession,
    user_id: int,
    username: Optional[str] = None,
) -> tuple[str, InlineKeyboardMarkup]:
    """Build the context-aware root Main Menu text and keyboard for user_id."""
    user = await get_or_create_user(session, user_id=user_id, username=username)

    in_1on1 = user.current_partner_id is not None
    is_searching = bool(user.is_searching) and not in_1on1
    active_group_res = await get_user_active_group_member(session, user_id)

    active_group_id: Optional[int] = None
    is_group_muted = False
    is_onetime = False

    if in_1on1:
        active_session = await get_active_session_by_user_id(session, user_id)
        if active_session:
            is_onetime = one_time_media_manager.is_enabled(active_session.id, user_id)
        status_block = (
            "💬 <b>Status:</b> Active 1-on-1 Anonymous Chat\n"
            "<i>Use the quick controls below or send a message to keep chatting.</i>"
        )
    elif active_group_res is not None:
        member, group = active_group_res
        active_group_id = group.id
        is_group_muted = bool(getattr(member, "is_muted", False))
        cur_cnt = await count_active_group_members(session, group.id)
        cat_meta = get_group_category_meta(getattr(group, "category", None))
        dot = get_member_color_dot(group.id, user_id)
        mute_note = " • 🔕 <i>Muted</i>" if is_group_muted else ""
        status_block = (
            f"👥 <b>In Group:</b> {cat_meta['emoji']} <b>{html.escape(group.name)}</b> ({cur_cnt}/{group.max_participants})\n"
            f"🎭 <b>Nickname:</b> {dot} <b>{html.escape(member.nickname)}</b>{mute_note}"
        )
    elif is_searching:
        status_block = (
            "🔍 <b>Status:</b> Searching for a compatible campus partner...\n"
            "<i>You'll be connected automatically as soon as a match is found.</i>"
        )
    else:
        verif_badge = "🎓 Verified AUA Student" if getattr(user, "is_verified", False) else "⚠️ Unverified (tap Profile & Settings → Verify)"
        profile_summary = (
            f"{user.sex.capitalize()} • {user.orientation.capitalize()}"
            if (user.sex and user.orientation)
            else "Profile incomplete (send /start)"
        )
        status_block = (
            f"✨ <b>Status:</b> Ready to connect\n"
            f"👤 <b>Profile:</b> {html.escape(profile_summary)}\n"
            f"🛡️ <b>Badge:</b> {verif_badge}"
        )

    text = (
        "🏠 <b>Anonymous AUA — Main Menu</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"{status_block}\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "<i>Choose a section below — no need to memorize commands:</i>"
    )
    kb = get_main_menu_keyboard(
        in_1on1=in_1on1,
        is_searching=is_searching,
        active_group_id=active_group_id,
        is_group_muted=is_group_muted,
        is_onetime=is_onetime,
    )
    return text, kb


async def build_chat_hub_view(
    session: AsyncSession,
    user_id: int,
    username: Optional[str] = None,
) -> tuple[str, InlineKeyboardMarkup]:
    """Build the 1-on-1 Chat sub-menu text and keyboard."""
    user = await get_or_create_user(session, user_id=user_id, username=username)
    in_1on1 = user.current_partner_id is not None
    is_searching = bool(user.is_searching) and not in_1on1

    is_onetime = False
    if in_1on1:
        active_session = await get_active_session_by_user_id(session, user_id)
        if active_session:
            is_onetime = one_time_media_manager.is_enabled(active_session.id, user_id)
        state_line = "💬 <b>Current State:</b> Connected to an anonymous partner"
    elif is_searching:
        state_line = "🔍 <b>Current State:</b> Waiting in matchmaking queue"
    else:
        state_line = "✨ <b>Current State:</b> Idle — ready to search"

    mode_labels = {
        "friendship": "🤝 Making friendships",
        "killing_time": "⏳ Killing time",
        "romance": "💘 Looking for romance",
        "preferences": "⚙️ By set preferences",
    }
    cur_mode = mode_labels.get((getattr(user, "search_mode", None) or "preferences").lower(), "⚙️ By set preferences")

    text = (
        "💬 <b>1-on-1 Anonymous Chat</b> 🎭\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"{state_line}\n"
        f"🎯 <b>Last Search Mode:</b> {cur_mode}\n"
        f"🔒 <b>View-Once Media:</b> {'ON (15s self-destruct)' if is_onetime else 'OFF'}\n\n"
        "<i>Start a search, reconnect with a recent partner, or manage your blocklist:</i>"
    )
    kb = get_menu_chat_keyboard(in_1on1=in_1on1, is_searching=is_searching, is_onetime=is_onetime)
    return text, kb


async def build_settings_hub_view(
    session: AsyncSession,
    user_id: int,
    username: Optional[str] = None,
) -> tuple[str, InlineKeyboardMarkup]:
    """Build the Profile & Settings sub-menu text and keyboard."""
    user = await get_or_create_user(session, user_id=user_id, username=username)
    is_verif = bool(getattr(user, "is_verified", False))
    show_typing = getattr(user, "show_typing", True)
    if show_typing is None:
        show_typing = True

    from app.services.vibe_matcher import normalize_mbti, parse_vibe_interests

    sex_str = user.sex.capitalize() if user.sex else "Not set"
    orient_str = user.orientation.capitalize() if user.orientation else "Not set"
    verif_str = "🎓 Verified (@edu.aua.am)" if is_verif else "Not verified yet"
    typing_str = "Visible (ON)" if show_typing else "Hidden / Stealth (OFF)"
    mbti_val = normalize_mbti(getattr(user, "mbti_type", None))
    ints_val = parse_vibe_interests(getattr(user, "vibe_interests", None))
    vibe_parts = []
    if mbti_val:
        vibe_parts.append(mbti_val)
    if ints_val:
        vibe_parts.append(f"{len(ints_val)} interest{'s' if len(ints_val) != 1 else ''}")
    vibe_str = " • ".join(vibe_parts) if vibe_parts else "Not set (/vibe)"

    text = (
        "⚙️ <b>Profile & Settings</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• <b>Sex:</b> {html.escape(sex_str)}\n"
        f"• <b>Orientation:</b> {html.escape(orient_str)}\n"
        f"• <b>Vibe Profile:</b> {html.escape(vibe_str)}\n"
        f"• <b>AUA Verification:</b> {verif_str}\n"
        f"• <b>Typing Indicator:</b> {typing_str}\n\n"
        "<i>Manage your profile, vibe &amp; interests, matching filters, or account data:</i>"
    )
    kb = get_menu_settings_keyboard(is_verified=is_verif, show_typing=show_typing)
    return text, kb


# ==============================================================================
# Entry Point: /menu and /panel
# ==============================================================================

@router.message(Command("menu", "panel"))
async def handle_menu_command(message: Message, state: FSMContext) -> None:
    """Open the root Main Menu hub (/menu or /panel)."""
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
        text, kb = await build_main_menu_view(session, user_id=user_id, username=username)

    await message.answer(text, reply_markup=kb, parse_mode="HTML")


# ==============================================================================
# Tree Hub Navigation Callbacks (menu:root, menu:chat, menu:groups, menu:links, menu:web, menu:settings, menu:info)
# ==============================================================================

@router.callback_query(F.data == "menu:root")
async def handle_menu_root_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Navigate to the root Main Menu."""
    await state.clear()
    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        text, kb = await build_main_menu_view(session, user_id=user_id, username=username)
    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer()


@router.callback_query(F.data == "menu:chat")
async def handle_menu_chat_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Open the 1-on-1 Chat sub-menu."""
    await state.clear()
    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        text, kb = await build_chat_hub_view(session, user_id=user_id, username=username)
    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer()


@router.callback_query(F.data == "menu:groups")
async def handle_menu_groups_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Open the live Anonymous Group Chats browser directly from the Main Menu."""
    from app.handlers.group_chats import render_group_browser_for_user

    await state.clear()
    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)
        if getattr(user, "is_banned", False):
            await callback.answer("Access denied.", show_alert=True)
            return
        if not user.sex or not user.orientation:
            await callback.answer("Please complete /start profile setup first!", show_alert=True)
            return
        text, kb = await render_group_browser_for_user(session, user, page=1, back_callback="menu:root")

    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer()


@router.callback_query(F.data == "menu:links")
async def handle_menu_links_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Open the Inbox & Invites sub-menu."""
    await state.clear()
    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        await get_or_create_user(session, user_id=user_id, username=username)
        active_inbox = await get_user_active_inbox(session, user_id=user_id)
        active_invites = await get_user_active_invites(session, creator_id=user_id)

    inbox_status = "Active ✓" if active_inbox else "Not created yet"
    invites_count = len(active_invites)
    text = (
        "🎭 <b>Anonymous Inbox & Direct Invites</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• <b>Personal Inbox Link (/link):</b> {inbox_status}\n"
        f"• <b>Direct 1-on-1 Invites (/invite):</b> {invites_count} active\n\n"
        "• <b>Anonymous Inbox:</b> Share a link in your bio/stories to receive anonymous messages & Q&A.\n"
        "• <b>Direct Invites:</b> Share a link so someone joins a private 1-on-1 anonymous chat directly with you."
    )
    kb = get_menu_links_keyboard(has_inbox_link=bool(active_inbox), active_invites_count=invites_count)
    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer()


@router.callback_query(F.data == "menu:web")
async def handle_menu_web_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Open the AUA Hub Web integration sub-menu."""
    await state.clear()
    text = (
        "🌐 <b>AUA Hub Web Integration</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Connect your Telegram bot with <b>auahub.am</b>:\n\n"
        "• <b>Course Swap (/swap):</b> Post Have-Need swaps or giveaways to AUA Hub without registering on the site + get instant DM match alerts!\n"
        "• <b>Publish Anonymous Post:</b> Post directly to AUA Hub's Anonymous Posts feed.\n"
        "• <b>Sync Account & Inbox:</b> Link your web account, sync your anonymous inbox, and auto-verify your AUA student badge 🎓.\n"
        "• <b>Web / Tor Drop:</b> Zero-JS, zero-cookie posting portal (works on Tor Browser Safest mode)."
    )
    await _edit_or_send(callback, text, reply_markup=get_menu_web_keyboard())
    await callback.answer()


@router.callback_query(F.data == "menu:settings")
async def handle_menu_settings_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Open the Profile & Settings sub-menu."""
    await state.clear()
    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        text, kb = await build_settings_hub_view(session, user_id=user_id, username=username)
    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer()


@router.callback_query(F.data == "menu:info")
async def handle_menu_info_callback(callback: CallbackQuery, state: FSMContext) -> None:
    """Open the Stats, Safety & Help sub-menu."""
    await state.clear()
    text = (
        "📊 <b>Stats, Safety & Help</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Explore live AUA community stats, learn how your anonymity is protected, "
        "read our privacy policy, or send suggestions straight to the admins:"
    )
    await _edit_or_send(callback, text, reply_markup=get_menu_info_keyboard())
    await callback.answer()


# ==============================================================================
# Leaf Menu Actions (menu:act:*)
# ==============================================================================

@router.callback_query(F.data.startswith("menu:act:"))
async def handle_menu_action_callback(callback: CallbackQuery, bot: Bot, state: FSMContext) -> None:
    """Dispatch all leaf menu actions seamlessly with tree back-navigation."""
    parts = callback.data.split(":")
    action = parts[2] if len(parts) > 2 else ""
    extra = parts[3] if len(parts) > 3 else ""

    user_id = callback.from_user.id
    username = callback.from_user.username

    # ── 1-on-1 Chat Actions ──────────────────────────────────────────────────
    if action == "search":
        await state.clear()
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            if not user.sex or not user.orientation:
                await callback.answer("Please complete /start profile setup first!", show_alert=True)
                return
            if user.current_partner_id is not None:
                await callback.answer("You are already in an active 1-on-1 chat!", show_alert=True)
                return
            active_grp = await get_user_active_group_member(session, user_id)
            if active_grp is not None:
                await callback.answer(
                    f"You are currently in group '{active_grp[1].name}'. Leave it first!",
                    show_alert=True,
                )
                return
            cur_mode = getattr(user, "search_mode", None) or "preferences"
            is_searching = bool(user.is_searching)

        text = (
            "🔍 <b>Choose your search mode</b> 🎭\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Who would you like to connect with today?\n\n"
            "• <b>🤝 Making friendships</b> — Open to anyone looking for friends\n"
            "• <b>⏳ Killing time</b> — Open to anyone looking to pass the time\n"
            "• <b>💘 Looking for romance</b> — Strictly respects your /preferences\n"
            "• <b>⚙️ By set /preferences</b> — Matches your exact preferences"
        )
        kb = get_search_mode_keyboard(
            current_mode=cur_mode,
            is_currently_searching=is_searching,
            back_callback="menu:chat",
            back_label="« Back to 1-on-1 Chat",
        )
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer()
        return

    if action == "search_cancel":
        async with get_db_session() as session:
            await set_user_searching(session, user_id=user_id, is_searching=False)
            text, kb = await build_main_menu_view(session, user_id=user_id, username=username)
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer("Search cancelled.")
        return

    if action == "recent":
        await state.clear()
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            active_session = await get_active_session_by_user_id(session, user_id) if user.current_partner_id else None
            sessions = await get_recent_sessions_for_user(session, user_id=user_id, limit=5, offset=0)
            total_count = await count_recent_sessions_for_user(session, user_id=user_id)

        if not sessions and not active_session:
            await _edit_or_send(
                callback,
                "📜 <b>Recent Partners</b>\n\n"
                "You don't have any recent chat history yet.\n"
                "Start a conversation from <b>1-on-1 Chat → Find a Partner</b>!",
                reply_markup=get_menu_back_keyboard("menu:chat", "« 1-on-1 Chat"),
            )
            await callback.answer()
            return

        total_pages = max(1, math.ceil(total_count / 5))
        kb = get_recent_partners_keyboard(
            sessions=sessions,
            user_id=user_id,
            in_active_chat=bool(active_session),
            active_session_id=active_session.id if active_session else None,
            active_partner_id=user.current_partner_id if active_session else None,
            page=1,
            total_pages=total_pages,
            back_callback="menu:chat",
        )
        await _edit_or_send(
            callback,
            "📜 <b>Recent Partners & Reconnect</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Select a partner below to request a reconnect, update your rating, block, or report:",
            reply_markup=kb,
        )
        await callback.answer()
        return

    if action == "blocklist":
        parent = "menu:settings" if extra == "settings" else "menu:chat"
        parent_label = "« Settings" if extra == "settings" else "« 1-on-1 Chat"
        async with get_db_session() as session:
            blocks, total_count = await get_user_blocks(session, user_id=user_id, page=1, page_size=5)

        if total_count == 0:
            await _edit_or_send(
                callback,
                "📋 <b>Your Blocklist & Chapters is empty.</b>\n\n"
                "You haven't blocked any partners or closed any chapters.",
                reply_markup=get_menu_back_keyboard(parent, parent_label),
            )
            await callback.answer()
            return

        total_pages = math.ceil(total_count / 5)
        kb = get_blocklist_keyboard(
            blocks,
            page=1,
            total_pages=total_pages,
            back_callback=parent,
            back_label=parent_label,
        )
        await _edit_or_send(
            callback,
            f"📋 <b>Match Restrictions & Chapters ({total_count} total):</b>\n\n"
            "Tap any entry below to bring that partner back into your matching pool:",
            reply_markup=kb,
        )
        await callback.answer()
        return

    if action == "toggle_onetime":
        async with get_db_session() as session:
            active_session = await get_active_session_by_user_id(session, user_id)
            if not active_session:
                await callback.answer(
                    "Start a 1-on-1 chat first to toggle View-Once mode! (Tip: add #once to any photo/video caption.)",
                    show_alert=True,
                )
                return
            currently_on = one_time_media_manager.is_enabled(active_session.id, user_id)
            new_state = one_time_media_manager.set_enabled(active_session.id, user_id, not currently_on)
            if extra == "root":
                text, kb = await build_main_menu_view(session, user_id=user_id, username=username)
            else:
                text, kb = await build_chat_hub_view(session, user_id=user_id, username=username)

        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer(
            "🔒 View-Once Media enabled (15s self-destruct)." if new_state else "🔓 View-Once Media turned OFF."
        )
        return

    if action == "chat_stop":
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            if user.current_partner_id is None:
                text, kb = await build_main_menu_view(session, user_id=user_id, username=username)
                await _edit_or_send(callback, text, reply_markup=kb)
                await callback.answer("You are not in an active 1-on-1 chat.")
                return
            result = await end_active_session(session, user_id=user_id)
            if result:
                chat_session, partner_id = result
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
                await _edit_or_send(
                    callback,
                    "🛑 <b>Chat ended.</b>\n\n"
                    "How was your conversation with this partner? Leave a rating below:",
                    reply_markup=get_feedback_keyboard(chat_session.id, partner_id),
                )
        await callback.answer("Chat ended.")
        return

    if action == "chat_next":
        from app.handlers.matchmaking import perform_search

        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            if user.current_partner_id is not None:
                result = await end_active_session(session, user_id=user_id)
                if result:
                    chat_session, partner_id = result
                    await reply_manager.clear_chat(user_id, partner_id, session=session, session_id=chat_session.id)
                    one_time_media_manager.clear_session(chat_session.id)
                    try:
                        await bot.send_message(
                            chat_id=partner_id,
                            text=(
                                "⏭️ <b>Your partner skipped to the next chat.</b>\n\n"
                                "How was your conversation? Leave a rating below:"
                            ),
                            reply_markup=get_feedback_keyboard(chat_session.id, user_id),
                            parse_mode="HTML",
                        )
                    except Exception:
                        pass
            mode = getattr(user, "search_mode", None) or "preferences"
        await callback.answer("Searching for your next partner...")
        await perform_search(
            user_id=user_id,
            bot=bot,
            message=callback.message,
            username=username,
            mode_override=mode,
        )
        return

    if action == "chat_pause":
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            if user.current_partner_id is None:
                await callback.answer("You are not in an active 1-on-1 chat.", show_alert=True)
                return
            active_session = await get_active_session_by_user_id(session, user_id)
            if not active_session:
                await callback.answer("Could not pause chat.", show_alert=True)
                return
            partner_id = user.current_partner_id
            paused = await pause_chat_session(session, session_id=active_session.id)
            if not paused:
                await callback.answer("Could not pause chat.", show_alert=True)
                return
            try:
                await bot.send_message(
                    chat_id=partner_id,
                    text=(
                        "🌙 <b>Sleep Mode / Chat Paused</b>\n\n"
                        "Your partner paused the chat for the night (inactivity auto-close frozen for 24h).\n"
                        "Send any message whenever you're both ready to resume!"
                    ),
                    parse_mode="HTML",
                )
            except Exception:
                pass
            text, kb = await build_main_menu_view(session, user_id=user_id, username=username)
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer("🌙 Chat paused (24h Sleep Mode enabled)!", show_alert=True)
        return

    if action == "chat_report":
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            active_session = await get_active_session_by_user_id(session, user_id) if user.current_partner_id else None
        if not active_session or user.current_partner_id is None:
            await callback.answer("You are not in an active 1-on-1 chat.", show_alert=True)
            return
        await _edit_or_send(
            callback,
            "🚨 <b>Emergency Report & Protection</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Choose an action below to immediately disconnect and report your current partner:",
            reply_markup=get_emergency_report_keyboard(active_session.id, user.current_partner_id),
        )
        await callback.answer()
        return

    # ── Active Group Quick Actions from Main Menu ────────────────────────────
    if action == "grp_members":
        async with get_db_session() as session:
            active_res = await get_user_active_group_member(session, user_id)
            if not active_res:
                await callback.answer("You are no longer in an active group chat.", show_alert=True)
                return
            _, group = active_res
            members = await get_active_group_members(session, group.id)

        cat_meta = get_group_category_meta(getattr(group, "category", None))
        lines = [
            f"👥 <b>{html.escape(group.name)} — Active Members ({len(members)}/{group.max_participants})</b>",
            f"🏷 <b>Category:</b> {cat_meta['emoji']} {html.escape(cat_meta['label'])}",
        ]
        if getattr(group, "current_topic", None) and str(group.current_topic).strip():
            lines.append(f"📌 <b>Topic:</b> {html.escape(str(group.current_topic).strip())}")
        lines.append("━━━━━━━━━━━━━━━━━━━━━━━━━━")
        for idx, m in enumerate(members, start=1):
            dot = get_member_color_dot(group.id, m.user_id)
            host_tag = (
                " 🎙️ <i>[AMA Host]</i>"
                if getattr(group, "ama_host_enabled", False) and m.user_id == group.creator_id
                else ""
            )
            muted_tag = " 🔕 <i>(muted)</i>" if getattr(m, "is_muted", False) else ""
            you_tag = " <i>(you)</i>" if m.user_id == user_id else ""
            lines.append(f"{idx}. {dot} <b>{html.escape(m.nickname)}</b>{host_tag}{muted_tag}{you_tag}")

        kb = get_group_members_keyboard(group.id)
        kb.inline_keyboard.append(get_menu_back_keyboard("menu:root", "« Main Menu").inline_keyboard[0])
        await _edit_or_send(callback, "\n".join(lines), reply_markup=kb)
        await callback.answer()
        return

    if action == "grp_catchup":
        from app.handlers.group_chats import _format_catchup_html

        async with get_db_session() as session:
            active_res = await get_user_active_group_member(session, user_id)
            if not active_res:
                await callback.answer("You are no longer in an active group chat.", show_alert=True)
                return
            _, group = active_res
            recent = await get_recent_group_messages(session, group.id, limit=5)

        await _edit_or_send(
            callback,
            _format_catchup_html(group, recent),
            reply_markup=get_menu_back_keyboard("menu:root", "« Main Menu"),
        )
        await callback.answer()
        return

    if action == "grp_icebreaker":
        from app.handlers.group_chats import _trigger_group_icebreaker

        async with get_db_session() as session:
            active_res = await get_user_active_group_member(session, user_id)
            if not active_res:
                await callback.answer("You are no longer in an active group chat.", show_alert=True)
                return
            member, group = active_res
            ok, err = await _trigger_group_icebreaker(bot, session, group, user_id, member.nickname)
        if not ok:
            await callback.answer(err, show_alert=True)
            return
        await callback.answer("🎲 Icebreaker dropped in the room!")
        return

    if action == "grp_share":
        from app.handlers.group_chats import _build_share_invite_html

        async with get_db_session() as session:
            active_res = await get_user_active_group_member(session, user_id)
            if not active_res:
                await callback.answer("You are no longer in an active group chat.", show_alert=True)
                return
            _, group = active_res
            cnt = await count_active_group_members(session, group.id)

        await callback.message.answer(
            _build_share_invite_html(group, cnt),
            parse_mode="HTML",
            disable_web_page_preview=True,
        )
        await callback.answer("Invite link ready to forward!")
        return

    if action == "grp_topic":
        async with get_db_session() as session:
            active_res = await get_user_active_group_member(session, user_id)
            if not active_res:
                await callback.answer("You are no longer in an active group chat.", show_alert=True)
                return
            _, group = active_res
        await state.set_state(GroupChatTopicState.waiting_for_topic)
        await state.update_data(topic_group_id=group.id)
        cur = getattr(group, "current_topic", None)
        cur_line = f"📌 <b>Current Topic:</b> {html.escape(str(cur).strip())}\n\n" if cur else ""
        await _edit_or_send(
            callback,
            "📌 <b>Set Room Topic</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            f"{cur_line}"
            "Type the new topic or question to pin for everyone (3–200 chars), or tap below to go back:",
            reply_markup=get_menu_back_keyboard("menu:root", "« Cancel & Main Menu"),
        )
        await callback.answer()
        return

    if action == "grp_mute_toggle":
        async with get_db_session() as session:
            active_res = await get_user_active_group_member(session, user_id)
            if not active_res:
                await callback.answer("You are no longer in an active group chat.", show_alert=True)
                return
            member, group = active_res
            new_muted = not bool(getattr(member, "is_muted", False))
            await set_group_member_muted(session, group.id, user_id, new_muted)
            text, kb = await build_main_menu_view(session, user_id=user_id, username=username)

        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer(
            "🔕 Room muted! Send any message or tap Unmute anytime."
            if new_muted
            else "🔔 Room unmuted! You'll receive messages again."
        )
        return

    if action == "grp_poll_help":
        await _edit_or_send(
            callback,
            "📊 <b>Create an Anonymous Quick Poll</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Send a message in this format to drop a live anonymous poll into the room:\n\n"
            "<code>/poll Question | Option 1 | Option 2 | Option 3</code>\n\n"
            "• Supports <b>2 to 4</b> options separated by <code>|</code>\n"
            "• Votes are 100% anonymous — only percentages and totals are shown!\n\n"
            "<i>Example:</i>\n"
            "<code>/poll Best study spot? | Library | Pab | Home</code>",
            reply_markup=get_menu_back_keyboard("menu:root", "« Main Menu"),
        )
        await callback.answer()
        return

    if action == "grp_report":
        from app.handlers.group_chats import open_group_report_menu

        async with get_db_session() as session:
            active_res = await get_user_active_group_member(session, user_id)
            if not active_res:
                await callback.answer("You are no longer in an active group chat.", show_alert=True)
                return
            _, group = active_res
            await open_group_report_menu(session, user_id, group, callback.message, state)
        await callback.answer()
        return

    if action == "grp_leave":
        from app.handlers.group_chats import execute_leave_group_for_user

        async with get_db_session() as session:
            left = await execute_leave_group_for_user(bot, session, user_id, callback.message)
            text, kb = await build_main_menu_view(session, user_id=user_id, username=username)
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer("Left the group chat." if left else "You were not in a group.")
        return

    # ── Inbox & Invites Actions ──────────────────────────────────────────────
    if action == "inbox":
        async with get_db_session() as session:
            await get_or_create_user(session, user_id=user_id, username=username)
            active_inbox = await get_user_active_inbox(session, user_id=user_id)

        bot_info = await bot.get_me()
        bot_username = bot_info.username or "aua_anonymous_bot"

        if active_inbox:
            link_url = f"https://t.me/{bot_username}?start=msg_{active_inbox.token}"
            text = (
                "🎭 <b>Receive anonymous messages & questions!</b>\n\n"
                f"🔗 <b>Your personal link:</b>\n<code>{link_url}</code>\n\n"
                "☝️ <i>Post this link in your Telegram bio, channel, or Instagram stories!</i>\n"
                "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
                "🗑️ <i>Want to deactivate this link? Use the button below to destroy it.</i>"
            )
            kb = get_inbox_owner_keyboard(
                has_active_link=True,
                token=active_inbox.token,
                bot_username=bot_username,
                back_callback="menu:links",
                back_label="« Inbox & Invites",
            )
        else:
            text = (
                "🎭 <b>Receive anonymous messages & questions!</b>\n\n"
                "You don't currently have an active anonymous inbox link.\n\n"
                "Tap <b>➕ Generate New Link</b> below to get your personal link and start receiving anonymous messages!"
            )
            kb = get_inbox_owner_keyboard(
                has_active_link=False,
                bot_username=bot_username,
                back_callback="menu:links",
                back_label="« Inbox & Invites",
            )
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer()
        return

    if action == "invite":
        async with get_db_session() as session:
            await get_or_create_user(session, user_id=user_id, username=username)
            active_invites = await get_user_active_invites(session, creator_id=user_id)

        text = (
            "🔗 <b>Anonymous Chat Invitation Links</b> 🎭\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Invite anyone directly into a private 1-on-1 anonymous chat with you without waiting in the matchmaking queue!\n\n"
            "<b>Choose link type:</b>\n"
            "• <b>⚡ One-Time Invite:</b> Auto-expires immediately after 1 person connects.\n"
            "• <b>♾️ Persistent Invite:</b> Reusable link for your bio, channel, or groups.\n\n"
            "<i>All links can be destroyed/revoked at any time.</i>"
        )
        kb = get_invite_menu_keyboard(
            has_active=bool(active_invites),
            back_callback="menu:links",
            back_label="« Inbox & Invites",
        )
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer()
        return

    # ── AUA Hub Web Actions ──────────────────────────────────────────────────
    if action == "post":
        from app.services.chat_isolation import format_active_chat_pause_banner, get_active_chat_context

        async with get_db_session() as session:
            active_ctx = await get_active_chat_context(session, user_id=user_id)
        pause_banner = format_active_chat_pause_banner(active_ctx, "your AUA Hub Anonymous Post")
        await state.set_state(WebBridgeState.waiting_for_post_text)
        await _edit_or_send(
            callback,
            "📝 <b>Create an Anonymous Post on AUA Hub</b> 🌐\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Your message will be published anonymously in the <b>Anonymous → Posts</b> section of <b>AUA Hub</b>.\n\n"
            "🔒 <i>Your identity and Telegram account are never shown.</i>"
            f"{pause_banner}\n\n"
            "✍️ <b>Send your post text below</b> (or tap Back to cancel):",
            reply_markup=get_menu_back_keyboard("menu:web", "« Cancel & Back"),
        )
        await callback.answer()
        return

    if action == "sync":
        from app.services.chat_isolation import format_active_chat_pause_banner, get_active_chat_context

        async with get_db_session() as session:
            active_ctx = await get_active_chat_context(session, user_id=user_id)
        pause_banner = format_active_chat_pause_banner(active_ctx, "AUA Hub Account Sync")
        await state.set_state(WebBridgeState.waiting_for_sync_code)
        await _edit_or_send(
            callback,
            "🔄 <b>Sync with AUA Hub</b> 🌐\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "1. Sign in to <b>auahub.am</b> with your <code>@edu.aua.am</code> account.\n"
            "2. Open <b>Anonymous → Inbox</b> and click <b>\"Sync with the Bot\"</b>.\n"
            "3. Send the <b>6-digit sync code</b> below!\n\n"
            "🎓 <i>Syncing also auto-verifies your AUA student badge!</i>"
            f"{pause_banner}",
            reply_markup=get_menu_back_keyboard("menu:web", "« Cancel & Back"),
        )
        await callback.answer()
        return

    # ── Profile & Settings Actions ───────────────────────────────────────────
    if action == "vibe":
        from app.handlers.vibe import build_vibe_hub_view

        async with get_db_session() as session:
            text, kb = await build_vibe_hub_view(session, user_id=user_id, username=username)
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer()
        return

    if action == "preferences":
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            if user.current_partner_id is not None:
                await callback.answer("End your active 1-on-1 chat first before editing preferences!", show_alert=True)
                return
            active_grp = await get_user_active_group_member(session, user_id)
            if active_grp is not None:
                await callback.answer(
                    f"Leave your group '{active_grp[1].name}' first before editing preferences!",
                    show_alert=True,
                )
                return
            if not user.sex or not user.orientation:
                await callback.answer("Please complete your /start profile setup first!", show_alert=True)
                return

            def_sexes, def_orients = get_default_preferences(user.sex, user.orientation)
            raw_sexes = getattr(user, "custom_target_sexes", None) or user.target_sexes or ""
            raw_orients = getattr(user, "custom_target_orientations", None) or user.target_orientations or ""
            selected_sexes = [s.strip().lower() for s in raw_sexes.split(",") if s.strip()] or def_sexes
            selected_orientations = [o.strip().lower() for o in raw_orients.split(",") if o.strip()] or def_orients
            show_typing = getattr(user, "show_typing", True)
            if show_typing is None:
                show_typing = True

        await state.set_state(PreferencesState.configuring)
        await state.update_data(
            pref_sexes=selected_sexes,
            pref_orientations=selected_orientations,
            pref_show_typing=show_typing,
            is_onboarding=False,
        )
        kb = get_preferences_keyboard(
            selected_sexes=selected_sexes,
            selected_orientations=selected_orientations,
            show_typing=show_typing,
            back_callback="menu:settings",
            back_label="« Back to Settings",
        )
        await _edit_or_send(
            callback,
            "⚙️ <b>Matching Preferences</b>\n\n"
            "• Select who you want to connect with in anonymous chats.\n"
            "• Matches occur when <b>both</b> students' preferences mutually match!\n"
            "• Toggle whether your partner sees when you are typing.\n\n"
            "Tap the buttons below to toggle, then press <b>💾 Save Preferences</b>:",
            reply_markup=kb,
        )
        await callback.answer()
        return

    if action == "profile":
        cooldown_note = ""
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            if user.current_partner_id is not None:
                await callback.answer("Please end your active chat first before updating your profile!", show_alert=True)
                return
            active_grp = await get_user_active_group_member(session, user_id)
            if active_grp is not None:
                await callback.answer(
                    f"Please leave your group '{active_grp[1].name}' first before updating your profile!",
                    show_alert=True,
                )
                return
            if user.sex and user.sex_updated_at:
                now = datetime.now(timezone.utc)
                updated_at = (
                    user.sex_updated_at
                    if user.sex_updated_at.tzinfo
                    else user.sex_updated_at.replace(tzinfo=timezone.utc)
                )
                elapsed = (now - updated_at).total_seconds()
                cooldown_sec = settings.SEX_CHANGE_COOLDOWN_HOURS * 3600
                if elapsed < cooldown_sec:
                    rem = int(cooldown_sec - elapsed)
                    hours, mins = rem // 3600, (rem % 3600) // 60
                    time_str = f"{hours}h {mins}m" if hours > 0 else f"{mins}m"
                    cooldown_note = (
                        f"\n\n⏳ <b>Sex Change Cooldown:</b> {time_str} remaining. "
                        f"Re-select <b>{user.sex.capitalize()}</b> if you only want to change orientation."
                    )

        await state.set_state(OnboardingState.waiting_for_sex)
        kb = get_sex_keyboard()
        kb.inline_keyboard.append(get_menu_back_keyboard("menu:settings", "« Cancel & Settings").inline_keyboard[0])
        await _edit_or_send(
            callback,
            "👤 <b>Update Profile</b>\n\n"
            f"Select your <b>Sex</b> below:{cooldown_note}",
            reply_markup=kb,
        )
        await callback.answer()
        return

    if action == "verify":
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            if getattr(user, "is_verified", False):
                await callback.answer("Your AUA student email is already verified! 🎓", show_alert=True)
                return
        await state.set_state(VerificationState.waiting_for_email)
        await _edit_or_send(
            callback,
            "🎓 <b>Verify AUA Student Status</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Verify your student status to unlock <b>Verified-Only</b> group chats and display a verified badge!\n\n"
            "📧 <b>Please send your AUA email address</b> (<code>@edu.aua.am</code> or <code>@alumni.aua.am</code>) below:",
            reply_markup=get_menu_back_keyboard("menu:settings", "« Cancel & Settings"),
        )
        await callback.answer()
        return

    if action == "toggle_typing":
        async with get_db_session() as session:
            user = await get_or_create_user(session, user_id=user_id, username=username)
            cur = getattr(user, "show_typing", True)
            if cur is None:
                cur = True
            new_val = not bool(cur)
            await set_user_typing_preference(session, user_id=user_id, show_typing=new_val)
            text, kb = await build_settings_hub_view(session, user_id=user_id, username=username)
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer("⌨️ Typing indicator ON" if new_val else "🥷 Typing indicator OFF (Stealth)")
        return

    if action == "delete_me":
        from app.handlers.start import DELETE_ME_WARNING_TEXT

        kb = get_delete_me_confirmation_keyboard()
        kb.inline_keyboard.append(get_menu_back_keyboard("menu:settings", "« Back to Settings").inline_keyboard[0])
        await _edit_or_send(callback, DELETE_ME_WARNING_TEXT, reply_markup=kb)
        await callback.answer()
        return

    # ── Stats, Safety & Help Actions ─────────────────────────────────────────
    if action == "stats":
        async with get_db_session() as session:
            stats = await get_public_community_stats(session)

        stats_text = (
            "📊 <b>Anonymous AUA Statistics</b> 🎭\n"
            "━━━━━━━━━━━━━━━━━━━━\n\n"
            "👥 <b>Community:</b>\n"
            f"• Registered Students: <b>{stats['total_users']}</b>\n"
            f"• Active Chats: <b>{stats['active_chats']}</b>\n\n"
            "🚻 <b>Sex:</b>\n"
            f"• Male: <b>{stats['male_count']}</b>\n"
            f"• Female: <b>{stats['female_count']}</b>\n\n"
            "🧭 <b>Orientations:</b>\n"
            f"• Straight: <b>{stats['straight_count']}</b>\n"
            f"• Bisexual: <b>{stats['bisexual_count']}</b>\n"
            f"• Lesbian: <b>{stats['lesbian_count']}</b>\n"
            f"• Gay: <b>{stats['gay_count']}</b>\n"
            "━━━━━━━━━━━━━━━━━━━━\n"
            "🎭 <i>American University of Armenia • Anonymous Network</i>"
        )
        await _edit_or_send(callback, stats_text, reply_markup=get_menu_back_keyboard("menu:info", "« Stats & Help"))
        await callback.answer()
        return

    if action == "safety":
        from app.handlers.start import SAFETY_GUIDE_TEXT

        await _edit_or_send(
            callback,
            SAFETY_GUIDE_TEXT,
            reply_markup=get_menu_back_keyboard("menu:info", "« Stats & Help"),
        )
        await callback.answer()
        return

    if action == "privacy":
        from app.handlers.start import PRIVACY_OVERVIEW_TEXT

        await _edit_or_send(
            callback,
            PRIVACY_OVERVIEW_TEXT,
            reply_markup=get_privacy_menu_keyboard(back_callback="menu:info", back_label="« Stats & Help"),
        )
        await callback.answer()
        return

    if action == "help":
        from app.handlers.start import HELP_GUIDE_TEXT

        await _edit_or_send(
            callback,
            HELP_GUIDE_TEXT,
            reply_markup=get_menu_back_keyboard("menu:info", "« Stats & Help"),
        )
        await callback.answer()
        return

    if action == "suggestion":
        await state.set_state(SuggestionState.waiting_for_suggestion)
        await _edit_or_send(
            callback,
            "💡 <b>Send a Suggestion to Admins</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            "Have an idea, bug report, or feature request? Type your message below and we'll deliver it directly to AUA Hub admins:",
            reply_markup=get_menu_back_keyboard("menu:info", "« Cancel & Back"),
        )
        await callback.answer()
        return

    await callback.answer("Unknown menu action.")
