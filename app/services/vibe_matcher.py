"""Vibe Profile & Compatibility Engine: Mini MBTI (4-question quiz), Interest Tags, and Match Cards."""

import html
import random
from typing import Dict, List, Optional, Tuple

MAX_VIBE_INTERESTS = 5

# All 16 MBTI types with crisp, fun archetypes
MBTI_ARCHETYPES: Dict[str, str] = {
    "INTJ": "The Architect",
    "INTP": "The Thinker",
    "ENTJ": "The Commander",
    "ENTP": "The Debater",
    "INFJ": "The Advocate",
    "INFP": "The Dreamer",
    "ENFJ": "The Protagonist",
    "ENFP": "The Spark",
    "ISTJ": "The Organizer",
    "ISFJ": "The Protector",
    "ESTJ": "The Executive",
    "ESFJ": "The Connector",
    "ISTP": "The Explorer",
    "ISFP": "The Artist",
    "ESTP": "The Dynamo",
    "ESFP": "The Entertainer",
}

MBTI_ORDERED_LIST: List[str] = list(MBTI_ARCHETYPES.keys())

# 8 practical, OEJTS-grounded core questions (2 distinct contexts per MBTI axis)
# Positive score (+2 / +1) = pole_a (E, S, T, J); Negative score (-1 / -2) = pole_b (I, N, F, P)
MINI_MBTI_QUESTIONS = [
    # Axis 0: E (+) vs I (-)
    {
        "axis": "EI",
        "pole_a": "E",
        "pole_b": "I",
        "title": "Social Battery ⚡",
        "question": "After spending 3 hours at a loud party or packed campus event, how do you actually feel?",
        "pole_a_text": "Fired up — I still want to keep hanging out",
        "pole_b_text": "Drained — I desperately need quiet alone time",
    },
    {
        "axis": "EI",
        "pole_a": "E",
        "pole_b": "I",
        "title": "In a New Group 🗣️",
        "question": "When you join a table of people you barely know, what's your natural role?",
        "pole_a_text": "Jump in, talk first, and carry the energy",
        "pole_b_text": "Observe, listen first, and speak when I have something real to say",
    },
    # Axis 1: S (+) vs N (-)
    {
        "axis": "SN",
        "pole_a": "S",
        "pole_b": "N",
        "title": "How You Learn & Explain 💡",
        "question": "When someone explains a new idea or project to you, what do you want first?",
        "pole_a_text": "Concrete examples, exact steps, and what's proven to work",
        "pole_b_text": "The big picture, underlying concept, and what it could become",
    },
    {
        "axis": "SN",
        "pole_a": "S",
        "pole_b": "N",
        "title": "Where Your Mind Goes 🔭",
        "question": "What grabs your attention more in everyday life?",
        "pole_a_text": "What's happening right now — real details, practical facts, lived experience",
        "pole_b_text": "Hidden patterns, future possibilities, and 'what if' scenarios",
    },
    # Axis 2: T (+) vs F (-)
    {
        "axis": "TF",
        "pole_a": "T",
        "pole_b": "F",
        "title": "Hard Truth vs. Harmony ⚖️",
        "question": "A close friend asks for honest feedback on something they worked hard on, but it's honestly not good. What do you do?",
        "pole_a_text": "Be direct and honest — sugarcoating won't help them improve",
        "pole_b_text": "Soften it carefully — protecting their confidence and feelings matters more",
    },
    {
        "axis": "TF",
        "pole_a": "T",
        "pole_b": "F",
        "title": "What Bothers You More 🧭",
        "question": "In an argument or tough choice, which bothers you more?",
        "pole_a_text": "Someone being illogical, inconsistent, or unfair",
        "pole_b_text": "Someone being cold, harsh, or hurting people's feelings",
    },
    # Axis 3: J (+) vs P (-)
    {
        "axis": "JP",
        "pole_a": "J",
        "pole_b": "P",
        "title": "Plans & Commitment 📅",
        "question": "You and friends are planning a weekend trip or hangout. What feels better?",
        "pole_a_text": "Locking down the time, place, and plan early so it's settled",
        "pole_b_text": "Keeping options open and deciding spontaneously based on the vibe",
    },
    {
        "axis": "JP",
        "pole_a": "J",
        "pole_b": "P",
        "title": "Deadlines & Work Style 🎯",
        "question": "How do you naturally handle university assignments and tasks?",
        "pole_a_text": "Make checklists, pace myself, and finish ahead of the deadline",
        "pole_b_text": "Work in unpredictable bursts and do my best work under deadline pressure",
    },
]

# Adaptive tie-breaker questions (asked ONLY if an axis sums to exact 0 after the 2 core questions)
MINI_MBTI_TIEBREAKERS: Dict[str, dict] = {
    "EI": {
        "axis": "EI",
        "pole_a": "E",
        "pole_b": "I",
        "title": "Tie-Breaker — Recharge Mode 🔋",
        "question": "You have an unexpected completely free day with zero plans. Which sounds better right now?",
        "pole_a_text": "Text friends immediately — I get bored spending a whole day alone",
        "pole_b_text": "Keep it to myself — uninterrupted solo time is rare gold",
    },
    "SN": {
        "axis": "SN",
        "pole_a": "S",
        "pole_b": "N",
        "title": "Tie-Breaker — Trusting Your Compass 🧠",
        "question": "When facing a brand-new situation with no instructions, what do you trust more?",
        "pole_a_text": "Past experience and what I can directly see and verify",
        "pole_b_text": "My gut hunch, abstract connections, and reading between the lines",
    },
    "TF": {
        "axis": "TF",
        "pole_a": "T",
        "pole_b": "F",
        "title": "Tie-Breaker — Core Motivation 💛",
        "question": "If you had to pick just one, which compliment hits deeper for you?",
        "pole_a_text": "'You're super sharp, capable, and always make the smartest call'",
        "pole_b_text": "'You're genuinely warm, empathetic, and make people feel understood'",
    },
    "JP": {
        "axis": "JP",
        "pole_a": "J",
        "pole_b": "P",
        "title": "Tie-Breaker — Closure vs. Freedom 🗂️",
        "question": "Which description fits your daily space & habits closer?",
        "pole_a_text": "I feel calmer once things are decided, tidy, and checked off a list",
        "pole_b_text": "Rigid routines feel suffocating — I thrive in flexible, organized chaos",
    },
}

# Stateless encoding for 4-level strength answers on core questions:
# '3' = Definitely A (+2), '2' = Mostly A (+1), '1' = Mostly B (-1), '0' = Definitely B (-2)
_CORE_ANSWER_SCORES: Dict[str, int] = {
    "3": 2,
    "2": 1,
    "1": -1,
    "0": -2,
}
_AXIS_ORDER = ("EI", "SN", "TF", "JP")
_AXIS_POLES = {
    "EI": ("E", "I"),
    "SN": ("S", "N"),
    "TF": ("T", "F"),
    "JP": ("J", "P"),
}


def _score_to_percent(abs_score: int) -> int:
    """Convert absolute axis magnitude (1..4) into a clean 58%..94% tilt indicator."""
    if abs_score >= 4:
        return 94
    if abs_score == 3:
        return 83
    if abs_score == 2:
        return 72
    return 58


def evaluate_vibe_quiz_progress(answers: str) -> dict:
    """Statelessly evaluate quiz progress from encoded `answers` string.

    Format:
    - First 8 chars: '3' (+2), '2' (+1), '1' (-1), '0' (-2) for the 8 core questions.
    - Optional trailing chars: 'a' (+1) or 'b' (-1) for each tied axis (in EI, SN, TF, JP order).
    """
    clean = (answers or "").strip()
    n_core = len(MINI_MBTI_QUESTIONS)

    if len(clean) < n_core:
        q = MINI_MBTI_QUESTIONS[len(clean)]
        return {
            "done": False,
            "is_tiebreaker": False,
            "step_index": len(clean),
            "step_num": len(clean) + 1,
            "total_core": n_core,
            "question": q,
            "answers": clean,
        }

    core_part = clean[:n_core]
    tie_part = clean[n_core:]

    axis_scores: Dict[str, int] = {ax: 0 for ax in _AXIS_ORDER}
    for idx, ch in enumerate(core_part):
        ax = MINI_MBTI_QUESTIONS[idx]["axis"]
        axis_scores[ax] += _CORE_ANSWER_SCORES.get(ch, 0)

    tied_axes = [ax for ax in _AXIS_ORDER if axis_scores[ax] == 0]

    # Apply any already-answered tie-breakers
    for tie_idx, ch in enumerate(tie_part):
        if tie_idx < len(tied_axes):
            ax = tied_axes[tie_idx]
            axis_scores[ax] += 1 if ch.lower() == "a" else -1

    # Check if there is still an unresolved tie-breaker to ask
    if len(tie_part) < len(tied_axes):
        next_ax = tied_axes[len(tie_part)]
        return {
            "done": False,
            "is_tiebreaker": True,
            "axis": next_ax,
            "tie_num": len(tie_part) + 1,
            "tie_total": len(tied_axes),
            "question": MINI_MBTI_TIEBREAKERS[next_ax],
            "answers": clean,
        }

    # All 4 axes resolved! Build final 4-letter MBTI + % breakdown
    letters: List[str] = []
    breakdown: List[dict] = []
    for ax in _AXIS_ORDER:
        pole_a, pole_b = _AXIS_POLES[ax]
        sc = axis_scores[ax]
        winner = pole_a if sc >= 0 else pole_b
        loser = pole_b if sc >= 0 else pole_a
        pct = _score_to_percent(abs(sc))
        letters.append(winner)
        breakdown.append(
            {
                "axis": ax,
                "winner": winner,
                "loser": loser,
                "percent": pct,
                "raw_score": sc,
            }
        )

    mbti = "".join(letters)
    return {
        "done": True,
        "mbti": mbti,
        "archetype": MBTI_ARCHETYPES.get(mbti, ""),
        "breakdown": breakdown,
    }


def format_vibe_quiz_breakdown_html(breakdown: List[dict]) -> str:
    """Format a compact 4-axis percentage bar summary for the quiz result card."""
    lines = []
    bar_width = 8
    for item in breakdown:
        pct = int(item["percent"])
        filled = max(4, min(bar_width, int(round((pct / 100.0) * bar_width))))
        bar = "▓" * filled + "░" * (bar_width - filled)
        lines.append(
            f"• <b>{item['winner']}</b> {pct}% <code>{bar}</code> {item['loser']}"
        )
    return "\n".join(lines)

# 12 clean interest tags with tailored match conversation starters
VIBE_INTERESTS = [
    {
        "key": "movies",
        "emoji": "🎬",
        "label": "Movies & Series",
        "starters": [
            "Ask what movie or show they wish they could watch for the first time again!",
            "Ask for their biggest hot take on a popular movie or series!",
        ],
    },
    {
        "key": "music",
        "emoji": "🎵",
        "label": "Music",
        "starters": [
            "Ask what song they've had on repeat way too many times lately!",
            "Swap a 10/10 track recommendation right away!",
        ],
    },
    {
        "key": "gaming",
        "emoji": "🎮",
        "label": "Gaming",
        "starters": [
            "Ask what game they could play for 5 hours straight without noticing!",
            "Ask which classic game they think is totally overrated!",
        ],
    },
    {
        "key": "books",
        "emoji": "📚",
        "label": "Books",
        "starters": [
            "Ask what book genuinely changed how they look at life!",
            "Ask what they're reading (or pretending to read) right now!",
        ],
    },
    {
        "key": "coffee",
        "emoji": "☕",
        "label": "Coffee & Cafes",
        "starters": [
            "Ask for their go-to coffee order and favorite underrated café in Yerevan!",
            "Debate: iced coffee in winter — genius or unhinged?",
        ],
    },
    {
        "key": "sports",
        "emoji": "🏋️",
        "label": "Gym & Sports",
        "starters": [
            "Ask what sport or workout keeps them sane during exam season!",
            "Ask if they're team morning workout or team late-night gym!",
        ],
    },
    {
        "key": "tech",
        "emoji": "💻",
        "label": "Tech & CS",
        "starters": [
            "Ask what cool side project or tech rabbit hole they're into right now!",
            "Ask whether they think AI is making uni way easier or way scarier!",
        ],
    },
    {
        "key": "art",
        "emoji": "🎨",
        "label": "Art & Design",
        "starters": [
            "Ask what kind of art, photography, or creative hobby they love most!",
            "Ask who their favorite artist or aesthetic inspiration is!",
        ],
    },
    {
        "key": "travel",
        "emoji": "✈️",
        "label": "Travel",
        "starters": [
            "Ask where they'd teleport for a 48-hour weekend trip right now!",
            "Ask about the best trip or spontaneous adventure they've ever taken!",
        ],
    },
    {
        "key": "deep_talks",
        "emoji": "🧠",
        "label": "Deep Talks",
        "starters": [
            "Skip small talk — ask what's something they recently changed their mind about!",
            "Ask what's a random 2 AM thought they can't stop thinking about!",
        ],
    },
    {
        "key": "memes",
        "emoji": "😂",
        "label": "Memes & Chaos",
        "starters": [
            "Ask what the most unhinged rabbit hole on their feed was this week!",
            "Ask for their funniest campus or typo story!",
        ],
    },
    {
        "key": "anime",
        "emoji": "⛩️",
        "label": "Anime",
        "starters": [
            "Ask for their all-time #1 anime (and which hyped one they dropped)!",
            "Settle it immediately: sub or dub?",
        ],
    },
]

VIBE_INTEREST_MAP: Dict[str, dict] = {item["key"]: item for item in VIBE_INTERESTS}

# Classic high-chemistry MBTI pairings (unordered pairs)
_GOLDEN_MBTI_PAIRS = {
    frozenset(("ENFP", "INTJ")),
    frozenset(("ENFP", "INFJ")),
    frozenset(("INFP", "ENFJ")),
    frozenset(("INFP", "ENTJ")),
    frozenset(("ENTP", "INFJ")),
    frozenset(("ENTP", "INTJ")),
    frozenset(("INTP", "ENTJ")),
    frozenset(("INTP", "ENFJ")),
    frozenset(("ISFJ", "ESFP")),
    frozenset(("ISFJ", "ESTP")),
    frozenset(("ISTJ", "ESFP")),
    frozenset(("ISTJ", "ESTP")),
    frozenset(("ESFJ", "ISFP")),
    frozenset(("ESFJ", "ISTP")),
    frozenset(("ESTJ", "ISFP")),
    frozenset(("ESTJ", "ISTP")),
}


def normalize_mbti(raw: Optional[str]) -> Optional[str]:
    """Validate and normalize an MBTI code (returns uppercase 4-letter code or None)."""
    if not raw:
        return None
    clean = str(raw).strip().upper()
    return clean if clean in MBTI_ARCHETYPES else None


def parse_vibe_interests(raw: Optional[str]) -> List[str]:
    """Parse comma-separated vibe_interests string into valid unique interest keys (max 5)."""
    if not raw:
        return []
    seen = set()
    result: List[str] = []
    for part in str(raw).split(","):
        key = part.strip().lower()
        if key in VIBE_INTEREST_MAP and key not in seen:
            seen.add(key)
            result.append(key)
            if len(result) >= MAX_VIBE_INTERESTS:
                break
    return result


def user_has_vibe_profile(user) -> bool:
    """Return True if user has configured either MBTI or at least one interest tag."""
    if user is None:
        return False
    return bool(normalize_mbti(getattr(user, "mbti_type", None)) or parse_vibe_interests(getattr(user, "vibe_interests", None)))


def _score_mbti_pair(m1: str, m2: str) -> Tuple[int, str]:
    """Return (score_0_to_100, dynamic_label) for two valid 4-letter MBTI codes."""
    if frozenset((m1, m2)) in _GOLDEN_MBTI_PAIRS:
        return 92, "Golden Pair Chemistry ✨"

    if m1 == m2:
        return 84, "Same Wavelength 🪞"

    score = 66
    # Shared N/S (communication style) is one of the strongest conversational connectors
    if m1[1] == m2[1]:
        score += 12
    else:
        score += 4

    # Complementary E/I balances conversation flow
    if m1[0] != m2[0]:
        score += 8
    else:
        score += 5

    # Shared T/F or complementary J/P
    if m1[2] == m2[2]:
        score += 6
    else:
        score += 4

    if m1[3] != m2[3]:
        score += 5
    else:
        score += 4

    if score >= 85:
        label = "Great Chemistry 🔥"
    elif score >= 76:
        label = "Balanced Energies ⚡"
    else:
        label = "Intriguing Opposites 🌀"

    return min(95, max(62, score)), label


def compute_vibe_compatibility(user_a, user_b) -> Optional[dict]:
    """Compute compatibility dict between two users if BOTH have set at least MBTI or interests.

    Returns None if either user hasn't set any Vibe Profile data yet.
    """
    mbti_a = normalize_mbti(getattr(user_a, "mbti_type", None))
    mbti_b = normalize_mbti(getattr(user_b, "mbti_type", None))
    ints_a = parse_vibe_interests(getattr(user_a, "vibe_interests", None))
    ints_b = parse_vibe_interests(getattr(user_b, "vibe_interests", None))

    a_has = bool(mbti_a or ints_a)
    b_has = bool(mbti_b or ints_b)
    if not (a_has and b_has):
        return None

    shared_keys = [k for k in ints_a if k in set(ints_b)]

    mbti_score: Optional[int] = None
    dynamic_label = "Good Vibe ✨"
    if mbti_a and mbti_b:
        mbti_score, dynamic_label = _score_mbti_pair(mbti_a, mbti_b)

    interest_score: Optional[int] = None
    if ints_a and ints_b:
        # 0 shared -> 60, 1 shared -> 76, 2 shared -> 86, 3+ shared -> 94-98
        n_shared = len(shared_keys)
        if n_shared == 0:
            interest_score = 62
        elif n_shared == 1:
            interest_score = 78
        elif n_shared == 2:
            interest_score = 88
        elif n_shared == 3:
            interest_score = 94
        else:
            interest_score = 98

    if mbti_score is not None and interest_score is not None:
        final_score = int(round(mbti_score * 0.55 + interest_score * 0.45))
    elif mbti_score is not None:
        final_score = mbti_score
    elif interest_score is not None:
        final_score = interest_score
        if len(shared_keys) >= 2:
            dynamic_label = "Shared Wavelength 🎯"
        elif len(shared_keys) == 1:
            dynamic_label = "Common Ground ✨"
        else:
            dynamic_label = "Fresh Perspectives 🌟"
    else:
        return None

    final_score = max(55, min(98, final_score))

    starter: Optional[str] = None
    if shared_keys:
        chosen_key = random.choice(shared_keys)
        starter = random.choice(VIBE_INTEREST_MAP[chosen_key]["starters"])
    elif mbti_a and mbti_b:
        if mbti_a[0] != mbti_b[0]:
            starter = "One introvert, one extrovert — ask how they recharge after a crazy week at AUA!"
        else:
            starter = "Ask what's one thing they're weirdly passionate about right now!"

    return {
        "score": final_score,
        "label": dynamic_label,
        "shared_keys": shared_keys,
        "mbti_a": mbti_a,
        "mbti_b": mbti_b,
        "starter": starter,
    }


def format_match_vibe_card(viewer, partner) -> str:
    """Format the privacy-safe Compatibility Card shown to `viewer` when matched with `partner`.

    Campus Privacy Guardrails:
    - Shows ONLY shared interests (never reveals partner's unshared niche tags).
    - Shows partner's MBTI only if `partner.show_vibe_on_match` is True.
    - If partner has a Vibe Profile but viewer doesn't, displays a gentle 1-line tip.
    """
    viewer_has = user_has_vibe_profile(viewer)
    partner_has = user_has_vibe_profile(partner)

    if not viewer_has and partner_has:
        return "\n✨ <i>Tip: Set your /vibe (20s quiz &amp; interests) to see compatibility % with matches!</i>\n"

    if not (viewer_has and partner_has):
        return ""

    comp = compute_vibe_compatibility(viewer, partner)
    if not comp:
        return ""

    lines = [
        f"\n💫 <b>Vibe Match: {comp['score']}%</b> — <i>{html.escape(comp['label'])}</i>",
    ]

    viewer_mbti = comp["mbti_a"]
    partner_mbti = comp["mbti_b"]
    partner_shows_mbti = getattr(partner, "show_vibe_on_match", True)
    if partner_shows_mbti is None:
        partner_shows_mbti = True

    if viewer_mbti and partner_mbti and partner_shows_mbti:
        lines.append(f"🧠 <b>Personality:</b> <code>{viewer_mbti}</code> × <code>{partner_mbti}</code>")
    elif partner_mbti and partner_shows_mbti:
        arch = MBTI_ARCHETYPES.get(partner_mbti, "")
        lines.append(f"🧠 <b>Partner Type:</b> <code>{partner_mbti}</code> ({html.escape(arch)})")

    if comp["shared_keys"]:
        shared_labels = [
            f"{VIBE_INTEREST_MAP[k]['emoji']} {VIBE_INTEREST_MAP[k]['label']}"
            for k in comp["shared_keys"]
        ]
        lines.append("🎯 <b>Shared Interests:</b> " + ", ".join(shared_labels))

    if comp["starter"]:
        lines.append(f"💬 <i>Icebreaker: {html.escape(comp['starter'])}</i>")

    return "\n".join(lines) + "\n"
