"""Handlers for optional Vibe Profile (/vibe): 15-second Mini MBTI Quiz & Interest Tags."""

import html
import logging
from typing import Optional

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import Command
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.crud import (
    clear_user_vibe_profile,
    get_or_create_user,
    update_user_vibe_profile,
)
from app.database.session import get_db_session
from app.keyboards.inline import (
    get_vibe_hub_keyboard,
    get_vibe_interests_keyboard,
    get_vibe_mbti_picker_keyboard,
    get_vibe_quiz_question_keyboard,
)
from app.services.vibe_matcher import (
    MAX_VIBE_INTERESTS,
    MBTI_ARCHETYPES,
    VIBE_INTEREST_MAP,
    evaluate_vibe_quiz_progress,
    format_vibe_quiz_breakdown_html,
    normalize_mbti,
    parse_vibe_interests,
    user_has_vibe_profile,
)

logger = logging.getLogger(__name__)
router = Router(name="vibe_router")


async def _edit_or_send(
    target: Message | CallbackQuery,
    text: str,
    reply_markup: Optional[InlineKeyboardMarkup] = None,
) -> None:
    if hasattr(target, "message") and target.message is not None and hasattr(target.message, "edit_text"):
        try:
            await target.message.edit_text(text, reply_markup=reply_markup, parse_mode="HTML")
            return
        except TelegramAPIError:
            await target.message.answer(text, reply_markup=reply_markup, parse_mode="HTML")
            return
    await target.answer(text, reply_markup=reply_markup, parse_mode="HTML")


async def build_vibe_hub_view(
    session: AsyncSession,
    user_id: int,
    username: Optional[str] = None,
    from_romance: bool = False,
) -> tuple[str, InlineKeyboardMarkup]:
    """Render the user's Vibe Profile summary text and management keyboard."""
    user = await get_or_create_user(session, user_id=user_id, username=username)
    mbti = normalize_mbti(getattr(user, "mbti_type", None))
    interests = parse_vibe_interests(getattr(user, "vibe_interests", None))
    show_on_match = getattr(user, "show_vibe_on_match", True)
    if show_on_match is None:
        show_on_match = True

    if mbti:
        arch = MBTI_ARCHETYPES.get(mbti, "")
        mbti_line = f"<code>{mbti}</code> — <i>{html.escape(arch)}</i>"
    else:
        mbti_line = "<i>Not set yet</i>"

    if interests:
        int_labels = [f"{VIBE_INTEREST_MAP[k]['emoji']} {VIBE_INTEREST_MAP[k]['label']}" for k in interests]
        int_line = ", ".join(int_labels)
    else:
        int_line = "<i>None picked yet</i>"

    vis_line = "Visible on match" if show_on_match else "Hidden (compatibility % still works silently)"

    text = (
        "✨ <b>My Vibe Profile &amp; Interests</b> 🧠\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"• <b>Personality (MBTI):</b> {mbti_line}\n"
        f"• <b>Interests ({len(interests)}/{MAX_VIBE_INTERESTS}):</b> {int_line}\n"
        f"• <b>MBTI Visibility:</b> {vis_line}\n\n"
        "🔒 <i>Privacy First: Matches only ever see your <b>compatibility %</b> and <b>shared</b> interests — never your full unshared list. Setting a Vibe never slows down wait times!</i>"
    )
    kb = get_vibe_hub_keyboard(
        has_mbti=bool(mbti),
        interests_count=len(interests),
        show_on_match=show_on_match,
        has_any_vibe=user_has_vibe_profile(user),
        from_romance=from_romance,
    )
    return text, kb


def _build_quiz_step_text(answers: str) -> str:
    prog = evaluate_vibe_quiz_progress(answers)
    q = prog["question"]
    if prog["is_tiebreaker"]:
        step_header = (
            f"⚖️ <b>Adaptive Tie-Breaker ({prog['tie_num']}/{prog['tie_total']}) — {html.escape(q['title'])}</b>"
        )
        hint = "<i>You scored evenly on this trait — pick whichever side fits you closer:</i>"
    else:
        step_header = (
            f"🧠 <b>Question {prog['step_num']}/{prog['total_core']} — {html.escape(q['title'])}</b>"
        )
        hint = "<i>Pick how strongly you lean toward A or B:</i>"

    return (
        f"{step_header}\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"{html.escape(q['question'])}\n\n"
        f"🔵 <b>A:</b> {html.escape(q['pole_a_text'])}\n"
        f"🟠 <b>B:</b> {html.escape(q['pole_b_text'])}\n\n"
        f"{hint}"
    )


def _build_interests_picker_text(selected_keys: list[str]) -> str:
    return (
        f"🎯 <b>Pick Your Interests ({len(selected_keys)}/{MAX_VIBE_INTERESTS})</b> ✨\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"Select up to <b>{MAX_VIBE_INTERESTS}</b> topics you actually enjoy talking about.\n"
        "On match, we'll highlight only the interests you and your partner <b>both</b> share!\n\n"
        "<i>Tap to toggle on/off:</i>"
    )


# ==============================================================================
# /vibe Command & Hub Callbacks
# ==============================================================================

@router.message(Command("vibe"))
async def handle_vibe_command(message: Message) -> None:
    """Open the Vibe Profile & Interests hub via /vibe."""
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
        text, kb = await build_vibe_hub_view(session, user_id=user_id, username=username)
    await message.answer(text, reply_markup=kb, parse_mode="HTML")


@router.callback_query(F.data.startswith("vibe:hub"))
async def handle_vibe_hub_callback(callback: CallbackQuery) -> None:
    """Render the Vibe Profile hub in place."""
    parts = callback.data.split(":")
    from_romance = len(parts) > 2 and parts[2] == "1"
    async with get_db_session() as session:
        text, kb = await build_vibe_hub_view(
            session,
            user_id=callback.from_user.id,
            username=callback.from_user.username,
            from_romance=from_romance,
        )
    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer()


# ==============================================================================
# Stateless 8-Question Adaptive Mini MBTI Quiz (vibe:q:<answers>:<rom_flag>)
# ==============================================================================

@router.callback_query(F.data.startswith("vibe:q:"))
async def handle_vibe_quiz_step(callback: CallbackQuery) -> None:
    """Advance through the 8-question adaptive personality quiz (plus tie-breakers if needed) statelessly."""
    parts = callback.data.split(":")
    # Support current format vibe:q:<answers>:<rom_flag> (and restart from scratch if legacy 5-part button tapped)
    if len(parts) >= 5:
        answers = ""
        from_romance = parts[4] == "1"
    else:
        answers = parts[2].strip() if len(parts) > 2 else ""
        from_romance = len(parts) > 3 and parts[3] == "1"

    prog = evaluate_vibe_quiz_progress(answers)
    if not prog["done"]:
        text = _build_quiz_step_text(answers)
        kb = get_vibe_quiz_question_keyboard(
            answers=answers,
            from_romance=from_romance,
        )
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer()
        return

    # Quiz finished! Persist MBTI & show % breakdown
    mbti = normalize_mbti(prog["mbti"])
    if not mbti:
        await callback.answer("Could not compute personality type. Please try again!", show_alert=True)
        return

    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        await get_or_create_user(session, user_id=user_id, username=username)
        user = await update_user_vibe_profile(
            session,
            user_id=user_id,
            mbti_type=mbti,
            vibe_romance_prompted=True if from_romance else None,
        )
        selected_ints = parse_vibe_interests(getattr(user, "vibe_interests", None))
        show_on_match = getattr(user, "show_vibe_on_match", True)
        if show_on_match is None:
            show_on_match = True

    arch = MBTI_ARCHETYPES.get(mbti, "")
    bars_html = format_vibe_quiz_breakdown_html(prog["breakdown"])

    if not selected_ints:
        text = (
            f"🎉 <b>Your Personality Result: <code>{mbti}</code> — {html.escape(arch)}!</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            f"{bars_html}\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            f"Now pick up to <b>{MAX_VIBE_INTERESTS} interests</b> (takes 5 seconds) so we can highlight shared topics on match:"
        )
        kb = get_vibe_interests_keyboard(selected_keys=[], from_romance=from_romance)
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer(f"Saved {mbti} — {arch}!")
        return

    int_labels = [f"{VIBE_INTEREST_MAP[k]['emoji']} {VIBE_INTEREST_MAP[k]['label']}" for k in selected_ints]
    result_text = (
        f"🎉 <b>Updated Personality Result: <code>{mbti}</code> — {html.escape(arch)}!</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"{bars_html}\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"🎯 <b>Your Interests ({len(selected_ints)}/{MAX_VIBE_INTERESTS}):</b> {', '.join(int_labels)}\n\n"
        "🔒 <i>Only compatibility % and shared interests are shown on match.</i>"
    )
    hub_kb = get_vibe_hub_keyboard(
        has_mbti=True,
        interests_count=len(selected_ints),
        show_on_match=show_on_match,
        has_any_vibe=True,
        from_romance=from_romance,
    )
    await _edit_or_send(callback, result_text, reply_markup=hub_kb)
    await callback.answer(f"Saved {mbti} — {arch}!")


# ==============================================================================
# Direct 16-Type MBTI Picker
# ==============================================================================

@router.callback_query(F.data.startswith("vibe:pick_mbti:"))
async def handle_vibe_pick_mbti_menu(callback: CallbackQuery) -> None:
    """Display the 4x4 grid of all 16 MBTI types."""
    parts = callback.data.split(":")
    from_romance = len(parts) > 2 and parts[2] == "1"
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=callback.from_user.id, username=callback.from_user.username)
        cur_mbti = normalize_mbti(getattr(user, "mbti_type", None))

    kb = get_vibe_mbti_picker_keyboard(current_mbti=cur_mbti, from_romance=from_romance)
    await _edit_or_send(
        callback,
        "🔤 <b>Select Your MBTI Personality Type</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Already know your 4-letter type? Tap it below:",
        reply_markup=kb,
    )
    await callback.answer()


@router.callback_query(F.data.startswith("vibe:set_mbti:"))
async def handle_vibe_set_mbti(callback: CallbackQuery) -> None:
    """Save a directly selected MBTI type."""
    parts = callback.data.split(":")
    raw_code = parts[2] if len(parts) > 2 else ""
    from_romance = len(parts) > 3 and parts[3] == "1"
    mbti = normalize_mbti(raw_code)
    if not mbti:
        await callback.answer("Invalid MBTI code.", show_alert=True)
        return

    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        await get_or_create_user(session, user_id=user_id, username=username)
        user = await update_user_vibe_profile(
            session,
            user_id=user_id,
            mbti_type=mbti,
            vibe_romance_prompted=True if from_romance else None,
        )
        selected_ints = parse_vibe_interests(getattr(user, "vibe_interests", None))

    arch = MBTI_ARCHETYPES.get(mbti, "")
    if from_romance and not selected_ints:
        text = (
            f"✅ <b>Saved <code>{mbti}</code> — {html.escape(arch)}!</b>\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            f"Pick up to <b>{MAX_VIBE_INTERESTS} interests</b> (optional) or tap below to start searching!"
        )
        kb = get_vibe_interests_keyboard(selected_keys=[], from_romance=True)
        await _edit_or_send(callback, text, reply_markup=kb)
        await callback.answer(f"Saved {mbti}!")
        return

    async with get_db_session() as session:
        text, kb = await build_vibe_hub_view(session, user_id=user_id, username=username, from_romance=from_romance)
    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer(f"Saved {mbti} — {arch}!")


# ==============================================================================
# Interest Tags Multi-Select Toggle (Max 5)
# ==============================================================================

@router.callback_query(F.data.startswith("vibe:interests:"))
async def handle_vibe_interests_menu(callback: CallbackQuery) -> None:
    """Open the 12-interest checkbox toggle picker."""
    parts = callback.data.split(":")
    from_romance = len(parts) > 2 and parts[2] == "1"
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=callback.from_user.id, username=callback.from_user.username)
        selected = parse_vibe_interests(getattr(user, "vibe_interests", None))

    await _edit_or_send(
        callback,
        _build_interests_picker_text(selected),
        reply_markup=get_vibe_interests_keyboard(selected, from_romance=from_romance),
    )
    await callback.answer()


@router.callback_query(F.data.startswith("vibe:int:"))
async def handle_vibe_interest_toggle(callback: CallbackQuery) -> None:
    """Toggle a single interest tag on/off (enforcing max 5)."""
    parts = callback.data.split(":")
    key = parts[2].strip().lower() if len(parts) > 2 else ""
    from_romance = len(parts) > 3 and parts[3] == "1"
    if key not in VIBE_INTEREST_MAP:
        await callback.answer("Invalid interest.", show_alert=True)
        return

    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)
        selected = parse_vibe_interests(getattr(user, "vibe_interests", None))

        if key in selected:
            selected.remove(key)
            toast = f"Removed {VIBE_INTEREST_MAP[key]['label']}"
        else:
            if len(selected) >= MAX_VIBE_INTERESTS:
                await callback.answer(
                    f"You can pick up to {MAX_VIBE_INTERESTS} interests! Untap one first to swap.",
                    show_alert=True,
                )
                return
            selected.append(key)
            toast = f"Added {VIBE_INTEREST_MAP[key]['label']} ({len(selected)}/{MAX_VIBE_INTERESTS})"

        await update_user_vibe_profile(
            session,
            user_id=user_id,
            vibe_interests=selected,
            vibe_romance_prompted=True if from_romance else None,
        )

    await _edit_or_send(
        callback,
        _build_interests_picker_text(selected),
        reply_markup=get_vibe_interests_keyboard(selected, from_romance=from_romance),
    )
    await callback.answer(toast)


# ==============================================================================
# Visibility Toggle, Clear Profile, and Optional Romance Prompt Callbacks
# ==============================================================================

@router.callback_query(F.data.startswith("vibe:toggle_vis:"))
async def handle_vibe_toggle_visibility(callback: CallbackQuery) -> None:
    """Toggle whether the user's 4-letter MBTI code is shown on match."""
    parts = callback.data.split(":")
    from_romance = len(parts) > 2 and parts[2] == "1"
    user_id = callback.from_user.id
    username = callback.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)
        cur = getattr(user, "show_vibe_on_match", True)
        if cur is None:
            cur = True
        new_val = not bool(cur)
        await update_user_vibe_profile(session, user_id=user_id, show_vibe_on_match=new_val)
        text, kb = await build_vibe_hub_view(session, user_id=user_id, username=username, from_romance=from_romance)

    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer(
        "👁️ Your MBTI type will be shown on match."
        if new_val
        else "🙈 MBTI hidden — compatibility % still works silently!"
    )


@router.callback_query(F.data.startswith("vibe:clear:"))
async def handle_vibe_clear(callback: CallbackQuery) -> None:
    """Clear MBTI and interests cleanly."""
    parts = callback.data.split(":")
    from_romance = len(parts) > 2 and parts[2] == "1"
    user_id = callback.from_user.id
    username = callback.from_user.username

    async with get_db_session() as session:
        await clear_user_vibe_profile(session, user_id=user_id)
        text, kb = await build_vibe_hub_view(session, user_id=user_id, username=username, from_romance=from_romance)

    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer("Vibe profile cleared.")


@router.callback_query(F.data == "vibe_rom_start")
async def handle_vibe_romance_start(callback: CallbackQuery) -> None:
    """Start the 8-question Personality Quiz from the optional 'Looking for romance' prompt."""
    async with get_db_session() as session:
        await get_or_create_user(session, user_id=callback.from_user.id, username=callback.from_user.username)
        await update_user_vibe_profile(session, user_id=callback.from_user.id, vibe_romance_prompted=True)

    text = _build_quiz_step_text("")
    kb = get_vibe_quiz_question_keyboard(answers="", from_romance=True)
    await _edit_or_send(callback, text, reply_markup=kb)
    await callback.answer()


@router.callback_query(F.data.in_({"vibe_rom_skip", "vibe_rom_search"}))
async def handle_vibe_romance_proceed_search(callback: CallbackQuery, bot: Bot) -> None:
    """Skip or finish Vibe setup and immediately launch Romance matchmaking."""
    from app.handlers.matchmaking import perform_search
    from app.services.matcher import SEARCH_MODE_ROMANCE, get_search_mode_label

    user_id = callback.from_user.id
    username = callback.from_user.username
    async with get_db_session() as session:
        await get_or_create_user(session, user_id=user_id, username=username)
        await update_user_vibe_profile(session, user_id=user_id, vibe_romance_prompted=True)

    mode_label = get_search_mode_label(SEARCH_MODE_ROMANCE)
    await callback.answer(f"Searching: {mode_label}")
    try:
        await callback.message.edit_text(
            f"🎯 <b>Selected Search Mode:</b> {mode_label}\n"
            "<i>Tip: /next will remember and use this mode automatically.</i>",
            parse_mode="HTML",
        )
    except TelegramAPIError:
        pass

    await perform_search(
        user_id=user_id,
        bot=bot,
        message=callback.message,
        username=username,
        mode_override=SEARCH_MODE_ROMANCE,
        allow_requeue=True,
    )
