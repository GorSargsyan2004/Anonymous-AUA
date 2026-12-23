"""Official AUA General Education catalog scraper and AY 2026-2027 major rules."""

from __future__ import annotations

from datetime import datetime, timezone
import html as hmod
import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

import aiohttp
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.models import GenEdCatalogCourse

logger = logging.getLogger(__name__)

GENED_COURSES_URL = "https://gened.aua.am/courses-and-their-disciplinary-areas/"

# Official AY 2026-2027 AUA Undergraduate Majors & Breadth Requirements
# (Post-Summer 2026 curriculum: Themes 1-9 eliminated; per required area:
#  at least 1 lower-division (100-level) + at least 1 upper-division (200-level)
#  + 1 additional course at either level when total=3; or 1 lower + 1 upper when total=2.)
AUA_MAJORS: List[Dict[str, Any]] = [
    {
        "key": "BSCS",
        "code": "BSCS",
        "name": "B.S. in Computer Science",
        "short_name": "Computer Science (BSCS)",
        "college": "CSE",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 3, "min_lower": 1, "min_upper": 1},
        },
        "note": "Standard 9 GenEd breadth courses (27 credits): 3 AH, 3 SS, 3 QS outside CS.",
    },
    {
        "key": "BAB",
        "code": "BAB",
        "name": "B.A. in Business",
        "short_name": "Business (BAB)",
        "college": "CBE",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 3, "min_lower": 1, "min_upper": 1},
        },
        "note": "Standard 9 GenEd breadth courses (27 credits): 3 AH, 3 SS, 3 QS. CBE 171 & CBE 272 are open to BAB as GenEd.",
    },
    {
        "key": "BSE",
        "code": "BSE",
        "name": "B.S. in Economics",
        "short_name": "Economics (BSE)",
        "college": "CBE",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 3, "min_lower": 1, "min_upper": 1},
        },
        "note": "Standard 9 GenEd breadth courses (27 credits): 3 AH, 3 SS, 3 QS outside Economics.",
    },
    {
        "key": "BAEC",
        "code": "BAEC",
        "name": "B.A. in English & Communications",
        "short_name": "English & Communications (BAEC)",
        "college": "CHSS",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 3, "min_lower": 1, "min_upper": 1},
        },
        "note": "Standard 9 GenEd breadth courses (27 credits): 3 AH, 3 SS, 3 QS. Selected EC arts courses (EC 191, EC 201–208) count as GenEd.",
    },
    {
        "key": "BAPG",
        "code": "BAPG",
        "name": "B.A. in Politics & Governance",
        "short_name": "Politics & Governance (BAPG)",
        "college": "CHSS",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 3, "min_lower": 1, "min_upper": 1},
        },
        "note": "Standard 9 GenEd breadth courses (27 credits): 3 AH, 3 SS, 3 QS. Selected PG courses (PG 112, 271–273, 282) count as GenEd.",
    },
    {
        "key": "BSDS_BA",
        "code": "BSDS (BA)",
        "name": "B.S. in Data Science — Business Analytics",
        "short_name": "Data Science — Business Analytics (BSDS)",
        "college": "CSE",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 2, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 2, "min_lower": 1, "min_upper": 1},
        },
        "note": "BSDS Business Analytics track: 3 AH + 2 SS + 2 QS breadth electives (core/track courses satisfy 1 SS & 1 QS slot; confirm track sheet with advisor).",
    },
    {
        "key": "BSDS_BI",
        "code": "BSDS (BI)",
        "name": "B.S. in Data Science — Bioinformatics",
        "short_name": "Data Science — Bioinformatics (BSDS)",
        "college": "CSE",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 2, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 2, "min_lower": 1, "min_upper": 1},
        },
        "note": "BSDS Bioinformatics track: 3 AH + 2 SS + 2 QS breadth electives (CSE 170 & ENGS 131 are restricted for Bioinformatics; confirm with advisor).",
    },
    {
        "key": "BSES",
        "code": "BSES",
        "name": "B.S. in Engineering Sciences",
        "short_name": "Engineering Sciences (BSES)",
        "college": "CSE",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 0, "min_lower": 0, "min_upper": 0, "fulfilled_by_major": True},
        },
        "note": "BSES fulfills Quantitative Sciences (QS) natively via the Engineering core; complete 6 breadth courses (3 AH + 3 SS).",
    },
    {
        "key": "BSESS",
        "code": "BSESS",
        "name": "B.S. in Environmental & Sustainability Sciences",
        "short_name": "Environmental & Sustainability (BSESS)",
        "college": "CSE",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 3, "min_lower": 1, "min_upper": 1},
        },
        "note": "Standard 9 GenEd breadth courses (27 credits): 3 AH, 3 SS, 3 QS outside ESS.",
    },
    {
        "key": "BSN",
        "code": "BSN",
        "name": "B.S. in Nursing",
        "short_name": "Nursing (BSN)",
        "college": "SPH",
        "requirements": {
            "AH": {"total": 3, "min_lower": 1, "min_upper": 1},
            "SS": {"total": 3, "min_lower": 1, "min_upper": 1},
            "QS": {"total": 3, "min_lower": 1, "min_upper": 1},
        },
        "note": "BSN bridging program has tailored GenEd exemptions depending on prior nursing diploma; verify exact waived slots with SPH advisor.",
    },
]

AUA_MAJOR_KEYS = {m["key"] for m in AUA_MAJORS}

# Official AY 2026-2027 Foundation Courses Checklist
AUA_FOUNDATION_ITEMS: List[Dict[str, Any]] = [
    {"key": "EC101", "code": "EC 101", "title": "Freshman Seminar 1", "credits": 3, "group": "credit", "prev": "FND 101"},
    {"key": "EC102", "code": "EC 102", "title": "Freshman Seminar 2", "credits": 3, "group": "credit", "prev": "FND 102"},
    {"key": "CHSS103", "code": "CHSS 103", "title": "Armenian Language & Literature 1", "credits": 3, "group": "credit", "prev": "FND 103"},
    {"key": "CHSS104", "code": "CHSS 104", "title": "Armenian Language & Literature 2", "credits": 3, "group": "credit", "prev": "FND 104"},
    {"key": "CHSS223", "code": "CHSS 223", "title": "Armenian History 1", "credits": 3, "group": "credit", "prev": "FND 221"},
    {"key": "CHSS224", "code": "CHSS 224", "title": "Armenian History 2", "credits": 3, "group": "credit", "prev": "FND 222"},
    {"key": "FND100", "code": "FND 100", "title": "AUA Essentials for Freshmen", "credits": 0, "group": "non_credit", "prev": ""},
    {"key": "FND152", "code": "FND 152", "title": "First Aid (Self-Paced)", "credits": 0, "group": "non_credit", "military_waivable": True, "prev": ""},
    {"key": "FND153", "code": "FND 153", "title": "Civil Defense (Self-Paced)", "credits": 0, "group": "non_credit", "military_waivable": True, "prev": ""},
    {"key": "FND110_1", "code": "FND 110", "title": "Physical Education — Semester 1", "credits": 0, "group": "non_credit", "prev": ""},
    {"key": "FND110_2", "code": "FND 110", "title": "Physical Education — Semester 2", "credits": 0, "group": "non_credit", "prev": ""},
]

AUA_FOUNDATION_KEYS = {item["key"] for item in AUA_FOUNDATION_ITEMS}

_DEPT_OWN_MAJORS: Dict[str, List[str]] = {
    "BAB": ["BAB"],
    "ECON": ["BSE"],
    "CS": ["BSCS"],
    "DS": ["BSDS_BA", "BSDS_BI"],
    "ENGS": ["BSES"],
    "ESS": ["BSESS"],
    "EC": ["BAEC"],
    "PG": ["BAPG"],
    "NUR": ["BSN"],
}


def _parse_areas(raw_area: str) -> List[str]:
    out: List[str] = []
    for tok in re.split(r"[,/\s]+", (raw_area or "").upper()):
        tok = tok.strip()
        if tok == "AN":
            # Known typo on gened.aua.am (CHSS 107 "AN, SS" -> AH, SS)
            tok = "AH"
        if tok in {"AH", "SS", "QS"} and tok not in out:
            out.append(tok)
    return out


def _detect_level(course_number: str) -> str:
    m = re.search(r"(\d+)", str(course_number or ""))
    if not m:
        return "lower"
    num = int(m.group(1))
    return "upper" if num >= 200 else "lower"


def _parse_restricted_majors(subject_code: str, notes: str) -> List[str]:
    """Extract canonical major keys for which this course is NOT eligible as GenEd."""
    restricted: set[str] = set()
    note_text = str(notes or "").strip()
    low = note_text.lower()

    # Check explicit "Open to <X> students as Gen Ed" overrides first
    explicitly_open: set[str] = set()
    for open_m in re.finditer(r"open to ([^.;]+)", low):
        # Skip if immediately preceded by "not "
        start_idx = open_m.start()
        if start_idx >= 4 and low[start_idx - 4 : start_idx] == "not ":
            continue
        seg = open_m.group(1)
        if re.search(r"\bbab\b", seg):
            explicitly_open.add("BAB")
        if re.search(r"\bbse\b|\beconomics\b", seg):
            explicitly_open.add("BSE")
        if re.search(r"\bec\b|\bbaec\b", seg):
            explicitly_open.add("BAEC")
        if re.search(r"\bpg\b|\bbapg\b", seg):
            explicitly_open.add("BAPG")

    # Parse all "Not open to ..." clauses
    for not_m in re.finditer(r"not open to ([^.]+)", low):
        seg = not_m.group(1)
        # Handle Bioinformatics-track-only DS restriction separately
        bio_only = bool(re.search(r"ds\s+(?:majors|students)\s+in\s+the\s+bioinformatics\s+track", seg))
        if bio_only:
            restricted.add("BSDS_BI")
            seg_clean = re.sub(r"or\s+to\s+ds\s+(?:majors|students)\s+in\s+the\s+bioinformatics\s+track", "", seg)
        else:
            seg_clean = seg

        if re.search(r"\bcs\b|\bbscs\b", seg_clean):
            restricted.add("BSCS")
        if re.search(r"\bds\b|\bbsds\b", seg_clean):
            restricted.update({"BSDS_BA", "BSDS_BI"})
        if re.search(r"\bes\b|\bbses\b", seg_clean):
            restricted.add("BSES")
        if re.search(r"\bess\b|\bbsess\b", seg_clean):
            restricted.add("BSESS")
        if re.search(r"\bbab\b", seg_clean):
            restricted.add("BAB")
        if re.search(r"\bbse\b|\beconomics\b", seg_clean):
            restricted.add("BSE")
        if re.search(r"\bec\b|\bbaec\b", seg_clean):
            restricted.add("BAEC")
        if re.search(r"\bpg\b|\bbapg\b", seg_clean):
            restricted.add("BAPG")
        if re.search(r"\bbsn\b|\bnursing\b", seg_clean):
            restricted.add("BSN")

    # Department-own courses cannot be used by that major unless explicitly marked "Open to ..."
    subj = (subject_code or "").strip().upper()
    for own_major in _DEPT_OWN_MAJORS.get(subj, []):
        if own_major not in explicitly_open:
            restricted.add(own_major)

    return sorted(restricted)


def parse_gened_catalog_html(html_text: str) -> List[Dict[str, Any]]:
    """Parse gened.aua.am courses table into normalized breadth course dicts."""
    trs = re.findall(r"<tr[^>]*>(.*?)</tr>", html_text or "", flags=re.S | re.I)
    merged: Dict[str, Dict[str, Any]] = {}

    for tr in trs:
        cells = [
            re.sub(r"\s+", " ", hmod.unescape(re.sub(r"<[^>]+>", " ", c))).strip()
            for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", tr, flags=re.S | re.I)
        ]
        if len(cells) < 4:
            continue
        subj = cells[0].upper().strip()
        num = cells[1].upper().strip()
        title = cells[2].strip()
        areas = _parse_areas(cells[3])
        notes = cells[5].strip() if len(cells) >= 6 else ""

        if not subj or not num or subj == "SUBJECT CODE" or not areas:
            continue

        code = re.sub(r"\s+", "", f"{subj}{num}").upper()
        restricted = _parse_restricted_majors(subj, notes)
        level = _detect_level(num)

        if code in merged:
            existing = merged[code]
            for a in areas:
                if a not in existing["areas"]:
                    existing["areas"].append(a)
            for rm in restricted:
                if rm not in existing["restricted_majors"]:
                    existing["restricted_majors"].append(rm)
            if notes and notes not in (existing["notes"] or ""):
                existing["notes"] = f"{existing['notes']} {notes}".strip()
        else:
            merged[code] = {
                "course_code": code,
                "subject_code": subj,
                "course_number": num,
                "course_title": title[:256],
                "areas": areas,
                "level": level,
                "restricted_majors": restricted,
                "notes": notes,
            }

    return sorted(merged.values(), key=lambda x: (x["subject_code"], x["course_number"]))


async def fetch_gened_catalog_from_web() -> List[Dict[str, Any]]:
    """Fetch and parse official AUA GenEd breadth courses from gened.aua.am."""
    timeout = aiohttp.ClientTimeout(total=18)
    headers = {"User-Agent": "AUAHub-GenEdSync/1.0 (+https://auahub.am)"}
    async with aiohttp.ClientSession(timeout=timeout, headers=headers) as client:
        async with client.get(GENED_COURSES_URL) as resp:
            if resp.status != 200:
                raise RuntimeError(f"gened.aua.am returned HTTP {resp.status}")
            html_text = await resp.text()
    rows = parse_gened_catalog_html(html_text)
    if len(rows) < 50:
        raise RuntimeError(f"Unexpectedly small GenEd catalog parsed: {len(rows)} rows")
    return rows


async def sync_gened_catalog(session: AsyncSession) -> Tuple[int, bool]:
    """Sync official GenEd catalog into PostgreSQL. Returns (count, fetched_from_web)."""
    rows = await fetch_gened_catalog_from_web()
    existing_res = await session.execute(select(GenEdCatalogCourse))
    existing_map: Dict[str, GenEdCatalogCourse] = {
        c.course_code.upper(): c for c in existing_res.scalars().all()
    }

    now_utc = datetime.now(timezone.utc)
    for item in rows:
        code = item["course_code"].upper()
        areas_json = json.dumps(item["areas"], ensure_ascii=False)
        restricted_json = json.dumps(item["restricted_majors"], ensure_ascii=False)
        row = existing_map.get(code)
        if row:
            row.subject_code = item["subject_code"]
            row.course_number = item["course_number"]
            row.course_title = item["course_title"]
            row.areas_json = areas_json
            row.level = item["level"]
            row.restricted_majors_json = restricted_json
            row.notes = item["notes"] or None
            row.updated_at = now_utc
        else:
            session.add(
                GenEdCatalogCourse(
                    course_code=code,
                    subject_code=item["subject_code"],
                    course_number=item["course_number"],
                    course_title=item["course_title"],
                    areas_json=areas_json,
                    level=item["level"],
                    restricted_majors_json=restricted_json,
                    notes=item["notes"] or None,
                    updated_at=now_utc,
                )
            )
    await session.commit()
    logger.info("Synced %d official AUA GenEd courses from gened.aua.am.", len(rows))
    return len(rows), True
