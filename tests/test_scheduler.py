"""Automated tests for AUA Hub Course & Week Scheduler backend & API."""

import secrets
import unittest

from aiohttp.test_utils import TestClient, TestServer
from sqlalchemy import delete

from app.database.models import Course, UserScheduleState, WebUser
from app.database.session import engine, get_db_session, init_db
from app.database.web_crud import (
    get_user_schedule_state,
    normalize_schedule_plans,
    upsert_user_schedule_state,
)
from app.services.sonis_scraper import parse_sonis_courses_html
from app.web.server import create_jwt_token, create_web_app


class TestCourseScheduler(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        await engine.dispose()
        await init_db()
        self._tag = secrets.token_hex(4)
        self.sem_label = f"Test Sem {self._tag}"
        self.other_sem_label = f"Other Sem {self._tag}"
        self.test_email = f"sched_test_{self._tag}@edu.aua.am"

        async with get_db_session() as session:
            user = WebUser(
                name="Scheduler Tester",
                email=self.test_email,
                password_hash="hashed",
            )
            session.add(user)
            await session.flush()
            self.user_id = user.id

            c1 = Course(
                semester_label=self.sem_label,
                school_year_code="2027",
                semester_code="1",
                course_code="CS121",
                course_title="Data Structures",
                section="A",
                credits="3",
                instructor="Test Prof",
                schedule_times="TUE 10:30am-11:50am, THU 10:30am-11:50am",
                location="PAB 208E",
                seats_taken=38,
                seats_total=40,
                seats_waiting=0,
            )
            c2 = Course(
                semester_label=self.sem_label,
                school_year_code="2027",
                semester_code="1",
                course_code="BAB101",
                course_title="Intro to Business",
                section="B",
                credits="3",
                instructor="Prof Two",
                schedule_times="MON 9:30am-10:20am, WED 9:30am-10:20am, FRI 9:30am-10:20am",
                location="MB 301",
                seats_taken=40,
                seats_total=40,
                seats_waiting=2,
            )
            c_other = Course(
                semester_label=self.other_sem_label,
                school_year_code="2026",
                semester_code="3",
                course_code="OLD999",
                course_title="Old Course",
                section="0",
                credits="3",
                instructor="Old Prof",
                schedule_times="TBD",
                location="",
            )
            session.add_all([c1, c2, c_other])
            await session.commit()
            await session.refresh(c1)
            await session.refresh(c2)
            await session.refresh(c_other)
            self.c1_id = c1.id
            self.c2_id = c2.id
            self.c_other_id = c_other.id

    async def asyncTearDown(self) -> None:
        async with get_db_session() as session:
            await session.execute(delete(UserScheduleState).where(UserScheduleState.user_id == self.user_id))
            await session.execute(
                delete(Course).where(Course.semester_label.in_([self.sem_label, self.other_sem_label]))
            )
            await session.execute(delete(WebUser).where(WebUser.id == self.user_id))
            await session.commit()
        await engine.dispose()

    def test_parse_sonis_courses_html_extracts_seats_and_location(self) -> None:
        sample_html = """
        <table id="crsbysemester">
          <tr>
            <td><span class="title">Introduction to Business</span> <span class="crsbysemester_course_id">(BAB101)</span></td>
            <td>A</td><td>15W</td><td>3</td><td>AUA Main Campus</td>
            <td>Michael Kouchakdjian</td>
            <td>TUE 3:00pm-4:20pm, THU 3:00pm-4:20pm</td>
            <td>37/40</td><td>3</td><td></td><td></td>
            <td>Classroom 208E Paramaz Avedissian Building</td>
          </tr>
        </table>
        """
        rows = parse_sonis_courses_html(sample_html)
        self.assertEqual(len(rows), 1)
        r = rows[0]
        self.assertEqual(r["course_code"], "BAB101")
        self.assertEqual(r["seats_taken"], 37)
        self.assertEqual(r["seats_total"], 40)
        self.assertEqual(r["seats_waiting"], 3)
        self.assertIn("208E", r["location"])

    def test_normalize_schedule_plans_validation(self) -> None:
        normalized = normalize_schedule_plans(
            {
                "plan_a": {
                    "name": "Primary Plan\x00",
                    "course_ids": [self.c1_id, self.c1_id, self.c_other_id, -4, "bad"],
                    "custom_items": [
                        {
                            "id": "cust_picsart",
                            "title": "PicsArt Academy",
                            "days": ["SA", "T", "TH", "T"],
                            "start_time": "17:00",
                            "end_time": "19:30",
                            "location": "Azatutyan",
                            "color": "violet",
                        },
                        {
                            # Invalid: end_time <= start_time
                            "id": "cust_bad_time",
                            "title": "Broken Block",
                            "days": ["MON"],
                            "start_time": "15:00",
                            "end_time": "14:00",
                        },
                    ],
                }
            },
            valid_course_ids={self.c1_id, self.c2_id},
        )
        self.assertEqual(normalized["plan_a"]["name"], "Primary Plan")
        self.assertEqual(normalized["plan_a"]["course_ids"], [self.c1_id])
        self.assertEqual(len(normalized["plan_a"]["custom_items"]), 1)
        cust = normalized["plan_a"]["custom_items"][0]
        self.assertEqual(cust["title"], "PicsArt Academy")
        self.assertEqual(cust["days"], ["TUE", "THU", "SAT"])
        self.assertEqual(cust["color"], "violet")
        self.assertEqual(normalized["plan_b"]["course_ids"], [])
        self.assertEqual(normalized["plan_c"]["course_ids"], [])

    async def test_scheduler_api_auth_and_persistence_roundtrip(self) -> None:
        app = create_web_app()
        async with TestClient(TestServer(app)) as client:
            # 1. Unauthenticated access returns 401
            r_unauth_get = await client.get("/api/scheduler/state")
            self.assertEqual(r_unauth_get.status, 401)
            r_unauth_put = await client.put("/api/scheduler/state", json={"plans": {}})
            self.assertEqual(r_unauth_put.status, 401)

            # 2. Index HTML includes Scheduler nav tab strictly between GPA Tracker and Have-Need
            r_index = await client.get("/")
            self.assertEqual(r_index.status, 200)
            html = await r_index.text()
            idx_gpa = html.index('data-view="gpa-tracker"')
            idx_sched = html.index('data-view="scheduler"')
            idx_hn = html.index('data-view="have-need"')
            self.assertTrue(idx_gpa < idx_sched < idx_hn)
            self.assertIn('id="view-scheduler"', html)

            # 3. /api/courses supports limit=1500, semester filter, raw_schedule_times, and available_semesters
            r_courses = await client.get(f"/api/courses?limit=1500&semester={self.sem_label}")
            self.assertEqual(r_courses.status, 200)
            c_payload = await r_courses.json()
            self.assertEqual(c_payload["semester"], self.sem_label)
            self.assertIn(self.sem_label, c_payload["available_semesters"])
            self.assertEqual(len(c_payload["courses"]), 2)
            self.assertTrue(all("raw_schedule_times" in c for c in c_payload["courses"]))
            by_code = {c["course_code"]: c for c in c_payload["courses"]}
            self.assertEqual(by_code["CS121"]["seats_taken"], 38)
            self.assertEqual(by_code["CS121"]["seats_total"], 40)
            self.assertEqual(by_code["CS121"]["seats_available"], 2)
            self.assertFalse(by_code["CS121"]["is_full"])
            self.assertEqual(by_code["BAB101"]["seats_taken"], 40)
            self.assertEqual(by_code["BAB101"]["seats_total"], 40)
            self.assertEqual(by_code["BAB101"]["seats_available"], 0)
            self.assertEqual(by_code["BAB101"]["seats_waiting"], 2)
            self.assertTrue(by_code["BAB101"]["is_full"])

            # 4. Authenticated PUT & GET round-trip persists schedule & filters cross-semester IDs
            token = create_jwt_token(self.user_id)
            headers = {"Authorization": f"Bearer {token}"}
            put_body = {
                "semester": self.sem_label,
                "active_plan_key": "plan_b",
                "plans": {
                    "plan_a": {
                        "name": "Plan A",
                        "course_ids": [self.c1_id, self.c2_id, self.c_other_id],
                        "custom_items": [
                            {
                                "id": "cust_1",
                                "title": "PicsArt Academy",
                                "days": ["TUE", "THU", "SAT"],
                                "start_time": "17:00",
                                "end_time": "19:00",
                                "location": "Yerevan",
                                "color": "emerald",
                            }
                        ],
                    },
                    "plan_b": {
                        "name": "Backup Plan",
                        "course_ids": [self.c2_id],
                        "custom_items": [],
                    },
                },
            }
            r_put = await client.put("/api/scheduler/state", json=put_body, headers=headers)
            self.assertEqual(r_put.status, 200)
            saved = await r_put.json()
            self.assertTrue(saved["ok"])
            self.assertEqual(saved["active_plan_key"], "plan_b")
            self.assertEqual(saved["plans"]["plan_a"]["course_ids"], [self.c1_id, self.c2_id])
            self.assertEqual(saved["plans"]["plan_a"]["custom_items"][0]["days"], ["TUE", "THU", "SAT"])

            r_get = await client.get(f"/api/scheduler/state?semester={self.sem_label}", headers=headers)
            self.assertEqual(r_get.status, 200)
            fetched = await r_get.json()
            self.assertEqual(fetched["active_plan_key"], "plan_b")
            self.assertEqual(fetched["plans"]["plan_b"]["name"], "Backup Plan")
            self.assertEqual(fetched["plans"]["plan_b"]["course_ids"], [self.c2_id])
            self.assertEqual(fetched["plans"]["plan_a"]["custom_items"][0]["title"], "PicsArt Academy")
