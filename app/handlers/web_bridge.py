"""AUA Hub Web Bridge handlers: /post (public indexed anonymous posts), /sync (account & inbox sync + auto-verification), and /start=getlink."""

import html
import logging

from aiogram import Bot, F, Router
from aiogram.filters import Command, CommandObject
from aiogram.fsm.context import FSMContext
from aiogram.types import Message

from app.database.crud import (
    create_or_regenerate_inbox,
    get_or_create_user,
    get_user_active_inbox,
)
from app.database.session import get_db_session
from app.database.web_crud import (
    consume_sync_code_and_link_bot,
    create_anonymous_public_post,
    get_web_user_by_telegram_id,
)
from app.keyboards.inline import (
    get_gender_mismatch_keyboard,
    get_inbox_owner_keyboard,
)
from app.services.ai_moderator import (
    TIER2_REJECTION_MESSAGE,
    gemini_moderator,
    validate_anonymous_post_tier1,
)
from app.services.gender_detector import infer_gender_from_email
from app.services.link_shield import link_shield
from app.states.states import WebBridgeState

logger = logging.getLogger(__name__)
router = Router(name="web_bridge_router")


async def _process_public_post(message: Message, raw_text: str, state: FSMContext) -> None:
    """Validate (Tier 1 & Tier 2 moderation) and publish an anonymous post to the AUA Hub Anonymous feed."""
    text = (raw_text or "").strip()

    # Tier 1: Deterministic Algorithmic Checks (Min length >= 12, vowel ratio, repetition, keyboard smash)
    tier1_ok, tier1_err = validate_anonymous_post_tier1(text)
    if not tier1_ok:
        await message.answer(tier1_err)
        return

    if len(text) > 1200:
        await message.answer(
            f"⚠️ <b>Post Too Long ({len(text)}/1200 chars)</b>\n\n"
            "Please keep your anonymous post under 1,200 characters:",
            parse_mode="HTML",
        )
        return

    # Check Link Shield for malicious/IP-logger links
    shield_res = await link_shield.scan_message(message)
    if shield_res.is_blocked:
        await message.answer(
            "🛡️ <b>Security Shield Blocked Post</b>\n\n"
            f"Your post contains a blocked or unsafe link ({html.escape(shield_res.block_reason or 'unsafe URL')}). "
            "Please remove unsafe links and try again.",
            parse_mode="HTML",
        )
        return

    user_id = message.from_user.id
    username = message.from_user.username

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=user_id, username=username)
        if getattr(user, "is_banned", False):
            await state.clear()
            await message.answer(
                "🚫 <b>Access Denied</b>\n\nYou are banned from posting.",
                parse_mode="HTML",
            )
            return

    # Tier 2: AI Content Moderation via Google Gemini API ('VALID' vs 'SPAM')
    verdict = await gemini_moderator.evaluate_anonymous_post(text)
    if verdict == "SPAM":
        await state.clear()
        logger.info("Dropped anonymous post from user %s due to Tier 2 Gemini SPAM verdict", user_id)
        await message.answer(
            TIER2_REJECTION_MESSAGE,
            parse_mode="HTML",
        )
        return

    async with get_db_session() as session:
        post = await create_anonymous_public_post(
            session=session,
            telegram_user_id=user_id,
            content_text=text,
        )

    await state.clear()
    created_str = post.created_at.strftime("%b %d, %Y • %H:%M UTC")
    preview = html.escape(post.content_text)
    await message.answer(
        f"✅ <b>Anonymous Post Published to AUA Hub!</b> 🌐\n"
        f"━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"🔢 <b>Post Index:</b> <code>#{post.id}</code>\n"
        f"🕒 <b>Date:</b> {created_str}\n\n"
        f"💬 <b>Message:</b>\n{preview}\n"
        f"━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"🔒 <i>100% Anonymous — Only your post text, index #{post.id}, and date appear on AUA Hub.</i>",
        parse_mode="HTML",
    )


@router.message(Command("post"))
async def handle_post_command(
    message: Message,
    command: CommandObject,
    state: FSMContext,
) -> None:
    """Create an indexed public anonymous post on the AUA Hub Anonymous page."""
    if command and command.args and command.args.strip():
        await _process_public_post(message, command.args.strip(), state)
        return

    from app.services.chat_isolation import format_active_chat_pause_banner, get_active_chat_context

    async with get_db_session() as ctx_session:
        active_ctx = await get_active_chat_context(ctx_session, user_id=message.from_user.id)
    pause_banner = format_active_chat_pause_banner(active_ctx, "your AUA Hub Anonymous Post")

    await state.set_state(WebBridgeState.waiting_for_post_text)
    await message.answer(
        "📝 <b>Create an Anonymous Post on AUA Hub</b> 🌐\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Your message will be published anonymously in the <b>Anonymous → Posts</b> section of <b>AUA Hub</b>.\n\n"
        "🔒 <b>What is shown publicly:</b>\n"
        "• Post Index (e.g. <code>#42</code>)\n"
        "• Your Message Text\n"
        "• Date & Time\n"
        "<i>(Your identity and Telegram account are never shown.)</i>"
        f"{pause_banner}\n\n"
        "✍️ <b>Send your post text below</b> (or /cancel to abort):",
        parse_mode="HTML",
    )


@router.message(WebBridgeState.waiting_for_post_text, F.text)
async def handle_post_text_input(message: Message, state: FSMContext) -> None:
    """Receive the text for an anonymous public post when in waiting_for_post_text state."""
    if message.text.startswith("/"):
        return
    await _process_public_post(message, message.text, state)


async def execute_sync_flow(
    message: Message,
    code: str,
    state: FSMContext,
    bot: Bot,
) -> None:
    """Consume a 6-digit sync code, link WebUser <-> Telegram User, and auto-verify student & gender status."""
    user_id = message.from_user.id
    username = message.from_user.username

    bot_info = await bot.get_me()
    bot_username = bot_info.username or "aua_anonymous_bot"

    async with get_db_session() as session:
        ok, web_user, tg_user, feedback = await consume_sync_code_and_link_bot(
            session=session,
            code=code,
            telegram_user_id=user_id,
            telegram_username=username,
            bot_username=bot_username,
        )

    if not ok or not web_user or not tg_user:
        await message.answer(
            f"⚠️ <b>Sync Failed</b>\n\n{html.escape(feedback)}\n\n"
            "Please generate a fresh code on <b>AUA Hub → Anonymous → Inbox → Sync with the Bot</b>, "
            "or send /cancel to abort.",
            parse_mode="HTML",
        )
        return

    await state.clear()

    email_str = html.escape(web_user.email)
    name_str = html.escape(web_user.name)
    inbox_link_str = html.escape(web_user.inbox_link or "")

    await message.answer(
        f"🔗 <b>Synced with AUA Hub Successfully!</b> ✨\n"
        f"━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"👤 <b>AUA Hub Account:</b> {name_str} (<code>{email_str}</code>)\n"
        f"📬 <b>Personal Inbox:</b> Connected & Synced\n"
        f"🔗 <b>Your Inbox Link:</b> <code>{inbox_link_str}</code>\n"
        f"🎓 <b>Bot Verification:</b> Verified AUA Status Active ✅\n"
        f"━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"All anonymous messages sent to your <code>/link</code> will now appear in both this bot and your <b>AUA Hub → Anonymous → Inbox</b> tab!",
        parse_mode="HTML",
    )

    # Check if auto-verification triggered a gender mismatch that requires user action
    if getattr(tg_user, "gender_mismatch", False):
        name_token, inferred = infer_gender_from_email(web_user.email)
        inferred_cap = (inferred or "other").capitalize()
        current_cap = (tg_user.sex or "other").capitalize()
        kb = get_gender_mismatch_keyboard(inferred_gender=inferred or "other")
        await message.answer(
            f"🎓 <b>AUA Email Auto-Verified via Sync — Gender Conflict Detected!</b> ⚠️\n\n"
            f"Your university email (<code>{email_str}</code>) matches name <b>{html.escape((name_token or '').capitalize())}</b> ({inferred_cap}), "
            f"but your bot profile is currently set to <b>{current_cap}</b>.\n\n"
            f"🔒 <b>Anti-Catfish Shield:</b>\n"
            f"To keep anonymous chats authentic, please resolve this below:\n"
            f"• Tap <b>Switch Profile to {inferred_cap}</b> to resolve instantly.\n"
            f"• If your name is unisex or misclassified, tap <b>Appeal to Admin</b>.",
            reply_markup=kb,
            parse_mode="HTML",
        )


@router.message(Command("sync"))
async def handle_sync_command(
    message: Message,
    command: CommandObject,
    state: FSMContext,
    bot: Bot,
) -> None:
    """Sync Telegram bot account & inbox with AUA Hub website account."""
    if command and command.args and command.args.strip():
        await execute_sync_flow(message, command.args.strip(), state, bot)
        return

    from app.services.chat_isolation import format_active_chat_pause_banner, get_active_chat_context

    async with get_db_session() as ctx_session:
        active_ctx = await get_active_chat_context(ctx_session, user_id=message.from_user.id)
    pause_banner = format_active_chat_pause_banner(active_ctx, "AUA Hub Account Sync")

    await state.set_state(WebBridgeState.waiting_for_sync_code)
    await message.answer(
        "🔄 <b>Sync with AUA Hub</b> 🌐\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Connect your Telegram bot account & personal <code>/link</code> inbox with your <b>AUA Hub</b> profile!\n\n"
        "<b>How to sync:</b>\n"
        "1. Sign in to <b>AUA Hub</b> with your <code>@edu.aua.am</code> (or <code>@alumni.aua.am</code>) account.\n"
        "2. Open <b>Anonymous → Inbox</b> and click <b>\"Sync with the Bot\"</b>.\n"
        "3. Copy the <b>6-digit sync code</b> shown on the website and send it here!\n\n"
        "🎓 <i>Bonus: Syncing with your AUA Hub account automatically verifies your student & gender status in the bot!</i>"
        f"{pause_banner}\n\n"
        "🔢 <b>Please enter your 6-digit sync code below</b> (or /cancel to abort):",
        parse_mode="HTML",
    )


@router.message(WebBridgeState.waiting_for_sync_code, F.text)
async def handle_sync_code_input(
    message: Message,
    state: FSMContext,
    bot: Bot,
) -> None:
    """Handle 6-digit sync code input when in waiting_for_sync_code state."""
    if message.text.startswith("/"):
        return
    await execute_sync_flow(message, message.text.strip(), state, bot)


async def handle_getlink_deeplink(
    message: Message,
    state: FSMContext,
    bot: Bot,
) -> None:
    """Automatically run /link and generate an active inbox link when opened from AUA Hub Profile (?start=getlink)."""
    await state.clear()
    user_id = message.from_user.id
    username = message.from_user.username

    bot_info = await bot.get_me()
    bot_username = bot_info.username or "aua_anonymous_bot"

    async with get_db_session() as session:
        await get_or_create_user(session, user_id=user_id, username=username)
        active_inbox = await get_user_active_inbox(session, user_id=user_id)
        if not active_inbox:
            active_inbox = await create_or_regenerate_inbox(session, user_id=user_id)

        link_url = f"https://t.me/{bot_username}?start=msg_{active_inbox.token}"

        # If this Telegram user is already synced with an AUA Hub account, auto-update their inbox_link too
        web_user = await get_web_user_by_telegram_id(session, telegram_user_id=user_id)
        if web_user and not web_user.inbox_link:
            web_user.inbox_link = link_url
            await session.commit()

    kb = get_inbox_owner_keyboard(has_active_link=True, token=active_inbox.token, bot_username=bot_username)
    await message.answer(
        "🎭 <b>Your Anonymous Inbox Link is Ready!</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Tap the link below to copy it, then paste it into your <b>AUA Hub → Profile → Anonymous Inbox Link</b> field and click Save:\n\n"
        f"🔗 <code>{link_url}</code>\n\n"
        "💡 <i>You can also share this link in your bio or stories to receive anonymous messages!</i>",
        reply_markup=kb,
        parse_mode="HTML",
    )


# ==============================================================================
# Zero-Web-Registration Course Swap / Have-Need Bot Flow (/swap & /haveneed)
# ==============================================================================

async def _get_or_create_tg_persistent_invite_url(
    session,
    user_id: int,
    bot_username: str,
) -> str:
    """Reuse an active persistent /invite link for `user_id` or create one."""
    from app.database.crud import create_chat_invite, get_user_active_invites

    invites = await get_user_active_invites(session, creator_id=user_id)
    for inv in invites:
        if getattr(inv, "invite_type", "") == "persistent" and getattr(inv, "is_active", True):
            return f"https://t.me/{bot_username}?start=chat_{inv.invite_code}"
    created = await create_chat_invite(session, creator_id=user_id, invite_type="persistent")
    return f"https://t.me/{bot_username}?start=chat_{created.invite_code}"


async def build_swap_hub_view(session, user_id: int, username: str | None = None):
    """Build text and inline keyboard for the Telegram /swap hub."""
    from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
    from app.database.web_crud import list_have_need_posts
    from app.services.have_need_engine import (
        extract_post_structured_data,
        summarize_items_short,
        summarize_need_short,
    )
    from app.web.server import format_schedule_times

    await get_or_create_user(session, user_id=user_id, username=username)
    synced_web = await get_web_user_by_telegram_id(session, telegram_user_id=user_id)
    my_posts = await list_have_need_posts(
        session=session,
        only_user_id=synced_web.id if synced_web else None,
        only_telegram_user_id=user_id,
        limit=10,
    )

    rows = [
        [InlineKeyboardButton(text="➕ Post New Course Swap / Giveaway", callback_data="swap:new")],
    ]
    lines = [
        "🔄 <b>AUA Hub Course Swap (Have-Need)</b>",
        "━━━━━━━━━━━━━━━━━━━━━━━━━━",
        "Post your course swap or giveaway directly to <b>auahub.am/#have-need</b> — <b>no website registration required!</b>",
        "",
        "🔔 When another student posts a matching swap, this bot sends you an <b>instant Telegram DM</b>.",
    ]

    if my_posts:
        lines.append("")
        lines.append(f"📋 <b>Your Active Listings ({len(my_posts)}):</b>")
        for p in my_posts[:6]:
            h_it, n_it, crit = extract_post_structured_data(p, format_fn=format_schedule_times)
            h_str = html.escape(summarize_items_short(h_it, "Course"))
            n_str = html.escape(summarize_need_short(n_it, crit))
            mode_tag = "🎭 Anon" if getattr(p, "is_anonymous", False) else "👤 Named"
            lines.append(f"• <code>#{p.id}</code> [{mode_tag}] <b>Have:</b> {h_str} ⇄ <b>Need:</b> {n_str}")
            rows.append(
                [
                    InlineKeyboardButton(
                        text=f"✅ Mark Swapped / Remove #{p.id}",
                        callback_data=f"swap:del:{p.id}",
                    )
                ]
            )
    else:
        lines.append("")
        lines.append("<i>You have no active swap listings right now.</i>")

    rows.append([InlineKeyboardButton(text="🌐 Open Live Board on AUA Hub ↗", url="https://auahub.am/#have-need")])
    rows.append([InlineKeyboardButton(text="« Back to AUA Hub Menu", callback_data="menu:web")])
    return "\n".join(lines), InlineKeyboardMarkup(inline_keyboard=rows)


async def _start_swap_text_prompt(target, state: FSMContext, user_id: int) -> None:
    from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup
    from app.services.chat_isolation import format_active_chat_pause_banner, get_active_chat_context

    async with get_db_session() as session:
        active_ctx = await get_active_chat_context(session, user_id=user_id)
    pause_banner = format_active_chat_pause_banner(active_ctx, "your Course Swap post")

    await state.set_state(WebBridgeState.waiting_for_swap_text)
    prompt_html = (
        "✍️ <b>Send Your Course Swap or Giveaway</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "Just type or forward it naturally like in Telegram groups (English or Armlish)!\n\n"
        "<b>Examples that work automatically:</b>\n"
        "• <code>Have: Armenian Music CHSS241 | Need: Any GenEd 12:00pm-3:30pm</code>\n"
        "• <code>Have: History 2 Safrastyan | Need: S. Manukyan</code>\n"
        "• <code>Have: Consumer Behavior | Need: Suggestions on TTH</code>\n"
        "• <code>Have: Global Health | Need: Giveaway / Dropping</code>"
        f"{pause_banner}\n\n"
        "👇 <b>Type your Have / Need message below:</b>"
    )
    kb = InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text="« Cancel", callback_data="swap:hub")]]
    )
    if isinstance(target, CallbackQuery) and target.message:
        try:
            await target.message.edit_text(prompt_html, reply_markup=kb, parse_mode="HTML")
            return
        except Exception:
            await target.message.answer(prompt_html, reply_markup=kb, parse_mode="HTML")
    else:
        await target.answer(prompt_html, reply_markup=kb, parse_mode="HTML")


async def _parse_and_preview_swap_message(message: Message, raw_text: str, state: FSMContext) -> None:
    from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
    from app.database.web_crud import get_active_semester_label, search_courses
    from app.services.have_need_engine import (
        parse_have_need_free_text,
        summarize_items_short,
        summarize_need_short,
    )
    from app.web.server import format_schedule_times

    shield_res = await link_shield.scan_message(message)
    if shield_res.is_blocked:
        await message.answer(
            "🛡️ <b>Blocked Link Detected</b>\n\nPlease remove unsafe links and try again.",
            parse_mode="HTML",
        )
        return

    async with get_db_session() as session:
        user = await get_or_create_user(session, user_id=message.from_user.id, username=message.from_user.username)
        if getattr(user, "is_banned", False):
            await state.clear()
            await message.answer("🚫 <b>Access Denied</b>", parse_mode="HTML")
            return
        sem_label = await get_active_semester_label(session)
        catalog = await search_courses(session=session, query="", semester_label=sem_label, limit=1500)

    parsed = await parse_have_need_free_text(raw_text, catalog, format_fn=format_schedule_times)
    have_items = parsed["have_items"]
    need_items = parsed["need_items"]
    criteria = parsed["need_criteria"]
    notes = parsed.get("notes") or ""

    has_open_need = bool(
        criteria.get("is_giveaway") or criteria.get("open_to_suggestions") or criteria.get("any_gened")
    )
    if not have_items or (not need_items and not has_open_need):
        await message.answer(
            "⚠️ <b>Couldn't detect both Have &amp; Need</b>\n\n"
            "Please include both lines clearly, for example:\n"
            "<code>Have: CS121 Sec A\nNeed: Suggestions (or Any GenEd / Giveaway)</code>",
            parse_mode="HTML",
        )
        return

    await state.set_state(WebBridgeState.confirming_swap_contact)
    await state.update_data(
        pending_swap={
            "have_items": have_items,
            "need_items": need_items,
            "need_criteria": criteria,
            "notes": notes,
        }
    )

    h_preview = html.escape(summarize_items_short(have_items, "Course"))
    n_preview = html.escape(summarize_need_short(need_items, criteria))
    note_preview = f"\n💬 <b>Note:</b> {html.escape(notes)}" if notes else ""

    buttons = [
        [
            InlineKeyboardButton(
                text="🎭 Publish Anonymously (/invite link)",
                callback_data="swap:pub:anon",
            )
        ]
    ]
    if message.from_user.username:
        buttons.append(
            [
                InlineKeyboardButton(
                    text=f"👤 Publish with @{message.from_user.username}",
                    callback_data="swap:pub:user",
                )
            ]
        )
    buttons.append(
        [
            InlineKeyboardButton(text="✏️ Re-type", callback_data="swap:new"),
            InlineKeyboardButton(text="❌ Cancel", callback_data="swap:hub"),
        ]
    )

    await message.answer(
        "🔍 <b>Confirm Your Course Swap Preview</b>\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"📘 <b>HAVE:</b> {h_preview}\n"
        f"📗 <b>NEED:</b> {n_preview}{note_preview}\n"
        "━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        "How should interested students contact you?",
        reply_markup=InlineKeyboardMarkup(inline_keyboard=buttons),
        parse_mode="HTML",
    )


@router.message(Command("swap", "haveneed"))
async def handle_swap_command(
    message: Message,
    command: CommandObject,
    state: FSMContext,
) -> None:
    """Open the Course Swap (Have-Need) hub or parse inline swap args directly."""
    if command and command.args and len(command.args.strip()) >= 5:
        await _parse_and_preview_swap_message(message, command.args.strip(), state)
        return
    await state.clear()
    async with get_db_session() as session:
        text, kb = await build_swap_hub_view(
            session,
            user_id=message.from_user.id,
            username=message.from_user.username,
        )
    await message.answer(text, reply_markup=kb, parse_mode="HTML", disable_web_page_preview=True)


async def handle_swap_deeplink(message: Message, state: FSMContext) -> None:
    """Handle /start=swap deep link from auahub.am/#have-need."""
    await _start_swap_text_prompt(message, state, user_id=message.from_user.id)


@router.callback_query(F.data == "swap:hub")
async def handle_swap_hub_callback(callback, state: FSMContext) -> None:
    await state.clear()
    async with get_db_session() as session:
        text, kb = await build_swap_hub_view(
            session,
            user_id=callback.from_user.id,
            username=callback.from_user.username,
        )
    if callback.message:
        try:
            await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML", disable_web_page_preview=True)
        except Exception:
            await callback.message.answer(text, reply_markup=kb, parse_mode="HTML", disable_web_page_preview=True)
    await callback.answer()


@router.callback_query(F.data == "swap:new")
async def handle_swap_new_callback(callback, state: FSMContext) -> None:
    await _start_swap_text_prompt(callback, state, user_id=callback.from_user.id)
    await callback.answer()


@router.message(WebBridgeState.waiting_for_swap_text, F.text)
async def handle_swap_text_input(message: Message, state: FSMContext) -> None:
    if message.text.startswith("/"):
        return
    await _parse_and_preview_swap_message(message, message.text.strip(), state)


@router.callback_query(F.data.in_({"swap:pub:anon", "swap:pub:user"}))
async def handle_swap_publish_callback(callback, state: FSMContext, bot: Bot) -> None:
    from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
    from app.database.web_crud import create_have_need_post, list_have_need_posts
    from app.services.have_need_engine import summarize_items_short, summarize_need_short
    from app.web.server import process_have_need_matches

    data = await state.get_data()
    pending = data.get("pending_swap")
    if not isinstance(pending, dict) or not pending.get("have_items"):
        await state.clear()
        await callback.answer("Session expired — tap Post New Course Swap again.", show_alert=True)
        return

    is_anon = callback.data == "swap:pub:anon"
    user_id = callback.from_user.id
    username = callback.from_user.username

    if not is_anon and not username:
        await callback.answer("You don't have a public @username set — use Anonymous (/invite) mode!", show_alert=True)
        return

    bot_info = await bot.get_me()
    bot_username = bot_info.username or "aua_anonymous_bot"

    async with get_db_session() as session:
        tg_user = await get_or_create_user(session, user_id=user_id, username=username)
        if getattr(tg_user, "is_banned", False):
            await state.clear()
            await callback.answer("Access denied.", show_alert=True)
            return

        active_mine = await list_have_need_posts(
            session=session,
            only_telegram_user_id=user_id,
            limit=12,
        )
        if len(active_mine) >= 8:
            await callback.answer("You already have 8 active swap listings. Remove an old one first!", show_alert=True)
            return

        synced_web = await get_web_user_by_telegram_id(session, telegram_user_id=user_id)
        if is_anon:
            contact_dm = await _get_or_create_tg_persistent_invite_url(session, user_id, bot_username)
            guest_name = None
        else:
            contact_dm = f"@{username}"
            display = (callback.from_user.full_name or f"@{username}").strip()[:64]
            guest_name = None if synced_web else display

        post = await create_have_need_post(
            session=session,
            web_user_id=synced_web.id if synced_web else None,
            telegram_user_id=user_id,
            source="telegram",
            guest_name=guest_name,
            have_items=pending["have_items"],
            need_items=pending["need_items"],
            need_criteria=pending["need_criteria"],
            contact_dm=contact_dm,
            notes=pending.get("notes") or None,
            notify_email=bool(synced_web),
            is_anonymous=is_anon,
        )
        matches_count = await process_have_need_matches(
            session=session,
            post=post,
            user=synced_web,
            bot=bot,
        )

    await state.clear()
    h_str = html.escape(summarize_items_short(pending["have_items"], "Course"))
    n_str = html.escape(summarize_need_short(pending["need_items"], pending["need_criteria"]))
    match_note = (
        f"\n🎉 <b>{matches_count} matching student(s) found &amp; notified!</b> Check your messages above."
        if matches_count > 0
        else "\n🔔 <i>We'll DM you right here as soon as a matching swap is posted!</i>"
    )
    kb = InlineKeyboardMarkup(
        inline_keyboard=[
            [InlineKeyboardButton(text="🌐 View on auahub.am/#have-need ↗", url="https://auahub.am/#have-need")],
            [InlineKeyboardButton(text="📋 My Swap Listings", callback_data="swap:hub")],
        ]
    )
    done_html = (
        f"✅ <b>Course Swap #{post.id} Published to AUA Hub!</b>\n"
        f"━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
        f"📘 <b>HAVE:</b> {h_str}\n"
        f"📗 <b>NEED:</b> {n_str}\n"
        f"📩 <b>Contact:</b> {'🎭 Anonymous /invite chat' if is_anon else html.escape(contact_dm)}"
        f"{match_note}"
    )
    if callback.message:
        try:
            await callback.message.edit_text(done_html, reply_markup=kb, parse_mode="HTML", disable_web_page_preview=True)
        except Exception:
            await callback.message.answer(done_html, reply_markup=kb, parse_mode="HTML", disable_web_page_preview=True)
    await callback.answer("Published to AUA Hub!")


@router.callback_query(F.data.startswith("swap:del:"))
async def handle_swap_delete_callback(callback, state: FSMContext) -> None:
    from app.database.web_crud import delete_have_need_post

    try:
        post_id = int(callback.data.split(":")[2])
    except (IndexError, ValueError):
        await callback.answer("Invalid listing.", show_alert=True)
        return

    user_id = callback.from_user.id
    async with get_db_session() as session:
        synced_web = await get_web_user_by_telegram_id(session, telegram_user_id=user_id)
        deleted = await delete_have_need_post(
            session=session,
            post_id=post_id,
            web_user_id=synced_web.id if synced_web else None,
            telegram_user_id=user_id,
        )
        text, kb = await build_swap_hub_view(
            session,
            user_id=user_id,
            username=callback.from_user.username,
        )

    if callback.message:
        try:
            await callback.message.edit_text(text, reply_markup=kb, parse_mode="HTML", disable_web_page_preview=True)
        except Exception:
            pass
    await callback.answer("Removed listing!" if deleted else "Listing already removed.")
