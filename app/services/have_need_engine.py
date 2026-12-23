"""Have-Need v2 Engine: Multi-item normalization, criteria & giveaway matching, and AI/fallback text parser."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
from typing import Any, Dict, List, Optional, Set, Tuple

from app.config import settings
from app.database.models import Course, GenEdCatalogCourse, HaveNeedPost

try:
    from google import genai
    from google.genai import types
except Exception:  # pragma: no cover
    genai = None  # type: ignore
    types = None  # type: ignore

logger = logging.getLogger(__name__)

VALID_GENED_AREAS = ("AH", "SS", "QS")
VALID_GENED_LEVELS = ("any", "lower", "upper")
VALID_DAYS_PATTERNS = ("any", "mwf", "tth")
_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")

_DAY_EXPAND = {
    "MWF": {"MON", "WED", "FRI"},
    "TTH": {"TUE", "THU"},
    "TR": {"TUE", "THU"},
    "MW": {"MON", "WED"},
    "MF": {"MON", "FRI"},
    "WF": {"WED", "FRI"},
    "M": {"MON"}, "MON": {"MON"}, "MONDAY": {"MON"},
    "T": {"TUE"}, "TU": {"TUE"}, "TUE": {"TUE"}, "TUESDAY": {"TUE"},
    "W": {"WED"}, "WED": {"WED"}, "WEDNESDAY": {"WED"},
    "TH": {"THU"}, "THU": {"THU"}, "THURSDAY": {"THU"},
    "F": {"FRI"}, "FRI": {"FRI"}, "FRIDAY": {"FRI"},
    "SA": {"SAT"}, "SAT": {"SAT"}, "SATURDAY": {"SAT"},
    "SU": {"SUN"}, "SUN": {"SUN"}, "SUNDAY": {"SUN"},
}


def hash_guest_manage_token(raw_token: str) -> str:
    return hashlib.sha256((raw_token or "").strip().encode("utf-8")).hexdigest()


def _clean_str(val: Any, max_len: int) -> str:
    s = re.sub(r"[\x00-\x1f\x7f]+", " ", str(val or "")).strip()
    return s[:max_len]


def _parse_hhmm(val: Any) -> Optional[int]:
    s = str(val or "").strip()
    m = _HHMM_RE.match(s)
    if not m:
        return None
    return int(m.group(1)) * 60 + int(m.group(2))


def parse_schedule_meetings_simple(raw_schedule: str) -> List[Tuple[str, int, int]]:
    """Parse Jenzabar schedule string into list of (DAY, start_min, end_min)."""
    txt = str(raw_schedule or "").strip()
    if not txt or re.match(r"^(TBA|TBD|ARR|ONLINE|N/A)$", txt, re.I):
        return []
    txt = re.sub(
        r"(\d\s*(?:am|pm)?)\s+(?=(?:MON|TUE|WED|THU|FRI|SAT|SUN|MWF|TTH|MW|MF|WF)\b)",
        r"\1, ",
        txt,
        flags=re.I,
    )
    out: List[Tuple[str, int, int]] = []
    pending_days: List[str] = []
    time_re = re.compile(
        r"^([A-Za-z/\s]+?)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-–—]\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$",
        re.I,
    )
    for seg in re.split(r"[;,]+", txt):
        seg = seg.strip()
        if not seg:
            continue
        m = time_re.match(seg)
        if not m:
            for tok in re.split(r"[\s/]+", seg.upper()):
                for d in _DAY_EXPAND.get(tok, set()):
                    if d not in pending_days:
                        pending_days.append(d)
            continue

        days = list(pending_days)
        pending_days.clear()
        for tok in re.split(r"[\s/]+", m.group(1).strip().upper()):
            for d in _DAY_EXPAND.get(tok, set()):
                if d not in days:
                    days.append(d)

        end_mer = (m.group(7) or "").lower()
        start_mer = (m.group(4) or end_mer or "").lower()

        def _to_min(h_s: str, m_s: Optional[str], mer: str) -> Optional[int]:
            h = int(h_s)
            mi = int(m_s) if m_s else 0
            if mer == "am" and h == 12:
                h = 0
            elif mer == "pm" and h < 12:
                h += 12
            if 0 <= h <= 23 and 0 <= mi < 60:
                return h * 60 + mi
            return None

        sm = _to_min(m.group(2), m.group(3), start_mer)
        em = _to_min(m.group(5), m.group(6), end_mer or start_mer)
        if sm is not None and em is not None and em > sm:
            for d in days:
                out.append((d, sm, em))
    return out


def course_to_item_dict(c: Course, format_fn: Optional[Any] = None) -> Dict[str, Any]:
    sched = format_fn(c.schedule_times) if format_fn else (c.schedule_times or "TBD")
    return {
        "kind": "section",
        "course_id": c.id,
        "course_code": c.course_code,
        "section": c.section,
        "title": c.course_title,
        "instructor": c.instructor or "TBA",
        "schedule_times": sched,
        "raw_schedule_times": c.schedule_times or "",
        "label": f"{c.course_code} [Sec {c.section}] — {c.course_title}",
    }


def normalize_have_need_items(
    raw_items: Any,
    course_by_id: Dict[int, Course],
    courses_by_code: Dict[str, List[Course]],
    format_fn: Optional[Any] = None,
    max_items: int = 6,
) -> List[Dict[str, Any]]:
    """Sanitize a list of Have or Need items ('section' | 'course_any' | 'custom')."""
    if not isinstance(raw_items, list):
        return []

    cleaned: List[Dict[str, Any]] = []
    seen_keys: Set[str] = set()

    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        kind = str(raw.get("kind") or "").strip().lower()

        if kind == "section" or (not kind and raw.get("course_id")):
            try:
                cid = int(raw.get("course_id"))
            except (TypeError, ValueError):
                continue
            c = course_by_id.get(cid)
            if not c:
                continue
            key = f"sec:{cid}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            cleaned.append(course_to_item_dict(c, format_fn=format_fn))

        elif kind == "course_any":
            code = re.sub(r"\s+", "", _clean_str(raw.get("course_code"), 32)).upper()
            if not code:
                continue
            inst_filter = _clean_str(raw.get("instructor_filter") or raw.get("instructor"), 80)
            matching_courses = courses_by_code.get(code, [])
            title = (
                matching_courses[0].course_title
                if matching_courses
                else _clean_str(raw.get("title"), 160) or code
            )
            key = f"any:{code}:{inst_filter.lower()}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            cleaned.append(
                {
                    "kind": "course_any",
                    "course_id": None,
                    "course_code": code,
                    "section": "Any",
                    "title": title,
                    "instructor": inst_filter,
                    "schedule_times": "",
                    "raw_schedule_times": "",
                    "label": f"{code} (Any Section{f' • {inst_filter}' if inst_filter else ''}) — {title}",
                }
            )

        else:
            label = _clean_str(raw.get("label") or raw.get("title") or raw.get("text"), 140)
            if not label:
                continue
            key = f"cust:{label.lower()}"
            if key in seen_keys:
                continue
            seen_keys.add(key)
            cleaned.append(
                {
                    "kind": "custom",
                    "course_id": None,
                    "course_code": _clean_str(raw.get("course_code"), 24).upper(),
                    "section": "",
                    "title": label,
                    "instructor": "",
                    "schedule_times": "",
                    "raw_schedule_times": "",
                    "label": label,
                }
            )

        if len(cleaned) >= max_items:
            break

    return cleaned


def normalize_need_criteria(raw: Any) -> Dict[str, Any]:
    """Sanitize structured Open-Need / Giveaway / GenEd / Time-Window criteria."""
    if not isinstance(raw, dict):
        raw = {}

    is_giveaway = bool(raw.get("is_giveaway", False))
    if is_giveaway:
        return {
            "is_giveaway": True,
            "open_to_suggestions": False,
            "any_gened": False,
            "gened_areas": [],
            "gened_level": "any",
            "days_pattern": "any",
            "time_from": "",
            "time_to": "",
        }

    open_sugg = bool(raw.get("open_to_suggestions", False))
    any_gened = bool(raw.get("any_gened", False))

    areas: List[str] = []
    if isinstance(raw.get("gened_areas"), list):
        for a in raw["gened_areas"]:
            au = str(a or "").strip().upper()
            if au in VALID_GENED_AREAS and au not in areas:
                areas.append(au)

    level = str(raw.get("gened_level") or "any").strip().lower()
    if level not in VALID_GENED_LEVELS:
        level = "any"

    days_pattern = str(raw.get("days_pattern") or "any").strip().lower()
    if days_pattern not in VALID_DAYS_PATTERNS:
        days_pattern = "any"

    time_from = str(raw.get("time_from") or "").strip()
    time_to = str(raw.get("time_to") or "").strip()
    tf_min = _parse_hhmm(time_from)
    tt_min = _parse_hhmm(time_to)
    if tf_min is None:
        time_from = ""
    if tt_min is None:
        time_to = ""
    if tf_min is not None and tt_min is not None and tt_min <= tf_min:
        time_from, time_to = "", ""

    return {
        "is_giveaway": False,
        "open_to_suggestions": open_sugg,
        "any_gened": any_gened,
        "gened_areas": areas,
        "gened_level": level,
        "days_pattern": days_pattern,
        "time_from": time_from,
        "time_to": time_to,
    }


def extract_post_structured_data(
    p: HaveNeedPost,
    format_fn: Optional[Any] = None,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], Dict[str, Any]]:
    """Return (have_items, need_items, need_criteria) with full backward compatibility for v1 rows."""
    try:
        have_items = json.loads(p.have_items_json or "[]")
    except Exception:
        have_items = []
    if not have_items and p.have_course:
        have_items = [course_to_item_dict(p.have_course, format_fn=format_fn)]

    try:
        need_items = json.loads(p.need_items_json or "[]")
    except Exception:
        need_items = []
    if not need_items and p.need_course:
        need_items = [course_to_item_dict(p.need_course, format_fn=format_fn)]

    try:
        criteria = normalize_need_criteria(json.loads(p.need_criteria_json or "{}"))
    except Exception:
        criteria = normalize_need_criteria({})

    return have_items, need_items, criteria


def summarize_items_short(items: List[Dict[str, Any]], fallback: str = "Open") -> str:
    if not items:
        return fallback
    parts = []
    for it in items[:3]:
        kind = it.get("kind")
        if kind == "section":
            parts.append(f"{it.get('course_code')} [Sec {it.get('section')}]")
        elif kind == "course_any":
            inst = f" ({it['instructor']})" if it.get("instructor") else ""
            parts.append(f"{it.get('course_code')}{inst}")
        else:
            parts.append(str(it.get("label") or it.get("title") or ""))
    extra = f" +{len(items) - 3} more" if len(items) > 3 else ""
    return ", ".join(p for p in parts if p) + extra


def summarize_need_short(need_items: List[Dict[str, Any]], criteria: Dict[str, Any]) -> str:
    if criteria.get("is_giveaway"):
        return "🎁 Free Drop / Giveaway"
    parts = []
    if need_items:
        parts.append(summarize_items_short(need_items, ""))
    crit_bits = []
    if criteria.get("any_gened"):
        area_str = "/".join(criteria.get("gened_areas") or [])
        lvl = criteria.get("gened_level", "any")
        lvl_str = " 200-Lvl" if lvl == "upper" else (" 100-Lvl" if lvl == "lower" else "")
        crit_bits.append(f"Any {area_str + ' ' if area_str else ''}GenEd{lvl_str}".strip())
    if criteria.get("open_to_suggestions"):
        crit_bits.append("Open to Suggestions")
    dp = criteria.get("days_pattern", "any")
    if dp in ("mwf", "tth"):
        crit_bits.append(dp.upper())
    tf, tt = criteria.get("time_from"), criteria.get("time_to")
    if tf and tt:
        crit_bits.append(f"{tf}–{tt}")
    elif tf:
        crit_bits.append(f"from {tf}")
    elif tt:
        crit_bits.append(f"by {tt}")
    if crit_bits:
        parts.append(" • ".join(crit_bits))
    return " | ".join(p for p in parts if p) or "Open"


# ==============================================================================
# Smart Multi-Item + Criteria + Giveaway Match Evaluation
# ==============================================================================

def _item_matches_schedule_window(
    offered: Dict[str, Any],
    days_pattern: str,
    time_from: str,
    time_to: str,
) -> bool:
    if days_pattern == "any" and not time_from and not time_to:
        return True
    raw_sched = offered.get("raw_schedule_times") or offered.get("schedule_times") or ""
    meetings = parse_schedule_meetings_simple(raw_sched)
    if not meetings:
        return False

    days_set = {m[0] for m in meetings}
    if days_pattern == "mwf" and not days_set.issubset({"MON", "WED", "FRI"}):
        return False
    if days_pattern == "tth" and not days_set.issubset({"TUE", "THU"}):
        return False

    tf_min = _parse_hhmm(time_from) if time_from else None
    tt_min = _parse_hhmm(time_to) if time_to else None
    if tf_min is not None and any(m[1] < tf_min for m in meetings):
        return False
    if tt_min is not None and any(m[2] > tt_min for m in meetings):
        return False
    return True


def _fuzzy_tokens(s: str) -> Set[str]:
    return {
        t
        for t in re.findall(r"[a-z0-9]{3,}", (s or "").lower())
        if t not in {"the", "and", "for", "intro", "introduction", "section", "sec", "any"}
    }


def offered_list_satisfies_target_need(
    offered_items: List[Dict[str, Any]],
    target_need_items: List[Dict[str, Any]],
    target_criteria: Dict[str, Any],
    gened_by_code: Dict[str, Dict[str, Any]],
    allow_unconstrained_suggestions: bool = False,
) -> bool:
    """Return True if at least one item in `offered_items` satisfies `target`'s need."""
    if not offered_items or target_criteria.get("is_giveaway"):
        return False

    # 1. Explicit Need Items check (Section, Any-Section of Course, or Custom Fuzzy Text)
    for off in offered_items:
        off_cid = off.get("course_id")
        off_code = re.sub(r"\s+", "", str(off.get("course_code") or "")).upper()
        off_inst = str(off.get("instructor") or "").lower()
        off_text = f"{off.get('course_code','')} {off.get('title','')} {off.get('instructor','')} {off.get('label','')}"
        off_toks = _fuzzy_tokens(off_text)

        for nd in target_need_items:
            n_kind = nd.get("kind")
            if n_kind == "section":
                if off_cid and nd.get("course_id") and int(off_cid) == int(nd["course_id"]):
                    return True
            elif n_kind == "course_any":
                n_code = re.sub(r"\s+", "", str(nd.get("course_code") or "")).upper()
                if off_code and n_code and off_code == n_code:
                    n_inst = str(nd.get("instructor") or "").strip().lower()
                    if not n_inst or n_inst in off_inst:
                        return True
            else:
                n_toks = _fuzzy_tokens(nd.get("label") or nd.get("title") or "")
                if len(n_toks) >= 1 and n_toks.issubset(off_toks):
                    return True

    # 2. GenEd Criteria check (e.g. "Any GenEd 12:00-15:30" or "Any Upper AH GenEd on TTH")
    days_pat = target_criteria.get("days_pattern", "any")
    tf = target_criteria.get("time_from", "")
    tt = target_criteria.get("time_to", "")

    if target_criteria.get("any_gened"):
        req_areas = target_criteria.get("gened_areas") or []
        req_level = target_criteria.get("gened_level", "any")
        for off in offered_items:
            off_code = re.sub(r"\s+", "", str(off.get("course_code") or "")).upper()
            ge = gened_by_code.get(off_code)
            if not ge:
                continue
            if req_areas and not any(a in ge["areas"] for a in req_areas):
                continue
            if req_level in ("lower", "upper") and ge["level"] != req_level:
                continue
            if _item_matches_schedule_window(off, days_pat, tf, tt):
                return True

    # 3. Open to Suggestions check
    if target_criteria.get("open_to_suggestions"):
        has_sched_constraint = (days_pat != "any") or bool(tf) or bool(tt)
        if has_sched_constraint:
            for off in offered_items:
                if _item_matches_schedule_window(off, days_pat, tf, tt):
                    return True
        elif allow_unconstrained_suggestions:
            return True

    return False


def evaluate_posts_match(
    new_post: HaveNeedPost,
    candidate_post: HaveNeedPost,
    gened_by_code: Dict[str, Dict[str, Any]],
    format_fn: Optional[Any] = None,
) -> Optional[str]:
    """Check if `new_post` and `candidate_post` match.

    Returns match kind ('swap' | 'giveaway') or None.
    """
    if new_post.id == candidate_post.id:
        return None
    if new_post.web_user_id and new_post.web_user_id == candidate_post.web_user_id:
        return None
    if new_post.telegram_user_id and new_post.telegram_user_id == candidate_post.telegram_user_id:
        return None

    a_have, a_need, a_crit = extract_post_structured_data(new_post, format_fn=format_fn)
    b_have, b_need, b_crit = extract_post_structured_data(candidate_post, format_fn=format_fn)
    if not a_have or not b_have:
        return None

    # Case 1: One post is a Free Giveaway and its offered course explicitly satisfies the other's Need!
    if a_crit.get("is_giveaway"):
        if offered_list_satisfies_target_need(a_have, b_need, b_crit, gened_by_code, allow_unconstrained_suggestions=False):
            return "giveaway"
        return None
    if b_crit.get("is_giveaway"):
        if offered_list_satisfies_target_need(b_have, a_need, a_crit, gened_by_code, allow_unconstrained_suggestions=False):
            return "giveaway"
        return None

    # Case 2: Reciprocal Swap!
    # Allow unconstrained "Open to Suggestions" on one side ONLY when the other side has an explicit/constrained match!
    b_has_explicit_for_a = offered_list_satisfies_target_need(
        b_have, a_need, a_crit, gened_by_code, allow_unconstrained_suggestions=False
    )
    a_has_explicit_for_b = offered_list_satisfies_target_need(
        a_have, b_need, b_crit, gened_by_code, allow_unconstrained_suggestions=False
    )

    if b_has_explicit_for_a and a_has_explicit_for_b:
        return "swap"
    if b_has_explicit_for_a and b_crit.get("open_to_suggestions") and not (b_crit.get("days_pattern") != "any" or b_crit.get("time_from") or b_crit.get("time_to")):
        return "swap"
    if a_has_explicit_for_b and a_crit.get("open_to_suggestions") and not (a_crit.get("days_pattern") != "any" or a_crit.get("time_from") or a_crit.get("time_to")):
        return "swap"

    return None


# ==============================================================================
# AI + Deterministic Free-Text / Telegram Swap Message Parser
# ==============================================================================

def _match_text_phrase_to_catalog(
    phrase: str,
    catalog_courses: List[Course],
    format_fn: Optional[Any] = None,
) -> Optional[Dict[str, Any]]:
    """Fuzzy-match a single course phrase (e.g. 'Armenian Music CHSS241', 'History 2 S.Manukyan') to Jenzabar catalog."""
    clean = phrase.strip(" \t\n-•,;:|")
    if len(clean) < 2:
        return None

    # 1. Explicit course code check (e.g. CHSS241, CS 121)
    code_m = re.search(r"\b([A-Za-z]{2,5})\s*-?\s*(\d{3}[A-Za-z0-9]*)\b", clean)
    sec_m = re.search(r"\b(?:sec(?:tion)?)\s*([A-Za-z0-9]{1,3})\b", clean, re.I)

    by_code: Dict[str, List[Course]] = {}
    for c in catalog_courses:
        by_code.setdefault(c.course_code.upper(), []).append(c)

    if code_m:
        cand_code = f"{code_m.group(1)}{code_m.group(2)}".upper()
        if cand_code in by_code:
            secs = by_code[cand_code]
            if sec_m:
                want_sec = sec_m.group(1).upper()
                for c in secs:
                    if c.section.upper() == want_sec:
                        return course_to_item_dict(c, format_fn=format_fn)
            if len(secs) == 1:
                return course_to_item_dict(secs[0], format_fn=format_fn)
            # Check if instructor or time hint narrows to 1 section
            low_p = clean.lower()
            narrowed = [
                c
                for c in secs
                if any(
                    tok in low_p
                    for tok in _fuzzy_tokens(f"{c.instructor or ''} {c.schedule_times or ''}")
                )
            ]
            if len(narrowed) == 1:
                return course_to_item_dict(narrowed[0], format_fn=format_fn)
            return {
                "kind": "course_any",
                "course_id": None,
                "course_code": cand_code,
                "section": "Any",
                "title": secs[0].course_title,
                "instructor": "",
                "schedule_times": "",
                "raw_schedule_times": "",
                "label": f"{cand_code} (Any Section) — {secs[0].course_title}",
            }

    # 2. Title + Instructor token scoring
    low_clean = clean.lower()
    # Common AUA shorthand expansions
    low_clean = re.sub(r"\bhistory\s*2\b", "armenian history 2", low_clean)
    low_clean = re.sub(r"\bhistory\s*1\b", "armenian history 1", low_clean)
    low_clean = re.sub(r"\barmenian\s*2\b", "armenian language literature 2", low_clean)
    low_clean = re.sub(r"\barmenian\s*1\b", "armenian language literature 1", low_clean)

    query_toks = _fuzzy_tokens(low_clean)
    if not query_toks:
        return None

    scored: List[Tuple[float, Course]] = []
    for c in catalog_courses:
        title_toks = _fuzzy_tokens(c.course_title)
        inst_toks = _fuzzy_tokens(c.instructor or "")
        title_hits = len(query_toks & title_toks)
        inst_hits = len(query_toks & inst_toks)
        if title_hits == 0 and inst_hits == 0:
            continue
        score = title_hits * 2.2 + inst_hits * 2.5
        if c.course_title.lower() in low_clean:
            score += 4.0
        # Time hint bonus (e.g. "12:30" or "4:30")
        for tm in re.findall(r"\b\d{1,2}:\d{2}\b", low_clean):
            if tm in (c.schedule_times or ""):
                score += 2.0
        scored.append((score, c))

    if not scored:
        return None
    scored.sort(key=lambda x: x[0], reverse=True)
    top_score, top_c = scored[0]
    if top_score < 2.2:
        return None

    tied = [c for sc, c in scored if abs(sc - top_score) < 0.05 and c.course_code == top_c.course_code]
    if len(tied) == 1:
        return course_to_item_dict(top_c, format_fn=format_fn)

    # Multiple sections of same course matched equally -> course_any (with instructor filter if matched!)
    inst_hit_str = ""
    for itok in _fuzzy_tokens(top_c.instructor or ""):
        if itok in query_toks:
            inst_hit_str = top_c.instructor or ""
            break
    return {
        "kind": "course_any",
        "course_id": None,
        "course_code": top_c.course_code,
        "section": "Any",
        "title": top_c.course_title,
        "instructor": inst_hit_str,
        "schedule_times": "",
        "raw_schedule_times": "",
        "label": f"{top_c.course_code} (Any Section{f' • {inst_hit_str}' if inst_hit_str else ''}) — {top_c.course_title}",
    }


def _deterministic_parse_swap_text(
    raw_text: str,
    catalog_courses: List[Course],
    format_fn: Optional[Any] = None,
) -> Dict[str, Any]:
    """Fast deterministic parser handling 'Have: ... Need: ...' in English & Armlish ('kam')."""
    txt = (raw_text or "").strip()
    have_part = ""
    need_part = ""

    m = re.search(
        r"(?:^|\n|\b)have\s*[:\-–]\s*(.+?)(?=(?:\n|\b)(?:need|want|looking\s+for|drop(?:ping)?|giveaway)\s*[:\-–]|$)",
        txt,
        flags=re.I | re.S,
    )
    m_need = re.search(
        r"(?:\n|\b)(?:need|want|looking\s+for)\s*[:\-–]\s*(.+)$",
        txt,
        flags=re.I | re.S,
    )
    if m:
        have_part = m.group(1).strip()
    if m_need:
        need_part = m_need.group(1).strip()
    elif not m and ("|" in txt or "->" in txt or "⇄" in txt):
        halves = re.split(r"\||->|⇄", txt, maxsplit=1)
        have_part = halves[0].strip()
        need_part = halves[1].strip() if len(halves) > 1 else ""
    elif not m:
        have_part = txt

    def _split_phrases(chunk: str) -> List[str]:
        # Split by newline, comma, semicolon, " or ", Armlish " kam "
        if not chunk:
            return []
        # Protect day commas like "Mon, Wed, Fri"
        parts = re.split(r"\n+|;|\b(?:or|kam)\b|,(?!\s*(?:mon|tue|wed|thu|fri|sat|sun|mwf|tth|\d))", chunk, flags=re.I)
        return [p.strip(" \t-•.") for p in parts if p and p.strip(" \t-•.")]

    have_items: List[Dict[str, Any]] = []
    for ph in _split_phrases(have_part)[:6]:
        matched = _match_text_phrase_to_catalog(ph, catalog_courses, format_fn=format_fn)
        if matched:
            have_items.append(matched)
        elif len(ph) >= 2:
            have_items.append({"kind": "custom", "course_id": None, "course_code": "", "section": "", "title": ph[:120], "instructor": "", "schedule_times": "", "raw_schedule_times": "", "label": ph[:120]})

    low_need = need_part.lower()
    is_giveaway = bool(re.search(r"\b(giveaway|giving\s+away|free\s+drop|dropping|nothing|no\s+swap)\b", low_need or txt.lower()))
    open_sugg = bool(re.search(r"\b(suggestion|suggestions|anything|open|offer|offers)\b", low_need))
    any_gened = bool(re.search(r"\b(gen\s*-?\s*ed|geneds|general\s+education)\b", low_need))

    gened_areas = []
    for ar in ("AH", "SS", "QS"):
        if re.search(rf"\b{ar}\b", need_part, re.I):
            gened_areas.append(ar)

    gened_level = "any"
    if re.search(r"\b(upper|200)\b", low_need):
        gened_level = "upper"
    elif re.search(r"\b(lower|100)\b", low_need):
        gened_level = "lower"

    days_pattern = "any"
    if re.search(
        r"\b(?:tth|tt|tr|t\s*[/\-&]\s*(?:th|r)|tu(?:e|es)?\s*[/\-&,]\s*th(?:u|ur|urs|r)?|tuesday|thursday)\b",
        low_need,
    ):
        days_pattern = "tth"
    elif re.search(
        r"\b(?:mwf|m\s*[/\-]\s*w(?:\s*[/\-]\s*f)?|mon(?:day)?\s*[/\-,]\s*wed(?:nesday)?(?:\s*[/\-,]\s*fri(?:day)?)?)\b",
        low_need,
    ):
        days_pattern = "mwf"

    # Extract optional time window e.g. "12:00 pm ... 3:30 pm"
    time_from, time_to = "", ""
    times_found = re.findall(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", low_need)
    if len(times_found) >= 2:
        def _fmt24(tup: Tuple[str, str, str]) -> str:
            h = int(tup[0])
            mi = int(tup[1] or "0")
            mer = tup[2].lower()
            if mer == "am" and h == 12:
                h = 0
            elif mer == "pm" and h < 12:
                h += 12
            return f"{h:02d}:{mi:02d}"
        t1, t2 = _fmt24(times_found[0]), _fmt24(times_found[1])
        if _parse_hhmm(t2) > _parse_hhmm(t1):
            time_from, time_to = t1, t2

    need_items: List[Dict[str, Any]] = []
    if not is_giveaway:
        for ph in _split_phrases(need_part)[:6]:
            # Skip pure criteria phrases (e.g. "Suggestions on M/W/F", "Suggestions on Tue/Thr", "Any GenEd ...")
            if re.match(
                r"^(?:open\s+to\s+|any\s+)?(?:suggestions?|offers?|anything|gen\s*-?\s*eds?|any\s+days?|any\s+subjects?)(?:\s*(?:\(|on\b|for\b|in\b|at\b|from\b|between\b).*)?$",
                ph.strip(),
                re.I,
            ):
                continue
            if any_gened and re.search(r"\bgen\s*-?\s*ed\b", ph, re.I) and len(ph) > 25:
                continue
            matched = _match_text_phrase_to_catalog(ph, catalog_courses, format_fn=format_fn)
            if matched:
                need_items.append(matched)
            elif len(ph) >= 2 and not (open_sugg and "suggestion" in ph.lower()):
                need_items.append({"kind": "custom", "course_id": None, "course_code": "", "section": "", "title": ph[:120], "instructor": "", "schedule_times": "", "raw_schedule_times": "", "label": ph[:120]})

    # Handle shorthand like "Have: History 2 R.Safrastyan | Need: S.Manukyan" (inherit course from Have!)
    if len(have_items) == 1 and have_items[0].get("course_code") and len(need_items) == 1 and need_items[0]["kind"] == "custom":
        base_code = have_items[0]["course_code"]
        retry = _match_text_phrase_to_catalog(f"{base_code} {need_items[0]['label']}", catalog_courses, format_fn=format_fn)
        if retry:
            need_items[0] = retry

    criteria = normalize_need_criteria(
        {
            "is_giveaway": is_giveaway,
            "open_to_suggestions": open_sugg,
            "any_gened": any_gened,
            "gened_areas": gened_areas,
            "gened_level": gened_level,
            "days_pattern": days_pattern,
            "time_from": time_from,
            "time_to": time_to,
        }
    )

    return {
        "have_items": have_items,
        "need_items": need_items,
        "need_criteria": criteria,
        "notes": "",
    }


async def parse_have_need_free_text(
    raw_text: str,
    catalog_courses: List[Course],
    format_fn: Optional[Any] = None,
) -> Dict[str, Any]:
    """Parse messy English / Armenian / Armlish Telegram swap text using Gemini Flash (with deterministic fallback)."""
    clean_input = _clean_str(raw_text, 800)
    if not clean_input:
        return {
            "have_items": [],
            "need_items": [],
            "need_criteria": normalize_need_criteria({}),
            "notes": "",
        }

    fallback = _deterministic_parse_swap_text(clean_input, catalog_courses, format_fn=format_fn)
    api_key = getattr(settings, "GEMINI_API_KEY", None)
    if not api_key or genai is None or types is None:
        return fallback

    # Provide compact distinct courses catalog digest to Gemini so it maps Armlish/nicknames accurately
    by_code: Dict[str, List[Course]] = {}
    for c in catalog_courses:
        by_code.setdefault(c.course_code.upper(), []).append(c)
    catalog_lines = []
    for code in sorted(by_code.keys())[:260]:
        secs = by_code[code]
        profs = sorted({(s.instructor or "").strip() for s in secs if s.instructor})
        catalog_lines.append(f"{code}: {secs[0].course_title} [Profs: {', '.join(profs[:4])}]")

    prompt = (
        "Parse this AUA (American University of Armenia) student course swap message (may contain English, Armenian, "
        "or transliterated Armlish like 'kam' = 'or', 'osipyani creativityn' = Osipyan's Creativity course, 'TT' = TTH).\n"
        "Return strict JSON matching this schema:\n"
        "{\n"
        '  "have_phrases": ["string (each distinct course/section the student HAS, include prof/time if mentioned)"],\n'
        '  "need_phrases": ["string (each specific course/prof the student NEEDS; omit generic phrases like Suggestions or Any GenEd)"],\n'
        '  "is_giveaway": false,\n'
        '  "open_to_suggestions": false,\n'
        '  "any_gened": false,\n'
        '  "gened_areas": ["AH"|"SS"|"QS"],\n'
        '  "gened_level": "any"|"lower"|"upper",\n'
        '  "days_pattern": "any"|"mwf"|"tth",\n'
        '  "time_from": "HH:MM (24h) or empty",\n'
        '  "time_to": "HH:MM (24h) or empty",\n'
        '  "extra_note": "short optional extra condition not captured above, or empty"\n'
        "}\n"
        "When a phrase refers to a course in the catalog below, include its exact COURSE_CODE in the phrase (plus section/prof/time if given in the student's text).\n\n"
        f"ACTIVE CATALOG:\n" + "\n".join(catalog_lines) + f"\n\nSTUDENT MESSAGE:\n{clean_input}"
    )

    try:
        def _call() -> str:
            client = genai.Client(api_key=api_key)
            cfg = types.GenerateContentConfig(
                temperature=0.0,
                response_mime_type="application/json",
                thinking_config=types.ThinkingConfig(thinking_budget=0),
            )
            resp = client.models.generate_content(
                model="gemini-2.5-flash",
                contents=prompt,
                config=cfg,
            )
            return resp.text or ""

        raw_json = await asyncio.wait_for(asyncio.to_thread(_call), timeout=7.5)
        parsed = json.loads(raw_json)
        if not isinstance(parsed, dict):
            return fallback

        have_items: List[Dict[str, Any]] = []
        for ph in (parsed.get("have_phrases") or [])[:6]:
            ph_s = _clean_str(ph, 140)
            if not ph_s:
                continue
            m_item = _match_text_phrase_to_catalog(ph_s, catalog_courses, format_fn=format_fn)
            if m_item:
                have_items.append(m_item)
            else:
                have_items.append({"kind": "custom", "course_id": None, "course_code": "", "section": "", "title": ph_s, "instructor": "", "schedule_times": "", "raw_schedule_times": "", "label": ph_s})

        is_giveaway = bool(parsed.get("is_giveaway", False))
        need_items: List[Dict[str, Any]] = []
        if not is_giveaway:
            for ph in (parsed.get("need_phrases") or [])[:6]:
                ph_s = _clean_str(ph, 140)
                if not ph_s:
                    continue
                m_item = _match_text_phrase_to_catalog(ph_s, catalog_courses, format_fn=format_fn)
                if m_item:
                    need_items.append(m_item)
                else:
                    need_items.append({"kind": "custom", "course_id": None, "course_code": "", "section": "", "title": ph_s, "instructor": "", "schedule_times": "", "raw_schedule_times": "", "label": ph_s})

        ai_days = str(parsed.get("days_pattern") or "").strip().lower()
        fb_crit = fallback["need_criteria"]
        criteria = normalize_need_criteria(
            {
                "is_giveaway": is_giveaway,
                "open_to_suggestions": bool(parsed.get("open_to_suggestions", False) or fb_crit.get("open_to_suggestions")),
                "any_gened": bool(parsed.get("any_gened", False) or fb_crit.get("any_gened")),
                "gened_areas": parsed.get("gened_areas") or fb_crit.get("gened_areas") or [],
                "gened_level": (parsed.get("gened_level") if parsed.get("gened_level") in ("lower", "upper") else fb_crit.get("gened_level")) or "any",
                "days_pattern": ai_days if ai_days in ("mwf", "tth") else fb_crit.get("days_pattern", "any"),
                "time_from": parsed.get("time_from") or fb_crit.get("time_from") or "",
                "time_to": parsed.get("time_to") or fb_crit.get("time_to") or "",
            }
        )

        course_by_id = {c.id: c for c in catalog_courses}
        return {
            "have_items": normalize_have_need_items(have_items, course_by_id, by_code, format_fn=format_fn) or fallback["have_items"],
            "need_items": normalize_have_need_items(need_items, course_by_id, by_code, format_fn=format_fn),
            "need_criteria": criteria,
            "notes": _clean_str(parsed.get("extra_note"), 240),
        }
    except Exception as exc:
        logger.debug("Gemini Have-Need parse fell back to deterministic parser: %s", exc)
        return fallback
