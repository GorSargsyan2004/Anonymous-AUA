"""Group Chat Relay Service: Nickname validation, slow mode, threaded replies, and media broadcast."""

import asyncio
from collections import OrderedDict
from datetime import datetime, timezone
import hashlib
import html
import logging
import random
import re
import time
from typing import Dict, List, Optional, Set, Tuple

from aiogram import Bot
from aiogram.exceptions import (
    TelegramAPIError,
    TelegramBadRequest,
    TelegramForbiddenError,
    TelegramRetryAfter,
)
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, Message, MessageReactionUpdated
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.crud import (
    close_group_chat_by_id,
    get_active_group_members,
    get_group_chat_by_id,
    get_inactive_group_chats_for_closure,
    get_user,
    leave_group_chat,
    pop_eligible_group_waitlist_users,
    record_group_chat_message,
    set_group_member_muted,
    update_group_chat_message_content,
)
from app.database.models import (
    GroupChat,
    GroupChatMember,
    GroupChatPoll,
    get_group_category_meta,
    normalize_group_category,
)
from app.services.link_shield import URL_REGEX, link_shield

logger = logging.getLogger(__name__)

# Slow mode thresholds per user inside a group chat
TEXT_SLOW_MODE_SECONDS = 1.5
MEDIA_SLOW_MODE_SECONDS = 4.0

# Telegram caption character limit
TELEGRAM_MAX_CAPTION_LENGTH = 1024

# Group inactivity auto-close threshold (3 hours)
GROUP_INACTIVITY_TIMEOUT_SECONDS = 3 * 3600

# Reserved / impersonation nickname tokens (case-insensitive)
RESERVED_NICKNAMES: Set[str] = {
    "admin",
    "administrator",
    "moderator",
    "mod",
    "system",
    "bot",
    "staff",
    "auahub",
    "aua_hub",
    "support",
    "official",
    "owner",
    "creator",
    "security",
    "helpdesk",
}

# Basic profanity/slur filter for group names, descriptions, and nicknames
_PROFANITY_PATTERNS = re.compile(
    r"\b(?:fuck|shit|bitch|whore|slut|cunt|nigger|nigga|faggot|retard|dick|pussy|cock|asshole|porn|nsfw|csam)\b",
    re.IGNORECASE,
)

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_NICKNAME_VALID_RE = re.compile(r"^[A-Za-z0-9 _-]+$")

# Curated pool of 96 clean AdjectiveNoun nicknames
CURATED_RANDOM_NICKNAMES: List[str] = [
    "BlueFox", "CrimsonOwl", "SilverWolf", "AmberFalcon", "JadePanda",
    "GoldenHawk", "EmeraldLynx", "CobaltOtter", "VelvetRaven", "CosmicTiger",
    "LunarBear", "SolarEagle", "MysticDeer", "ShadowPuma", "CrystalSwan",
    "ArcticSeal", "ScarletFinch", "BreezeDolphin", "FrostLeopard", "SunnyKoala",
    "NeonBadger", "QuietHeron", "SwiftCheetah", "CloudAlpaca", "StormBison",
    "CoralTurtle", "IvoryCrane", "OnyxPanther", "CopperRobin", "SapphireViper",
    "RubyMantis", "VioletSparrow", "MistyJaguar", "ThunderMoose", "StarlightGazelle",
    "OceanMarlin", "ForestFerret", "DesertFennec", "GlacierPenguin", "MeadowRabbit",
    "CanyonCoyote", "ZenithCondor", "AuroraHedgehog", "EchoChameleon", "BlazePhoenix",
    "DuskWolverine", "DawnPeacock", "PrismLemur", "QuartzOcelot", "TopazMeerkat",
    "ZephyrSwallow", "NimbleSquirrel", "SilentCaracal", "BraveGrizzly", "CleverRaccoon",
    "GentleManatee", "LuckyHummingbird", "NobleStag", "WildMustang", "CalmPelican",
    "RapidKestrel", "BrightFirefly", "DeepNarwhal", "HighAlbatross", "CoolCapybara",
    "WarmWallaby", "BoldJackal", "PureUnicorn", "ZenLoris", "AstroPuffin",
    "CyberGecko", "PixelQuokka", "NovaStarling", "OrbitToucan", "PulseOrca",
    "SparkLark", "DriftOsprey", "CrestIbis", "GroveTapir", "PeakIbex",
    "RidgeCougar", "ValeBadger", "BrookMink", "FlintStoat", "SageMagpie",
    "PineMarten", "AshWren", "FernNewt", "MossDormouse", "ReedKingfisher",
    "SlateOriole", "TealShrike", "Plumjay", "MintChipmunk", "GoldFinch",
    "SilverFox", "AzureLynx", "IndigoWolf", "CoralOwl", "JadeFalcon",
]


def strip_control_chars(text: str) -> str:
    """Remove ASCII/Unicode control characters and collapse excessive whitespace."""
    cleaned = _CONTROL_CHARS_RE.sub("", text or "")
    return re.sub(r"\s+", " ", cleaned).strip()


def validate_group_name(raw_name: str) -> Tuple[bool, str, str]:
    """Validate group chat name (3-40 chars, no control chars, no URLs/profanity).

    Returns:
        (is_valid, cleaned_name, error_message)
    """
    cleaned = strip_control_chars(raw_name)
    if len(cleaned) < 3 or len(cleaned) > 40:
        return False, cleaned, "Group name must be between 3 and 40 characters."
    if URL_REGEX.search(cleaned) or "t.me/" in cleaned.lower() or "@" in cleaned:
        return False, cleaned, "Group name cannot contain links, URLs, or @handles."
    if _PROFANITY_PATTERNS.search(cleaned):
        return False, cleaned, "Group name contains prohibited language. Please keep it clean."
    return True, cleaned, ""


def validate_group_description(raw_desc: Optional[str]) -> Tuple[bool, Optional[str], str]:
    """Validate optional group chat description (up to 200 chars, no URLs/profanity).

    Returns:
        (is_valid, cleaned_description, error_message)
    """
    if not raw_desc or not raw_desc.strip():
        return True, None, ""
    cleaned = strip_control_chars(raw_desc)
    if not cleaned:
        return True, None, ""
    if len(cleaned) > 200:
        return False, cleaned, "Description must be 200 characters or fewer."
    if URL_REGEX.search(cleaned) or "t.me/" in cleaned.lower():
        return False, cleaned, "Description cannot contain external URLs or invite links."
    if _PROFANITY_PATTERNS.search(cleaned):
        return False, cleaned, "Description contains prohibited language. Please keep it clean."
    return True, cleaned, ""


def generate_unique_random_nickname(taken_lower: Optional[Set[str]] = None) -> str:
    """Pick a random AdjectiveNoun nickname guaranteed unique against taken_lower."""
    used = {n.lower() for n in (taken_lower or set())}
    available = [name for name in CURATED_RANDOM_NICKNAMES if name.lower() not in used]
    if available:
        return random.choice(available)

    # Fallback with numeric suffix
    base_pool = list(CURATED_RANDOM_NICKNAMES)
    random.shuffle(base_pool)
    for base in base_pool:
        for num in range(10, 100):
            candidate = f"{base[:18]}{num}"
            if candidate.lower() not in used:
                return candidate
    return f"Student{random.randint(1000, 9999)}"


def validate_group_nickname(
    raw_nickname: str,
    taken_lower: Optional[Set[str]] = None,
) -> Tuple[bool, str, str]:
    """Validate a custom or random group nickname.

    Rules:
    - 2 to 20 characters after trimming and stripping control characters.
    - Alphanumeric, spaces, '_', '-' only.
    - Block reserved/impersonation names (admin, moderator, mod, system, bot, staff, auahub, support, etc.).
    - Block profanity and URLs.
    - Case-insensitive uniqueness across current and past members of that group.

    Returns:
        (is_valid, cleaned_nickname, error_message)
    """
    cleaned = strip_control_chars(raw_nickname)
    if len(cleaned) < 2 or len(cleaned) > 20:
        return False, cleaned, "Nickname must be between 2 and 20 characters."

    if not _NICKNAME_VALID_RE.match(cleaned):
        return (
            False,
            cleaned,
            "Nickname can only contain letters, numbers, spaces, underscores (_), and hyphens (-).",
        )

    lower = cleaned.lower()
    compact = re.sub(r"[\s_-]+", "", lower)
    words = set(re.split(r"[\s_-]+", lower))

    if (
        lower in RESERVED_NICKNAMES
        or compact in RESERVED_NICKNAMES
        or bool(words & RESERVED_NICKNAMES)
        or any(tok in compact for tok in ("admin", "moderator", "auahub", "system", "support", "staff"))
    ):
        return (
            False,
            cleaned,
            "That nickname is reserved or resembles staff/system accounts. Please choose another nickname.",
        )

    if _PROFANITY_PATTERNS.search(cleaned):
        return False, cleaned, "Nickname contains inappropriate language. Please choose another."

    if taken_lower and lower in {n.lower() for n in taken_lower}:
        return (
            False,
            cleaned,
            "That nickname is already taken in this group (including by former members). Please choose another.",
        )

    return True, cleaned, ""


class GroupReplyBuffer:
    """Bounded in-memory ring buffer per group (max 100 entries) for threaded replies.

    Maps:
    - group_message_id -> {user_id: telegram_message_id}
    - (user_id, telegram_message_id) -> group_message_id
    """

    MAX_ENTRIES_PER_GROUP = 100

    def __init__(self) -> None:
        # group_id -> OrderedDict[group_message_id, Dict[user_id, telegram_message_id]]
        self._forward: Dict[int, "OrderedDict[int, Dict[int, int]]"] = {}
        # group_id -> Dict[(user_id, telegram_message_id), group_message_id]
        self._reverse: Dict[int, Dict[Tuple[int, int], int]] = {}

    def record_delivery(
        self,
        group_id: int,
        group_message_id: int,
        user_id: int,
        telegram_message_id: int,
    ) -> None:
        """Associate a user's Telegram message_id with a canonical group_message_id."""
        if group_id not in self._forward:
            self._forward[group_id] = OrderedDict()
            self._reverse[group_id] = {}

        fwd = self._forward[group_id]
        rev = self._reverse[group_id]

        if group_message_id not in fwd:
            if len(fwd) >= self.MAX_ENTRIES_PER_GROUP:
                oldest_gmsg_id, oldest_user_map = fwd.popitem(last=False)
                for u_id, tg_id in list(rev.keys()):
                    if rev.get((u_id, tg_id)) == oldest_gmsg_id:
                        rev.pop((u_id, tg_id), None)
            fwd[group_message_id] = {}

        fwd[group_message_id][user_id] = telegram_message_id
        rev[(user_id, telegram_message_id)] = group_message_id

    def resolve_reply_target(
        self,
        group_id: int,
        sender_user_id: int,
        replied_telegram_message_id: int,
        recipient_user_id: int,
    ) -> Optional[int]:
        """Resolve the corresponding Telegram message_id in recipient_user_id's chat."""
        rev = self._reverse.get(group_id)
        fwd = self._forward.get(group_id)
        if not rev or not fwd:
            return None
        gmsg_id = rev.get((sender_user_id, replied_telegram_message_id))
        if gmsg_id is None:
            return None
        user_map = fwd.get(gmsg_id)
        if not user_map:
            return None
        return user_map.get(recipient_user_id)

    def resolve_group_message(
        self,
        group_id: int,
        user_id: int,
        telegram_message_id: int,
    ) -> Tuple[Optional[int], Dict[int, int]]:
        """Resolve (group_message_id, {recipient_user_id: recipient_tg_message_id}) for a message in user_id's chat."""
        rev = self._reverse.get(group_id)
        fwd = self._forward.get(group_id)
        if not rev or not fwd:
            return None, {}
        gmsg_id = rev.get((user_id, telegram_message_id))
        if gmsg_id is None:
            return None, {}
        user_map = fwd.get(gmsg_id) or {}
        return gmsg_id, dict(user_map)

    def clear_group(self, group_id: int) -> None:
        """Remove all stored reply mappings for a closed group."""
        self._forward.pop(group_id, None)
        self._reverse.pop(group_id, None)

    def clear_all_for_testing(self) -> None:
        """Reset all in-memory buffers for test isolation."""
        self._forward.clear()
        self._reverse.clear()


class GroupSlowModeTracker:
    """Enforces per-sender slow mode inside groups (1.5s text, 4s media) and tracks album rejections."""

    def __init__(self) -> None:
        # (group_id, user_id) -> last_text_timestamp
        self._last_text: Dict[Tuple[int, int], float] = {}
        # (group_id, user_id) -> last_media_timestamp
        self._last_media: Dict[Tuple[int, int], float] = {}
        # Set of (group_id, user_id, media_group_id) already notified
        self._notified_albums: OrderedDict[Tuple[int, int, str], float] = OrderedDict()

    def check_and_record(
        self,
        group_id: int,
        user_id: int,
        is_media: bool = False,
    ) -> Tuple[bool, float]:
        """Return (allowed, retry_after_seconds)."""
        now = time.monotonic()
        key = (group_id, user_id)
        store = self._last_media if is_media else self._last_text
        threshold = MEDIA_SLOW_MODE_SECONDS if is_media else TEXT_SLOW_MODE_SECONDS

        last_ts = store.get(key, 0.0)
        elapsed = now - last_ts
        if last_ts > 0.0 and elapsed < threshold:
            return False, round(threshold - elapsed, 1)

        store[key] = now
        return True, 0.0

    def should_notify_album_rejection(
        self,
        group_id: int,
        user_id: int,
        media_group_id: str,
    ) -> bool:
        """Return True only for the first message of a media_group_id album burst."""
        key = (group_id, user_id, str(media_group_id))
        if key in self._notified_albums:
            return False
        if len(self._notified_albums) >= 500:
            self._notified_albums.popitem(last=False)
        self._notified_albums[key] = time.monotonic()
        return True

    def clear_for_testing(self) -> None:
        self._last_text.clear()
        self._last_media.clear()
        self._notified_albums.clear()


# Deterministic color-dot palette for per-member visual readability in group chats
MEMBER_COLOR_DOTS: List[str] = [
    "🔵", "🟣", "🟢", "🟠", "🔴", "🟡", "🩵", "🩷", "🟤", "⚪",
]

# Category-aware icebreaker prompts (used by /icebreaker and welcome prompt button)
GROUP_ICEBREAKERS: Dict[str, List[str]] = {
    "discussion": [
        "What's an AUA rule or habit everyone follows that makes zero sense?",
        "Be honest: did you pick your major because you love it, or for money/parents?",
        "What's the biggest red flag in a group project teammate?",
        "If you could delete one thing about student life at AUA forever, what is it?",
        "What's a green flag that instantly makes you trust someone?",
        "Do you think most people at AUA actually like their major, or are just surviving?",
        "What's the most overrated place in Yerevan that everyone pretends to love?",
        "What's one thing people in their 20s pretend to have figured out, but nobody actually does?",
        "Would you rather have a super high-paying boring job, or an exciting job that pays half as much?",
        "What's one thing you'd tell your freshman self to stop worrying about?",
    ],
    "debate": [
        "Hot take: Attendance grades shouldn't exist. If you pass the exams, why show up?",
        "Unpopular opinion: Most group projects are just one person carrying 3 ghosts. Agree or disagree?",
        "Are university degrees still worth it in the AI era, or are we just paying for the diploma?",
        "Is it okay to stay friends with your ex, or is that always a trap?",
        "Who's worse: the friend who replies 3 days later, or the one who leaves you on seen?",
        "Hot take: Networking at uni matters way more than getting a 3.9 GPA. Fight me.",
        "Should professors be allowed to ban laptops in class, or is that stuck in 2005?",
        "8:30 AM classes vs. 6:30 PM classes — which one ruins your day more?",
        "Is ghosting ever acceptable, or is it always cowardly?",
        "Hot take: Moving abroad after graduation is overhyped compared to building a life in Yerevan. Agree or disagree?",
    ],
    "killing_time": [
        "What's the most unhinged thing you've bought online at 2 AM?",
        "What's a popular food everyone loves that you secretly think tastes terrible?",
        "If someone checked your screen time right now, which app would expose you?",
        "What's the dumbest lie you believed for way too long?",
        "If you got $10,000 today and had to spend it all in 24 hours (no saving or investing), what's your plan?",
        "What's the funniest text you accidentally sent to the wrong person?",
        "What's a totally harmless ick that instantly annoys you?",
        "If your life right now had a clickbait YouTube title, what would it be?",
        "What's the weirdest dream you still remember?",
        "Coffee, energy drinks, or pure panic — what's running your brain today?",
    ],
    "interview_ama": [
        "What's the biggest lie people believe about what you do?",
        "Be honest: what's something you messed up badly that nobody talks about?",
        "What's a question you're secretly hoping someone asks you right now?",
        "If you had to start over from zero tomorrow, what's the #1 mistake you wouldn't repeat?",
        "What's the hardest truth you learned the hard way?",
        "What's one thing about your path that looks cool from the outside, but actually sucks?",
        "What's a risky decision you made that actually paid off?",
        "Who helped you the most, and what's the best advice they gave you?",
        "What's something you used to think was huge that now feels completely pointless?",
        "If you could give everyone here one unfair shortcut you learned, what is it?",
    ],
    "confessions_vent": [
        "What's a petty thing that made you way madder than it should have this week?",
        "Be honest: what are you currently procrastinating on by being in this chat?",
        "What's something you really want to say to someone, but never actually will?",
        "What's a secret win you're proud of that you haven't bragged about yet?",
        "When was the last time you faked being fine when you were totally burnt out?",
        "What's your worst 'I really shouldn't have done that' university moment?",
        "What's something people always assume about you that is completely wrong?",
        "Do you ever feel like everyone else has their life together except you?",
        "What's the dumbest reason you skipped a class?",
        "If you could redo one decision from the past year, what would it be?",
    ],
    "study_academics": [
        "What's the latest you've ever submitted an assignment before the 11:59 PM deadline?",
        "Which AUA class humbled you the hardest?",
        "Be honest: how much of your studying happens the night before the exam?",
        "What's the worst grade you got that ended up not mattering at all?",
        "Best study spot at AUA — and which spot is way too loud to get anything done?",
        "What's a free app, AI trick, or shortcut that saved your GPA this semester?",
        "Have you ever walked into an exam knowing 20% of the material and somehow survived?",
        "What's one class everyone dreads that you actually liked (or vice versa)?",
        "Team all-nighter before the exam, or team sleep 8 hours and pray?",
        "If you could drop one required course from your major with zero consequences, which one goes?",
    ],
    "games_trivia": [
        "Two Truths and a Lie! Drop 3 facts about yourself and let the room expose the lie.",
        "Would you rather know the exact date you'll meet your soulmate, or your exact salary at 30?",
        "Would you rather lose all your photos forever, or let a random stranger read your last 20 texts?",
        "Quick game: Describe your major badly in 5 words — everyone else guesses what it is!",
        "Word chain! First word is 'DEADLINE' — reply with the first word that pops into your head.",
        "Hot gaming take: What 'legendary' game do you think is honestly overrated?",
        "Would you rather get free food for life, or free flights anywhere in the world forever?",
        "Story time: Drop one crazy opening sentence, and the next person continues the plot!",
        "Rate these 3 from 1–10: Mafia, Chess, Mario Kart.",
        "Trivia round: Someone drop a genuinely hard question — no Googling allowed!",
    ],
    "interests_fandoms": [
        "What's a super popular movie or show that you think is massively overrated?",
        "What's your biggest guilty-pleasure song or artist you'd never play on the aux?",
        "If you could erase your memory of one movie, series, or game just to experience it again, which one?",
        "Which fictional villain was actually kind of right?",
        "Drop a 10/10 song or album recommendation that almost nobody here knows.",
        "What's a weird niche topic you could rant about for 20 minutes straight?",
        "Which fictional world would you survive 10 minutes in, and which one would you thrive in?",
        "Subtitles or dubs? Spoilers okay or instant block? Drop your media hot take.",
        "What's a book, movie, or show that genuinely changed how you see life?",
        "If you had to watch only one comfort show for the rest of your life, what are you picking?",
    ],
}

ICEBREAKER_COOLDOWN_SECONDS = 60.0


def get_member_color_dot(group_id: int, user_id: int) -> str:
    """Return a deterministic color dot emoji for a member within a specific group."""
    digest = hashlib.sha256(f"{group_id}:{user_id}".encode("utf-8")).digest()
    return MEMBER_COLOR_DOTS[digest[0] % len(MEMBER_COLOR_DOTS)]


def validate_group_topic(raw_topic: str) -> Tuple[bool, str, str]:
    """Validate a group topic/prompt (3-200 chars, no URLs/profanity)."""
    cleaned = strip_control_chars(raw_topic)
    if len(cleaned) < 3 or len(cleaned) > 200:
        return False, cleaned, "Topic must be between 3 and 200 characters."
    if URL_REGEX.search(cleaned) or "t.me/" in cleaned.lower():
        return False, cleaned, "Topic cannot contain external URLs or invite links."
    if _PROFANITY_PATTERNS.search(cleaned):
        return False, cleaned, "Topic contains prohibited language. Please keep it clean."
    return True, cleaned, ""


class GroupIcebreakerTracker:
    """Per-group 60s cooldown and recent-prompt deduplication for /icebreaker."""

    def __init__(self) -> None:
        self._last_used_ts: Dict[int, float] = {}
        self._last_prompt: Dict[int, str] = {}

    def check_cooldown(self, group_id: int, cooldown_seconds: float = ICEBREAKER_COOLDOWN_SECONDS) -> Tuple[bool, int]:
        now = time.monotonic()
        last = self._last_used_ts.get(group_id, 0.0)
        if last > 0.0 and (now - last) < cooldown_seconds:
            return False, max(1, int(cooldown_seconds - (now - last)))
        return True, 0

    def pick_and_record(self, group_id: int, category: Optional[str]) -> str:
        cat_key = normalize_group_category(category)
        pool = GROUP_ICEBREAKERS.get(cat_key) or GROUP_ICEBREAKERS["discussion"]
        prev = self._last_prompt.get(group_id)
        choices = [p for p in pool if p != prev] or list(pool)
        chosen = random.choice(choices)
        self._last_used_ts[group_id] = time.monotonic()
        self._last_prompt[group_id] = chosen
        return chosen

    def clear_group(self, group_id: int) -> None:
        self._last_used_ts.pop(group_id, None)
        self._last_prompt.pop(group_id, None)

    def clear_for_testing(self) -> None:
        self._last_used_ts.clear()
        self._last_prompt.clear()


class GroupPollMessageTracker:
    """Tracks delivered Telegram message IDs for each active in-group poll so votes live-update all cards."""

    MAX_TRACKED_POLLS = 200

    def __init__(self) -> None:
        # poll_id -> Dict[user_id, telegram_message_id]
        self._poll_messages: "OrderedDict[int, Dict[int, int]]" = OrderedDict()

    def record(self, poll_id: int, user_id: int, message_id: int) -> None:
        if poll_id not in self._poll_messages:
            if len(self._poll_messages) >= self.MAX_TRACKED_POLLS:
                self._poll_messages.popitem(last=False)
            self._poll_messages[poll_id] = {}
        self._poll_messages[poll_id][user_id] = message_id

    def get_messages(self, poll_id: int) -> Dict[int, int]:
        return dict(self._poll_messages.get(poll_id, {}))

    def clear_for_testing(self) -> None:
        self._poll_messages.clear()


group_reply_buffer = GroupReplyBuffer()
group_slow_mode = GroupSlowModeTracker()
group_icebreaker_tracker = GroupIcebreakerTracker()
group_poll_tracker = GroupPollMessageTracker()


def format_group_text_message(
    nickname: str,
    raw_text: str,
    color_dot: Optional[str] = None,
    is_ama_host: bool = False,
) -> str:
    """Format a text message with optional color dot, AMA host badge, and HTML-escaped nickname attribution."""
    safe_nick = html.escape(nickname)
    safe_text = html.escape(raw_text or "")
    prefix = f"{color_dot} " if color_dot else ""
    if is_ama_host:
        return f"{prefix}<b>{safe_nick}</b> 🎙️ <i>[AMA Host]</i>:\n{safe_text}"
    return f"{prefix}<b>{safe_nick}:</b>\n{safe_text}"


def format_group_media_caption(
    nickname: str,
    raw_caption: Optional[str] = None,
    color_dot: Optional[str] = None,
    is_ama_host: bool = False,
) -> str:
    """Format an HTML caption with embedded nickname, optional color dot & AMA Host tag, truncated to 1024 chars."""
    safe_nick = html.escape(nickname)
    prefix = f"{color_dot} " if color_dot else ""
    host_tag = " 🎙️ <i>[AMA Host]</i>" if is_ama_host else ""
    header = f"{prefix}<b>{safe_nick}</b>{host_tag}"
    if not raw_caption or not raw_caption.strip():
        return header

    max_body = TELEGRAM_MAX_CAPTION_LENGTH - len(header) - 5
    trimmed_raw = raw_caption.strip()
    if len(trimmed_raw) > max_body:
        trimmed_raw = trimmed_raw[: max(0, max_body - 3)] + "..."
    safe_caption = html.escape(trimmed_raw)
    result = f"{header}\n{safe_caption}"
    if len(result) > TELEGRAM_MAX_CAPTION_LENGTH:
        # Fallback if HTML entities expanded past 1024
        raw_short = trimmed_raw[: max(0, max_body // 2)] + "..."
        result = f"{header}\n{html.escape(raw_short)}"
    return result


def format_non_captionable_attribution(
    nickname: str,
    color_dot: Optional[str] = None,
    is_ama_host: bool = False,
) -> str:
    """Format follow-up reply attribution for stickers and video notes."""
    safe_nick = html.escape(nickname)
    prefix = f"{color_dot} " if color_dot else ""
    host_tag = " 🎙️ <i>[AMA Host]</i>" if is_ama_host else ""
    return f"{prefix}👤 <b>{safe_nick}</b>{host_tag}"


def format_group_poll_html(
    question: str,
    creator_nickname: str,
    options: List[str],
    counts: List[int],
    total_votes: int,
) -> str:
    """Render an anonymous quick poll card with live percentages and visual bars."""
    safe_q = html.escape(question)
    safe_creator = html.escape(creator_nickname)
    lines = [
        f"📊 <b>Anonymous Poll</b> <i>(by {safe_creator})</i>",
        f"<b>{safe_q}</b>",
        "",
    ]
    bar_width = 8
    for idx, opt in enumerate(options):
        cnt = counts[idx] if idx < len(counts) else 0
        pct = int(round((cnt / total_votes) * 100)) if total_votes > 0 else 0
        filled = int(round((cnt / total_votes) * bar_width)) if total_votes > 0 else 0
        bar = "▓" * filled + "░" * (bar_width - filled)
        lines.append(f"<b>{idx + 1}.</b> {html.escape(opt)}")
        lines.append(f"<code>{bar}</code> {pct}% ({cnt})")
    lines.append("")
    vote_word = "vote" if total_votes == 1 else "votes"
    lines.append(f"🗳️ <i>{total_votes} anonymous {vote_word} • Tap an option to vote or change your vote</i>")
    return "\n".join(lines)


def extract_message_type_and_meta(message: Message) -> Tuple[str, Optional[str], Optional[str], bool]:
    """Determine (msg_type, text_content_for_db, telegram_file_id, is_media) from an incoming Message."""
    if getattr(message, "text", None):
        return "text", message.text, None, False

    caption = getattr(message, "caption", None)
    if getattr(message, "photo", None):
        file_id = message.photo[-1].file_id
        content = f'[Photo, caption: "{caption}"]' if caption else "[Photo]"
        return "photo", content, file_id, True

    if getattr(message, "video", None):
        file_id = message.video.file_id
        content = f'[Video, caption: "{caption}"]' if caption else "[Video]"
        return "video", content, file_id, True

    if getattr(message, "animation", None):
        file_id = message.animation.file_id
        content = f'[GIF, caption: "{caption}"]' if caption else "[GIF]"
        return "animation", content, file_id, True

    if getattr(message, "sticker", None):
        file_id = message.sticker.file_id
        emoji = getattr(message.sticker, "emoji", "") or ""
        content = f"[Sticker {emoji}]".strip()
        return "sticker", content, file_id, True

    if getattr(message, "voice", None):
        file_id = message.voice.file_id
        content = f'[Voice, caption: "{caption}"]' if caption else "[Voice]"
        return "voice", content, file_id, True

    if getattr(message, "video_note", None):
        file_id = message.video_note.file_id
        return "video_note", "[Video Note]", file_id, True

    if getattr(message, "audio", None):
        file_id = message.audio.file_id
        content = f'[Audio, caption: "{caption}"]' if caption else "[Audio]"
        return "audio", content, file_id, True

    if getattr(message, "document", None):
        file_id = message.document.file_id
        content = f'[Document, caption: "{caption}"]' if caption else "[Document]"
        return "document", content, file_id, True

    return "unknown", None, None, False


def get_group_chat_action_for_msg_type(msg_type: str) -> str:
    """Return the appropriate Telegram chat action string for a group message type."""
    if msg_type == "photo":
        return "upload_photo"
    if msg_type in ("video", "animation"):
        return "upload_video"
    if msg_type == "voice":
        return "record_voice"
    if msg_type == "video_note":
        return "record_video_note"
    if msg_type == "sticker":
        return "choose_sticker"
    if msg_type in ("document", "audio"):
        return "upload_document"
    return "typing"


async def _send_with_retry_after(coro_factory):
    """Execute a Telegram send coroutine factory, respecting RetryAfter (429) once."""
    try:
        return await coro_factory()
    except TelegramRetryAfter as e:
        wait_sec = min(float(getattr(e, "retry_after", 1.0) or 1.0), 5.0)
        await asyncio.sleep(wait_sec)
        return await coro_factory()


async def notify_group_waitlist_if_open(
    bot: Bot,
    session: AsyncSession,
    group_id: int,
) -> int:
    """If an active group now has an open slot, notify waitlisted eligible users with a 1-tap Join button."""
    group = await get_group_chat_by_id(session, group_id)
    if not group or not group.is_active:
        return 0

    waitlist_uids = await pop_eligible_group_waitlist_users(session, group_id)
    if not waitlist_uids:
        return 0

    cat_meta = get_group_category_meta(getattr(group, "category", None))
    safe_name = html.escape(group.name)
    kb = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="✅ Join Group Now", callback_data=f"grp_join:{group_id}"),
                InlineKeyboardButton(text="👁 View Details", callback_data=f"grp_view:{group_id}"),
            ]
        ]
    )
    msg_text = (
        f"🔔 <b>Spot Opened in Group Chat!</b>\n\n"
        f"{cat_meta['emoji']} <b>{safe_name}</b> now has an open seat.\n"
        f"Tap below to grab the spot before it fills up!"
    )

    notified = 0
    for uid in waitlist_uids:
        try:
            await _send_with_retry_after(
                lambda target_uid=uid: bot.send_message(
                    chat_id=target_uid,
                    text=msg_text,
                    parse_mode="HTML",
                    reply_markup=kb,
                )
            )
            notified += 1
        except Exception as e:
            logger.debug("Could not notify waitlist user %s for group %s: %s", uid, group_id, e)
    return notified


async def broadcast_group_system_message(
    bot: Bot,
    session: AsyncSession,
    group_id: int,
    html_text: str,
    exclude_user_id: Optional[int] = None,
    include_muted: bool = False,
) -> None:
    """Broadcast a system message (join, leave, AI moderation notice) to all active members of a group."""
    members = await get_active_group_members(session, group_id)
    spot_freed = False
    for m in members:
        if exclude_user_id is not None and m.user_id == exclude_user_id:
            continue
        if not include_muted and getattr(m, "is_muted", False):
            continue
        try:
            await _send_with_retry_after(
                lambda uid=m.user_id: bot.send_message(
                    chat_id=uid,
                    text=html_text,
                    parse_mode="HTML",
                )
            )
        except (TelegramForbiddenError, TelegramBadRequest) as e:
            err_msg = str(e).lower()
            if isinstance(e, TelegramForbiddenError) or any(
                tok in err_msg for tok in ("chat not found", "user is deactivated", "bot was blocked", "forbidden")
            ):
                logger.info("Deactivating unreachable group member %s in group %s: %s", m.user_id, group_id, e)
                res = await leave_group_chat(session, user_id=m.user_id, group_id=group_id)
                if res:
                    if res[3]:
                        group_reply_buffer.clear_group(group_id)
                        group_icebreaker_tracker.clear_group(group_id)
                    else:
                        spot_freed = True
        except Exception as e:
            logger.debug("Error sending system message to member %s in group %s: %s", m.user_id, group_id, e)

    if spot_freed:
        await notify_group_waitlist_if_open(bot, session, group_id)


async def broadcast_group_poll(
    bot: Bot,
    session: AsyncSession,
    group_id: int,
    poll: GroupChatPoll,
    options: List[str],
    counts: List[int],
    total_votes: int,
    reply_markup: InlineKeyboardMarkup,
) -> int:
    """Send an anonymous quick poll card to all active non-muted group members and track message IDs."""
    text_html = format_group_poll_html(
        question=poll.question,
        creator_nickname=poll.creator_nickname,
        options=options,
        counts=counts,
        total_votes=total_votes,
    )
    members = await get_active_group_members(session, group_id)
    delivered = 0
    for m in members:
        if getattr(m, "is_muted", False) and m.user_id != poll.creator_user_id:
            continue
        try:
            sent = await _send_with_retry_after(
                lambda uid=m.user_id: bot.send_message(
                    chat_id=uid,
                    text=text_html,
                    parse_mode="HTML",
                    reply_markup=reply_markup,
                )
            )
            if sent is not None and getattr(sent, "message_id", None) is not None:
                group_poll_tracker.record(poll.id, m.user_id, sent.message_id)
                delivered += 1
        except Exception as e:
            logger.debug("Could not send poll %s to member %s: %s", poll.id, m.user_id, e)
    return delivered


async def refresh_group_poll_messages(
    bot: Bot,
    session: AsyncSession,
    poll: GroupChatPoll,
    options: List[str],
    counts: List[int],
    total_votes: int,
    reply_markup: InlineKeyboardMarkup,
) -> None:
    """Live-update all tracked poll cards in the group with the latest anonymous vote counts."""
    text_html = format_group_poll_html(
        question=poll.question,
        creator_nickname=poll.creator_nickname,
        options=options,
        counts=counts,
        total_votes=total_votes,
    )
    msg_map = group_poll_tracker.get_messages(poll.id)
    if not msg_map:
        return
    active_members = await get_active_group_members(session, poll.group_id)
    active_uids = {m.user_id for m in active_members}
    for uid, mid in msg_map.items():
        if uid not in active_uids:
            continue
        try:
            await _send_with_retry_after(
                lambda target_uid=uid, target_mid=mid: bot.edit_message_text(
                    chat_id=target_uid,
                    message_id=target_mid,
                    text=text_html,
                    parse_mode="HTML",
                    reply_markup=reply_markup,
                )
            )
        except TelegramBadRequest as e:
            if "message is not modified" in str(e).lower():
                continue
            logger.debug("Could not refresh poll %s for user %s: %s", poll.id, uid, e)
        except Exception as e:
            logger.debug("Error refreshing poll %s for user %s: %s", poll.id, uid, e)


async def relay_group_message(
    bot: Bot,
    session: AsyncSession,
    group: GroupChat,
    sender_member: GroupChatMember,
    message: Message,
) -> Tuple[bool, str]:
    """Relay a text or media message from an active group member to all other active members.

    Enforces:
    - Multi-file album rejection (`media_group_id`)
    - Per-sender slow mode (1.5s text, 4s media)
    - Caption-embedded nickname for photo/video/animation/document/audio/voice
    - Two-step `reply_to_message_id` nickname follow-up for sticker/video_note
    - Threaded reply resolution across the 100-message ring buffer
    - Dead-member (`403`) automatic cleanup
    - Rolling 100-message DB persistence
    """
    group_id = group.id
    sender_id = sender_member.user_id
    nickname = sender_member.nickname

    # 1. Reject multi-file albums (media_group_id)
    media_group_id = getattr(message, "media_group_id", None)
    if media_group_id is not None:
        if group_slow_mode.should_notify_album_rejection(group_id, sender_id, str(media_group_id)):
            await message.answer(
                "Please send one photo/video at a time in group chats.",
                parse_mode="HTML",
            )
        return False, "album_rejected"

    msg_type, db_text_content, file_id, is_media = extract_message_type_and_meta(message)
    if msg_type == "unknown":
        await message.answer(
            "⚠️ Unsupported message type in group chat.",
            parse_mode="HTML",
        )
        return False, "unsupported_type"

    # 1b. Scan links with Link Shield (block IP loggers, phishing, and dangerous executable links)
    scan_res = await link_shield.scan_message(message)
    if scan_res.is_blocked:
        reason = html.escape(scan_res.block_reason or "Unsafe URL")
        reply_fn = getattr(message, "reply", None) or getattr(message, "answer", None)
        if reply_fn:
            await reply_fn(
                "🚫 <b>Message Blocked by Link Shield</b>\n\n"
                "Your message was not delivered to the group because it contains a link detected as a potential IP-tracker, phishing page, or unsafe file:\n"
                f"<code>{reason}</code>",
                parse_mode="HTML",
            )
        return False, "link_blocked"

    # 2. Check per-sender slow mode
    allowed, retry_sec = group_slow_mode.check_and_record(group_id, sender_id, is_media=is_media)
    if not allowed:
        await message.answer(
            f"⏳ <b>Slow mode:</b> Please wait {retry_sec}s before sending another {'media item' if is_media else 'message'}.",
            parse_mode="HTML",
        )
        return False, "slow_mode"

    # 2b. Auto-unmute sender if they had muted the room and now send a message
    if getattr(sender_member, "is_muted", False):
        await set_group_member_muted(session, group_id, sender_id, False)
        sender_member.is_muted = False
        try:
            await message.answer(
                "🔔 <i>Room automatically unmuted since you sent a message.</i>",
                parse_mode="HTML",
            )
        except Exception:
            pass

    # 3. Record message in DB (rolling 100 window)
    db_msg = await record_group_chat_message(
        session=session,
        group_id=group_id,
        sender_user_id=sender_id,
        sender_nickname=nickname,
        msg_type=msg_type,
        text_content=db_text_content,
        telegram_file_id=file_id,
    )

    # 4. Record sender's own Telegram message_id in the reply buffer
    sender_tg_msg_id = getattr(message, "message_id", None)
    if sender_tg_msg_id is not None:
        group_reply_buffer.record_delivery(group_id, db_msg.id, sender_id, sender_tg_msg_id)

    replied_to = getattr(message, "reply_to_message", None) or getattr(message, "external_reply", None)
    replied_tg_id = getattr(replied_to, "message_id", None) if replied_to else None

    # 5. Fetch active non-muted recipients and sender's visual attribution metadata
    active_members = await get_active_group_members(session, group_id)
    recipients = [
        m for m in active_members
        if m.user_id != sender_id and not getattr(m, "is_muted", False)
    ]

    color_dot = get_member_color_dot(group_id, sender_id)
    is_ama_host = bool(getattr(group, "ama_host_enabled", False) and sender_id == group.creator_id)

    sender_user = await get_user(session, user_id=sender_id)
    show_typing = getattr(sender_user, "show_typing", True) if sender_user is not None else True
    if show_typing is None:
        show_typing = True
    chat_action = get_group_chat_action_for_msg_type(msg_type)
    send_action_fn = getattr(bot, "send_chat_action", None)
    spot_freed = False

    for recipient in recipients:
        r_uid = recipient.user_id
        if show_typing and callable(send_action_fn):
            try:
                res_act = send_action_fn(chat_id=r_uid, action=chat_action)
                if asyncio.iscoroutine(res_act):
                    await res_act
            except Exception:
                pass
        reply_to_msg_id: Optional[int] = None
        if replied_tg_id is not None:
            reply_to_msg_id = group_reply_buffer.resolve_reply_target(
                group_id=group_id,
                sender_user_id=sender_id,
                replied_telegram_message_id=replied_tg_id,
                recipient_user_id=r_uid,
            )

        try:
            sent_msg: Optional[Message] = None
            if msg_type == "text":
                formatted_text = format_group_text_message(
                    nickname,
                    message.text or "",
                    color_dot=color_dot,
                    is_ama_host=is_ama_host,
                )
                sent_msg = await _send_with_retry_after(
                    lambda uid=r_uid, txt=formatted_text, r_id=reply_to_msg_id: bot.send_message(
                        chat_id=uid,
                        text=txt,
                        parse_mode="HTML",
                        reply_to_message_id=r_id,
                    )
                )
            elif msg_type in ("photo", "video", "animation", "document", "audio", "voice"):
                caption_html = format_group_media_caption(
                    nickname,
                    getattr(message, "caption", None),
                    color_dot=color_dot,
                    is_ama_host=is_ama_host,
                )
                if msg_type == "photo":
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, cap=caption_html, r_id=reply_to_msg_id: bot.send_photo(
                            chat_id=uid,
                            photo=fid,
                            caption=cap,
                            parse_mode="HTML",
                            reply_to_message_id=r_id,
                        )
                    )
                elif msg_type == "video":
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, cap=caption_html, r_id=reply_to_msg_id: bot.send_video(
                            chat_id=uid,
                            video=fid,
                            caption=cap,
                            parse_mode="HTML",
                            reply_to_message_id=r_id,
                        )
                    )
                elif msg_type == "animation":
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, cap=caption_html, r_id=reply_to_msg_id: bot.send_animation(
                            chat_id=uid,
                            animation=fid,
                            caption=cap,
                            parse_mode="HTML",
                            reply_to_message_id=r_id,
                        )
                    )
                elif msg_type == "document":
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, cap=caption_html, r_id=reply_to_msg_id: bot.send_document(
                            chat_id=uid,
                            document=fid,
                            caption=cap,
                            parse_mode="HTML",
                            reply_to_message_id=r_id,
                        )
                    )
                elif msg_type == "audio":
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, cap=caption_html, r_id=reply_to_msg_id: bot.send_audio(
                            chat_id=uid,
                            audio=fid,
                            caption=cap,
                            parse_mode="HTML",
                            reply_to_message_id=r_id,
                        )
                    )
                elif msg_type == "voice":
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, cap=caption_html, r_id=reply_to_msg_id: bot.send_voice(
                            chat_id=uid,
                            voice=fid,
                            caption=cap,
                            parse_mode="HTML",
                            reply_to_message_id=r_id,
                        )
                    )
            elif msg_type in ("sticker", "video_note"):
                if msg_type == "sticker":
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, r_id=reply_to_msg_id: bot.send_sticker(
                            chat_id=uid,
                            sticker=fid,
                            reply_to_message_id=r_id,
                        )
                    )
                else:
                    sent_msg = await _send_with_retry_after(
                        lambda uid=r_uid, fid=file_id, r_id=reply_to_msg_id: bot.send_video_note(
                            chat_id=uid,
                            video_note=fid,
                            reply_to_message_id=r_id,
                        )
                    )

                if sent_msg is not None and getattr(sent_msg, "message_id", None) is not None:
                    # Record the sticker/video_note message_id first, then the follow-up tag message_id
                    # while keeping sent_msg.message_id as the primary forward target in fwd[db_msg.id][r_uid]
                    # so reactions on the sticker/video_note map to the sticker itself, and replies to either work!
                    tag_text = format_non_captionable_attribution(
                        nickname,
                        color_dot=color_dot,
                        is_ama_host=is_ama_host,
                    )
                    tag_msg = await _send_with_retry_after(
                        lambda uid=r_uid, txt=tag_text, m_id=sent_msg.message_id: bot.send_message(
                            chat_id=uid,
                            text=txt,
                            parse_mode="HTML",
                            reply_to_message_id=m_id,
                        )
                    )
                    if tag_msg is not None and getattr(tag_msg, "message_id", None) is not None:
                        group_reply_buffer.record_delivery(group_id, db_msg.id, r_uid, tag_msg.message_id)

            if sent_msg is not None and getattr(sent_msg, "message_id", None) is not None:
                group_reply_buffer.record_delivery(group_id, db_msg.id, r_uid, sent_msg.message_id)

        except (TelegramForbiddenError, TelegramBadRequest) as e:
            err_msg = str(e).lower()
            if isinstance(e, TelegramForbiddenError) or any(
                tok in err_msg for tok in ("chat not found", "user is deactivated", "bot was blocked", "forbidden")
            ):
                logger.info(
                    "Auto-deactivating dead/blocked group member %s in group %s: %s",
                    r_uid,
                    group_id,
                    e,
                )
                leave_res = await leave_group_chat(session, user_id=r_uid, group_id=group_id)
                if leave_res:
                    if leave_res[3]:
                        group_reply_buffer.clear_group(group_id)
                        group_icebreaker_tracker.clear_group(group_id)
                    else:
                        spot_freed = True
            else:
                logger.debug("BadRequest relaying to %s in group %s: %s", r_uid, group_id, e)
        except TelegramAPIError as e:
            logger.warning("TelegramAPIError relaying to %s in group %s: %s", r_uid, group_id, e)

    if spot_freed:
        await notify_group_waitlist_if_open(bot, session, group_id)

    return True, ""


async def relay_group_edited_message(
    bot: Bot,
    session: AsyncSession,
    group: GroupChat,
    sender_member: GroupChatMember,
    message: Message,
) -> Tuple[bool, str]:
    """Relay a message edit (text or media caption) from the original sender to all group members.

    Preserves the sender's nickname header (`<b>Nickname:</b>\\n...` or `<b>Nickname</b>\\n...`),
    enforces Link Shield on the edited text/caption, and updates the rolling 100-message DB transcript.
    """
    group_id = group.id
    sender_id = sender_member.user_id
    nickname = sender_member.nickname
    edited_tg_msg_id = getattr(message, "message_id", None)
    if edited_tg_msg_id is None:
        return False, "missing_message_id"

    gmsg_id, user_msg_map = group_reply_buffer.resolve_group_message(
        group_id=group_id,
        user_id=sender_id,
        telegram_message_id=edited_tg_msg_id,
    )
    if gmsg_id is None or not user_msg_map:
        return False, "message_not_in_buffer"

    # Scan edited content with Link Shield
    scan_res = await link_shield.scan_message(message)
    if scan_res.is_blocked:
        reason = html.escape(scan_res.block_reason or "Unsafe URL")
        reply_fn = getattr(message, "reply", None) or getattr(message, "answer", None)
        if reply_fn:
            await reply_fn(
                "🚫 <b>Edit Blocked by Link Shield</b>\n\n"
                "Your edited message contains a link detected as an unsafe URL or IP-tracker:\n"
                f"<code>{reason}</code>\n\n"
                "<i>The edit was not relayed to the group.</i>",
                parse_mode="HTML",
            )
        return False, "link_blocked"

    is_text_edit = getattr(message, "text", None) is not None
    is_caption_edit = not is_text_edit and (
        getattr(message, "caption", None) is not None
        or any(
            getattr(message, attr, None) is not None
            for attr in ("photo", "video", "animation", "document", "audio", "voice")
        )
    )
    if not is_text_edit and not is_caption_edit:
        return False, "unsupported_edit_type"

    _, db_text_content, _, _ = extract_message_type_and_meta(message)
    await update_group_chat_message_content(
        session=session,
        group_id=group_id,
        group_message_id=gmsg_id,
        new_text_content=db_text_content,
    )

    active_members = await get_active_group_members(session, group_id)
    active_uids = {
        m.user_id for m in active_members
        if m.user_id != sender_id and not getattr(m, "is_muted", False)
    }

    color_dot = get_member_color_dot(group_id, sender_id)
    is_ama_host = bool(getattr(group, "ama_host_enabled", False) and sender_id == group.creator_id)
    formatted_text = (
        format_group_text_message(nickname, message.text or "", color_dot=color_dot, is_ama_host=is_ama_host)
        if is_text_edit else ""
    )
    formatted_caption = (
        format_group_media_caption(nickname, getattr(message, "caption", None), color_dot=color_dot, is_ama_host=is_ama_host)
        if is_caption_edit else ""
    )

    for r_uid, target_msg_id in user_msg_map.items():
        if r_uid == sender_id or r_uid not in active_uids:
            continue
        try:
            if is_text_edit:
                await _send_with_retry_after(
                    lambda uid=r_uid, mid=target_msg_id, txt=formatted_text: bot.edit_message_text(
                        chat_id=uid,
                        message_id=mid,
                        text=txt,
                        parse_mode="HTML",
                    )
                )
            else:
                await _send_with_retry_after(
                    lambda uid=r_uid, mid=target_msg_id, cap=formatted_caption: bot.edit_message_caption(
                        chat_id=uid,
                        message_id=mid,
                        caption=cap,
                        parse_mode="HTML",
                    )
                )
        except TelegramBadRequest as e:
            if "message is not modified" in str(e).lower():
                continue
            logger.debug("Could not edit group message for member %s in group %s: %s", r_uid, group_id, e)
        except Exception as e:
            logger.debug("Error relaying group message edit to member %s in group %s: %s", r_uid, group_id, e)

    return True, ""


async def relay_group_message_reaction(
    bot: Bot,
    session: AsyncSession,
    group: GroupChat,
    reactor_member: GroupChatMember,
    event: MessageReactionUpdated,
) -> Tuple[bool, str]:
    """Relay an emoji reaction on a group message to all other active members' copies of that message."""
    group_id = group.id
    reactor_id = reactor_member.user_id
    reacted_tg_msg_id = getattr(event, "message_id", None)
    if reacted_tg_msg_id is None:
        return False, "missing_message_id"

    gmsg_id, user_msg_map = group_reply_buffer.resolve_group_message(
        group_id=group_id,
        user_id=reactor_id,
        telegram_message_id=reacted_tg_msg_id,
    )
    if gmsg_id is None or not user_msg_map:
        return False, "message_not_in_buffer"

    active_members = await get_active_group_members(session, group_id)
    active_uids = {
        m.user_id for m in active_members
        if m.user_id != reactor_id and not getattr(m, "is_muted", False)
    }

    reaction_to_set = event.new_reaction if getattr(event, "new_reaction", None) is not None else []

    for r_uid, target_msg_id in user_msg_map.items():
        if r_uid == reactor_id or r_uid not in active_uids:
            continue
        try:
            await _send_with_retry_after(
                lambda uid=r_uid, mid=target_msg_id, rx=reaction_to_set: bot.set_message_reaction(
                    chat_id=uid,
                    message_id=mid,
                    reaction=rx,
                )
            )
        except Exception as e:
            logger.debug("Could not relay group reaction to member %s on msg %s: %s", r_uid, target_msg_id, e)

    return True, ""


async def check_and_close_inactive_group_chats(
    bot: Bot,
    session: AsyncSession,
    inactivity_seconds: int = GROUP_INACTIVITY_TIMEOUT_SECONDS,
) -> int:
    """Close any active group chats with no messages for 3 hours and notify remaining members."""
    inactive_groups = await get_inactive_group_chats_for_closure(
        session,
        inactivity_seconds=inactivity_seconds,
    )
    closed_count = 0
    for grp in inactive_groups:
        try:
            safe_name = html.escape(grp.name)
            notified_uids = await close_group_chat_by_id(session, grp.id)
            group_reply_buffer.clear_group(grp.id)
            group_icebreaker_tracker.clear_group(grp.id)
            closed_count += 1

            closure_msg = (
                f"⏳ <b>Group Chat Closed Due to Inactivity</b> 🎭\n\n"
                f"The group <b>{safe_name}</b> had no messages for 3 hours and was automatically closed.\n\n"
                "Send /groups to join or create another group chat, or /search for a 1-on-1 chat!"
            )
            for uid in notified_uids:
                try:
                    await bot.send_message(
                        chat_id=uid,
                        text=closure_msg,
                        parse_mode="HTML",
                    )
                except Exception:
                    pass
        except Exception as e:
            logger.error("Failed to auto-close inactive group chat %s: %s", grp.id, e)

    return closed_count
