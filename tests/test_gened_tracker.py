"""Automated tests for AUA GenEd Tracker catalog parser, major rules, and API."""

import secrets
import unittest

from aiohttp.test_utils import TestClient, TestServer
from sqlalchemy import delete

from app.database.models import UserGenEdState, WebUser
from app.database.session import engine, get_db_session, init_db
from app.database.web_crud import normalize_gened_user_payload
from app.services.gened_scraper import parse_gened_catalog_html
from app.web.server import create_jwt_token, create_web_app


SAMPLE_GENED_HTML = """
<table>
  <tr><th>Subject Code</th><th>Course Number</th><th>Course Title</th><th>Disciplinary Area</th><th>Themes</th><th>Notes</th></tr>
  <tr><td>CHSS</td><td>107</td><td>Digital Literacy and AI-Fluency</td><td>AN, SS</td><td>1,4,6</td><td></td></tr>
  <tr><td>CHSS</td><td>110</td><td>Introduction to Philosophy</td><td>AH, SS</td><td>3,6</td><td></td></tr>
  <tr><td>CSE</td><td>120</td><td>Intro to CS Concepts</td><td>QS</td><td>7</td><td>Not open to CS, DS, ES majors</td></tr>
  <tr><td>CSE</td><td>170</td><td>Genetics</td><td>QS</td><td>7</td><td>Not open to ESS, ES majors or to DS majors in the Bioinformatics track</td></tr>
  <tr><td>EC</td><td>201</td><td>Art History</td><td>AH</td><td>1</td><td>Open to EC students as Gen Ed</td></tr>
  <tr><td>CBE</td><td>171</td><td>Tourism</td><td>SS</td><td>4</td><td>Open to BAB and BSE students as Gen Ed.</td></tr>
  <tr><td>BAB</td><td>109</td><td>Calculus for Business</td><td>QS</td><td>7</td><td>Not open to CS, DS, ES and Economics majors</td></tr>
  <tr><td>CHSS</td><td>103</td><td>Armenian Language &amp; Literature 1</td><td></td><td>Foundation</td><td></td></tr>
</table>
"""


class TestGenEdTracker(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        await engine.dispose()
        await init_db()
        self._tag = secrets.token_hex(4)
        self.test_email = f"gened_test_{self._tag}@edu.aua.am"
        async with get_db_session() as session:
            u = WebUser(name="GenEd Tester", email=self.test_email, password_hash="hashed")
            session.add(u)
            await session.commit()
            await session.refresh(u)
            self.user_id = u.id

    async def asyncTearDown(self) -> None:
        async with get_db_session() as session:
            await session.execute(delete(UserGenEdState).where(UserGenEdState.user_id == self.user_id))
            await session.execute(delete(WebUser).where(WebUser.id == self.user_id))
            await session.commit()
        await engine.dispose()

    def test_parse_gened_catalog_html_areas_and_major_restrictions(self) -> None:
        rows = parse_gened_catalog_html(SAMPLE_GENED_HTML)
        by_code = {r["course_code"]: r for r in rows}

        # Foundation row (blank area) excluded from breadth catalog
        self.assertNotIn("CHSS103", by_code)

        # Typo "AN, SS" normalized cleanly to ["AH", "SS"]
        self.assertEqual(by_code["CHSS107"]["areas"], ["AH", "SS"])
        self.assertEqual(by_code["CHSS107"]["level"], "lower")

        # CSE 120 restricted for CS, DS (both tracks), ES
        self.assertEqual(
            set(by_code["CSE120"]["restricted_majors"]),
            {"BSCS", "BSDS_BA", "BSDS_BI", "BSES"},
        )

        # CSE 170 restricted for ESS, ES, and ONLY DS Bioinformatics track (not BSDS_BA!)
        self.assertIn("BSDS_BI", by_code["CSE170"]["restricted_majors"])
        self.assertNotIn("BSDS_BA", by_code["CSE170"]["restricted_majors"])
        self.assertIn("BSESS", by_code["CSE170"]["restricted_majors"])
        self.assertIn("BSES", by_code["CSE170"]["restricted_majors"])

        # EC 201 explicitly open to EC students -> BAEC NOT restricted, level = upper
        self.assertEqual(by_code["EC201"]["level"], "upper")
        self.assertNotIn("BAEC", by_code["EC201"]["restricted_majors"])

        # BAB 109 restricted for BAB (own dept) + CS, DS, ES, BSE (Economics)
        for mk in ("BAB", "BSCS", "BSDS_BA", "BSDS_BI", "BSES", "BSE"):
            self.assertIn(mk, by_code["BAB109"]["restricted_majors"])

    def test_normalize_gened_user_payload_prevents_double_counting(self) -> None:
        clean = normalize_gened_user_payload(
            major_key="bscs",
            military_exempt=True,
            raw_foundations={"EC101": "completed", "FND110_1": "in_progress", "INVALID": "completed"},
            raw_breadth_entries=[
                {
                    "id": "e1",
                    "course_code": "CHSS 110",
                    "course_title": "Introduction to Philosophy",
                    "assigned_area": "AH",
                    "eligible_areas": ["AH", "SS"],
                    "level": "lower",
                    "status": "completed",
                },
                {
                    # Duplicate course_code in another area MUST be dropped!
                    "id": "e2",
                    "course_code": "CHSS110",
                    "course_title": "Introduction to Philosophy",
                    "assigned_area": "SS",
                    "eligible_areas": ["AH", "SS"],
                    "level": "lower",
                    "status": "completed",
                },
                {
                    "id": "e3",
                    "course_code": "CHSS272",
                    "course_title": "Comparative Religion",
                    "assigned_area": "AH",
                    "eligible_areas": ["AH", "SS"],
                    "level": "upper",
                    "status": "planned",
                },
            ],
        )
        self.assertEqual(clean["major_key"], "BSCS")
        self.assertTrue(clean["military_exempt"])
        self.assertEqual(clean["foundations"], {"EC101": "completed", "FND110_1": "in_progress"})
        self.assertEqual(len(clean["breadth_entries"]), 2)
        self.assertEqual([e["course_code"] for e in clean["breadth_entries"]], ["CHSS110", "CHSS272"])

    async def test_gened_api_catalog_and_state_roundtrip(self) -> None:
        app = create_web_app()
        async with TestClient(TestServer(app)) as client:
            # 1. Public catalog loads & syncs from gened.aua.am
            r_cat = await client.get("/api/gened/catalog")
            self.assertEqual(r_cat.status, 200)
            cat = await r_cat.json()
            self.assertTrue(cat["ok"])
            self.assertGreaterEqual(cat["count"], 180)
            self.assertGreaterEqual(len(cat["majors"]), 9)
            self.assertEqual(len(cat["foundations"]), 11)

            # 2. Unauthenticated state endpoints return 401
            self.assertEqual((await client.get("/api/gened/state")).status, 401)
            self.assertEqual((await client.put("/api/gened/state", json={})).status, 401)

            # 3. Authenticated PUT + GET persists major, military waiver, foundations & breadth
            token = create_jwt_token(self.user_id)
            headers = {"Authorization": f"Bearer {token}"}
            payload = {
                "major_key": "BSES",
                "military_exempt": True,
                "foundations": {"EC101": "completed", "CHSS103": "in_progress", "FND110_1": "completed"},
                "breadth_entries": [
                    {
                        "id": "ge_1",
                        "course_code": "CHSS110",
                        "course_title": "Introduction to Philosophy",
                        "assigned_area": "AH",
                        "eligible_areas": ["AH", "SS"],
                        "level": "lower",
                        "status": "completed",
                    }
                ],
            }
            r_put = await client.put("/api/gened/state", json=payload, headers=headers)
            self.assertEqual(r_put.status, 200)
            saved = await r_put.json()
            self.assertEqual(saved["major_key"], "BSES")
            self.assertTrue(saved["military_exempt"])

            r_get = await client.get("/api/gened/state", headers=headers)
            self.assertEqual(r_get.status, 200)
            fetched = await r_get.json()
            self.assertEqual(fetched["major_key"], "BSES")
            self.assertEqual(fetched["foundations"]["EC101"], "completed")
            self.assertEqual(len(fetched["breadth_entries"]), 1)
            self.assertEqual(fetched["breadth_entries"][0]["course_code"], "CHSS110")

            # 4. Trackers tab + GenEd subtab present in index.html
            html = await (await client.get("/")).text()
            self.assertIn("Trackers", html)
            self.assertIn('id="gpaSubtabGened"', html)
            self.assertIn('id="gpaGenedSubview"', html)
            self.assertIn("/static/gened_tracker.js?v=20261223_1", html)
