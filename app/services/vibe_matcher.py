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

# 4 fast, campus-relatable questions (1 per MBTI axis: E/I, S/N, T/F, J/P)
MINI_MBTI_QUESTIONS = [
    {
        "axis": "EI",
        "title": "Step 1/4 — Social Battery ⚡",
        "question": "It's Friday evening after a long week of AUA classes. How do you recharge?",
        "options": [
            ("E", "🎉 Hang out with people, cafés, or campus events"),
            ("I", "🎧 Quiet time alone, music, or chilling at home"),
        ],
    },
    {
        "axis": "SN",
        "title": "Step 2/4 — Favorite Conversations 💭",
        "question": "What kind of late-night chat pulls you in the fastest?",
        "options": [
            ("S", "🌍 Real-life stories, campus drama & practical stuff"),
            ("N", "🌌 Random theories, big ideas & wild 'what ifs'"),
        ],
    },
    {
        "axis": "TF",
        "title": "Step 3/4 — How You Decide 🧭",
        "question": "A close friend is stressing over a tough choice. What's your first instinct?",
        "options": [
            ("T", "🧠 Break it down logically & help solve the problem"),
            ("F", "💛 Listen first, validate their feelings & support them"),
        ],
    },
    {
        "axis": "JP",
        "title": "Step 4/4 — Deadline Energy 📅",
        "question": "You have a big assignment due on Sunday at 11:59 PM. Be honest:",
        "options": [
            ("J", "✅ Plan ahead and finish early so I can relax"),
            ("P", "🔥 Pure last-minute adrenaline rush on Sunday night"),
        ],
    },
]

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
