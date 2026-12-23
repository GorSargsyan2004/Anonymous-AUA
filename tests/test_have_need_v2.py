"""Automated tests for Have-Need & Giveaways v2 (parser, smart matcher, guest tokens, API, and Telegram /swap)."""

import asyncio
import json
import secrets
import unittest
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import TestClient, TestServer
from sqlalchemy import delete, select

from app.database.models import Course, GenEdCatalogCourse, HaveNeedPost, User, UserNotification, WebUser
from app.database.session import engine, get_db_session, init_db
from app.database.web_crud import create_have_need_post, get_active_semester_label
from app.handlers.web_bridge import build_swap_hub_view
from app.services.have_need_engine import (
    _deterministic_parse_swap_text,
    course_to_item_dict,
    evaluate_posts_match,
    hash_guest_manage_token,
    normalize_need_criteria,
)
from app.web.server import create_jwt_token, create_web_app, process_have_need_matches


class TestHaveNeedV2(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        await engine.dispose()
        await init_db()
        self._tag = secrets.token_hex(4).upper()
        self.sem = f"TestSem-{self._tag}"
        self.tg_uid_a = 991100000 + int(secrets.token_hex(2), 16)
        self.tg_uid_b = self.tg_uid_a + 1
        self.course_ids = []
        self.gened_codes = []
        self.post_ids = []

        async with get_db_session() as session:
            active_sem = await get_active_semester_label(session)
            if active_sem:
                self.sem = active_sem
            u1 = WebUser(
                name="Swap Alice",
                email=f"swap_alice_{self._tag.lower()}@edu.aua.am",
                password_hash="hashed",
            )
            u2 = WebUser(
                name="Swap Bob",
                email=f"swap_bob_{self._tag.lower()}@edu.aua.am",
                password_hash="hashed",
            )
            tg1 = User(id=self.tg_uid_a, username=f"tg_swap_{self._tag.lower()}")
            tg2 = User(id=self.tg_uid_b, username=f"tg_peer_{self._tag.lower()}")
            session.add_all([u1, u2, tg1, tg2])
            await session.flush()
            self.user_a_id = u1.id
            self.user_b_id = u2.id

            common_sem = {
                "semester_label": self.sem,
                "school_year_code": "2627",
                "semester_code": "2",
                "credits": "3",
            }
            c_music = Course(
                **common_sem,
                course_code=f"CHSS241{self._tag[:2]}",
                course_title="Armenian Music",
                section="A",
                instructor="A. Komitas",
                schedule_times="MON 4:30pm-5:20pm, WED 4:30pm-5:20pm, FRI 4:30pm-5:20pm",
            )
            c_phil_aft = Course(
                **common_sem,
                course_code=f"CHSS110{self._tag[:2]}",
                course_title="Introduction to Philosophy",
                section="A",
                instructor="D. Hume",
                schedule_times="TUE 1:30pm-2:45pm, THU 1:30pm-2:45pm",
            )
            c_phil_morn = Course(
                **common_sem,
                course_code=f"CHSS110{self._tag[:2]}",
                course_title="Introduction to Philosophy",
                section="B",
                instructor="D. Hume",
                schedule_times="TUE 9:00am-10:15am, THU 9:00am-10:15am",
            )
            c_hist_saf = Course(
                **common_sem,
                course_code=f"CHSS112{self._tag[:2]}",
                course_title="Armenian History 2",
                section="A",
                instructor="R. Safrastyan",
                schedule_times="TUE 12:30pm-1:45pm, THU 12:30pm-1:45pm",
            )
            c_hist_man = Course(
                **common_sem,
                course_code=f"CHSS112{self._tag[:2]}",
                course_title="Armenian History 2",
                section="B",
                instructor="S. Manukyan",
                schedule_times="TUE 12:30pm-1:45pm, THU 12:30pm-1:45pm",
            )
            c_cb = Course(
                **common_sem,
                course_code=f"BUS245{self._tag[:2]}",
                course_title="Consumer Behavior",
                section="A",
                instructor="Liana",
                schedule_times="MON 10:30am-11:20am, WED 10:30am-11:20am, FRI 10:30am-11:20am",
            )
            c_gh = Course(
                **common_sem,
                course_code=f"PH101{self._tag[:2]}",
                course_title="Global Health",
                section="A",
                instructor="V. Petrosyan",
                schedule_times="TUE 3:00pm-4:15pm, THU 3:00pm-4:15pm",
            )
            session.add_all([c_music, c_phil_aft, c_phil_morn, c_hist_saf, c_hist_man, c_cb, c_gh])
            await session.flush()

            self.catalog = [c_music, c_phil_aft, c_phil_morn, c_hist_saf, c_hist_man, c_cb, c_gh]
            self.course_ids = [c.id for c in self.catalog]
            self.c_music = c_music
            self.c_phil_aft = c_phil_aft
            self.c_phil_morn = c_phil_morn
            self.c_hist_saf = c_hist_saf
            self.c_hist_man = c_hist_man
            self.c_cb = c_cb
            self.c_gh = c_gh

            ge_phil = GenEdCatalogCourse(
                course_code=c_phil_aft.course_code,
                subject_code="CHSS",
                course_number="110",
                course_title="Introduction to Philosophy",
                level="lower",
                areas_json=json.dumps(["AH", "SS"]),
                restricted_majors_json=json.dumps([]),
            )
            session.add(ge_phil)
            self.gened_codes.append(c_phil_aft.course_code)
            await session.commit()

    async def asyncTearDown(self) -> None:
        async with get_db_session() as session:
            await session.execute(
                delete(UserNotification).where(
                    UserNotification.recipient_id.in_([self.user_a_id, self.user_b_id])
                )
            )
            await session.execute(
                delete(HaveNeedPost).where(
                    (HaveNeedPost.web_user_id.in_([self.user_a_id, self.user_b_id]))
                    | (HaveNeedPost.telegram_user_id.in_([self.tg_uid_a, self.tg_uid_b]))
                    | (HaveNeedPost.id.in_(self.post_ids or [-1]))
                )
            )
            if self.gened_codes:
                await session.execute(
                    delete(GenEdCatalogCourse).where(GenEdCatalogCourse.course_code.in_(self.gened_codes))
                )
            if self.course_ids:
                await session.execute(delete(Course).where(Course.id.in_(self.course_ids)))
            await session.execute(delete(WebUser).where(WebUser.id.in_([self.user_a_id, self.user_b_id])))
            await session.execute(delete(User).where(User.id.in_([self.tg_uid_a, self.tg_uid_b])))
            await session.commit()
        await engine.dispose()

    def test_deterministic_parser_real_aua_telegram_messages(self) -> None:
        # 1. Consumer Behavior -> Suggestions on TT
        p1 = _deterministic_parse_swap_text(
            "Have: Consumer Behavior (Liana)\nNeed: Suggestions (on TT)",
            self.catalog,
        )
        self.assertEqual(len(p1["have_items"]), 1)
        self.assertEqual(p1["have_items"][0]["course_id"], self.c_cb.id)
        self.assertTrue(p1["need_criteria"]["open_to_suggestions"])
        self.assertEqual(p1["need_criteria"]["days_pattern"], "tth")

        # 2. Armenian Music -> Any GenEd 12:00 pm - 3:30 pm
        p2 = _deterministic_parse_swap_text(
            f"HAVE: Armenian Music ({self.c_music.course_code}), Mon/Wed/Fri 4:30–5:20 pm\n"
            "NEED: Any GenEd that starts at 12:00 pm or later and ends by 3:30 pm. Any days, any subject",
            self.catalog,
        )
        self.assertEqual(p2["have_items"][0]["course_id"], self.c_music.id)
        self.assertTrue(p2["need_criteria"]["any_gened"])
        self.assertEqual(p2["need_criteria"]["time_from"], "12:00")
        self.assertEqual(p2["need_criteria"]["time_to"], "15:30")

        # 3. Armlish 'kam' splitting multiple custom Need alternatives
        p3 = _deterministic_parse_swap_text(
            "Have: nanotechnology\nNeed: human development, kam healthy lifestyle, kam osipyani creativityn",
            self.catalog,
        )
        self.assertEqual(len(p3["have_items"]), 1)
        self.assertEqual(len(p3["need_items"]), 3)

        # 4. Shorthand 'History 2 R.Safrastyan -> S.Manukyan' inherits course from Have
        p4 = _deterministic_parse_swap_text(
            "Have: History 2 R.Safrastyan\nNeed: S.Manukyan",
            self.catalog,
        )
        self.assertEqual(p4["have_items"][0]["course_id"], self.c_hist_saf.id)
        self.assertEqual(p4["need_items"][0]["course_id"], self.c_hist_man.id)

        # 5. Free Giveaway / Dropping detection
        p5 = _deterministic_parse_swap_text(
            "Have: Global Health\nNeed: Giveaway / Dropping",
            self.catalog,
        )
        self.assertEqual(p5["have_items"][0]["course_id"], self.c_gh.id)
        self.assertTrue(p5["need_criteria"]["is_giveaway"])
        self.assertEqual(p5["need_items"], [])

        # 6. Multi-code with spaced/unspaced codes + 'Suggestions on M/W/F' + TG timestamp header
        p6 = _deterministic_parse_swap_text(
            f"[12/23/2026 7:25 PM] A.: Have : {self.c_music.course_code}, {self.c_cb.course_code[:3]} {self.c_cb.course_code[3:]}\n"
            "Need: Suggestions on M/W/F",
            self.catalog,
        )
        self.assertEqual(len(p6["have_items"]), 2)
        self.assertEqual({it["course_id"] for it in p6["have_items"]}, {self.c_music.id, self.c_cb.id})
        self.assertTrue(p6["need_criteria"]["open_to_suggestions"])
        self.assertEqual(p6["need_criteria"]["days_pattern"], "mwf")
        self.assertEqual(p6["need_items"], [])

        # 7. Multi-line Have titles + Hybrid Need ('Suggestions on Tue/Thr , Global Health')
        p7 = _deterministic_parse_swap_text(
            "[12/23/2026 7:31 PM] .: Have:   Armenian Music\nConsumer Behavior\n\n"
            "need:   Suggestions on Tue/Thr , Global Health",
            self.catalog,
        )
        self.assertEqual([it["course_id"] for it in p7["have_items"]], [self.c_music.id, self.c_cb.id])
        self.assertTrue(p7["need_criteria"]["open_to_suggestions"])
        self.assertEqual(p7["need_criteria"]["days_pattern"], "tth")
        self.assertEqual(len(p7["need_items"]), 1)
        self.assertEqual(p7["need_items"][0]["course_id"], self.c_gh.id)

    def test_smart_matcher_gened_time_window_suggestions_and_giveaway(self) -> None:
        gened_map = {
            self.c_phil_aft.course_code.upper(): {"areas": ["AH", "SS"], "level": "lower"},
        }

        # Student A has Armenian Music, needs Any GenEd between 12:00 and 15:30
        post_a = HaveNeedPost(
            id=101,
            web_user_id=self.user_a_id,
            have_items_json=json.dumps([course_to_item_dict(self.c_music)]),
            need_items_json="[]",
            need_criteria_json=json.dumps(
                normalize_need_criteria({"any_gened": True, "time_from": "12:00", "time_to": "15:30"})
            ),
            contact_dm="@alice",
        )

        # Student B1 has Philosophy (1:30pm-2:45pm, GenEd) and needs Armenian Music -> MATCH!
        post_b_ok = HaveNeedPost(
            id=102,
            web_user_id=self.user_b_id,
            have_items_json=json.dumps([course_to_item_dict(self.c_phil_aft)]),
            need_items_json=json.dumps([{"kind": "course_any", "course_code": self.c_music.course_code}]),
            need_criteria_json=json.dumps(normalize_need_criteria({})),
            contact_dm="@bob",
        )
        self.assertEqual(evaluate_posts_match(post_a, post_b_ok, gened_map), "swap")

        # Student B2 has Philosophy at 9:00am-10:15am (outside 12:00-15:30 window) -> NO MATCH!
        post_b_early = HaveNeedPost(
            id=103,
            web_user_id=self.user_b_id,
            have_items_json=json.dumps([course_to_item_dict(self.c_phil_morn)]),
            need_items_json=json.dumps([{"kind": "course_any", "course_code": self.c_music.course_code}]),
            need_criteria_json=json.dumps(normalize_need_criteria({})),
            contact_dm="@bob",
        )
        self.assertIsNone(evaluate_posts_match(post_a, post_b_early, gened_map))

        # Free Giveaway: Donor drops Global Health -> matches Seeker who needs Global Health!
        post_giveaway = HaveNeedPost(
            id=104,
            web_user_id=self.user_a_id,
            have_items_json=json.dumps([course_to_item_dict(self.c_gh)]),
            need_items_json="[]",
            need_criteria_json=json.dumps(normalize_need_criteria({"is_giveaway": True})),
            contact_dm="@donor",
        )
        post_seeker = HaveNeedPost(
            id=105,
            web_user_id=self.user_b_id,
            have_items_json=json.dumps([course_to_item_dict(self.c_cb)]),
            need_items_json=json.dumps([course_to_item_dict(self.c_gh)]),
            need_criteria_json=json.dumps(normalize_need_criteria({})),
            contact_dm="@seeker",
        )
        self.assertEqual(evaluate_posts_match(post_giveaway, post_seeker, gened_map), "giveaway")
        self.assertEqual(evaluate_posts_match(post_seeker, post_giveaway, gened_map), "giveaway")

        # Two unconstrained 'Open to Suggestions' posts do NOT false-positive match each other
        sugg_1 = HaveNeedPost(
            id=106,
            web_user_id=self.user_a_id,
            have_items_json=json.dumps([course_to_item_dict(self.c_cb)]),
            need_items_json="[]",
            need_criteria_json=json.dumps(normalize_need_criteria({"open_to_suggestions": True})),
            contact_dm="@s1",
        )
        sugg_2 = HaveNeedPost(
            id=107,
            web_user_id=self.user_b_id,
            have_items_json=json.dumps([course_to_item_dict(self.c_gh)]),
            need_items_json="[]",
            need_criteria_json=json.dumps(normalize_need_criteria({"open_to_suggestions": True})),
            contact_dm="@s2",
        )
        self.assertIsNone(evaluate_posts_match(sugg_1, sugg_2, gened_map))

    async def test_guest_lifecycle_filters_and_legacy_v1_api(self) -> None:
        app = create_web_app()
        auth_token = create_jwt_token(self.user_a_id, token_version=1)
        auth_headers = {"Authorization": f"Bearer {auth_token}"}

        with patch("app.web.server._require_turnstile_if_enabled", new=AsyncMock(return_value=None)):
            async with TestClient(TestServer(app)) as client:
                # 1. Guest Quick-Post (no login cookie / no Bearer token)
                guest_resp = await client.post(
                    "/api/have-need",
                    json={
                        "have_items": [{"kind": "section", "course_id": self.c_music.id}],
                        "need_items": [],
                        "need_criteria": {
                            "any_gened": True,
                            "gened_areas": ["AH"],
                            "time_from": "12:00",
                            "time_to": "15:30",
                        },
                        "guest_name": "Lilit G.",
                        "contact_dm": "@lilit_guest",
                        "notes": "DM before 6pm",
                        "is_anonymous": False,
                    },
                )
                self.assertEqual(guest_resp.status, 200)
                guest_data = await guest_resp.json()
                self.assertTrue(guest_data["ok"])
                manage_token = guest_data.get("manage_token")
                self.assertTrue(manage_token and len(manage_token) >= 20)
                guest_post_id = guest_data["post"]["id"]
                self.post_ids.append(guest_post_id)
                self.assertEqual(guest_data["post"]["source"], "web_guest")
                self.assertTrue(guest_data["post"]["is_owner"])
                self.assertTrue(guest_data["post"]["is_guest_owner"])
                self.assertEqual(guest_data["post"]["author"]["name"], "Lilit G.")

                # Verify DB stores SHA-256 hash, NEVER raw manage_token
                async with get_db_session() as session:
                    db_row = await session.get(HaveNeedPost, guest_post_id)
                    self.assertIsNotNone(db_row)
                    self.assertEqual(db_row.guest_token_hash, hash_guest_manage_token(manage_token))
                    self.assertNotEqual(db_row.guest_token_hash, manage_token)
                    self.assertIsNotNone(db_row.expires_at)

                # 2. Guest 'My Posts' filter works ONLY when X-Guest-Manage-Tokens is sent
                mine_empty = await (await client.get("/api/have-need?mine=1")).json()
                self.assertEqual(mine_empty["posts"], [])

                mine_found = await (
                    await client.get(
                        "/api/have-need?mine=1",
                        headers={"X-Guest-Manage-Tokens": manage_token},
                    )
                ).json()
                self.assertEqual([p["id"] for p in mine_found["posts"]], [guest_post_id])

                # 3. Category filter (?filter=gened) finds the guest post
                gened_feed = await (await client.get("/api/have-need?filter=gened")).json()
                self.assertIn(guest_post_id, [p["id"] for p in gened_feed["posts"]])

                # 4. Authenticated user posts a matching Legacy v1 swap -> triggers match!
                v1_resp = await client.post(
                    "/api/have-need",
                    headers=auth_headers,
                    json={
                        "have_course_id": self.c_phil_aft.id,
                        "need_course_id": self.c_music.id,
                        "contact_dm": "@swap_alice",
                        "notify_email": False,
                    },
                )
                self.assertEqual(v1_resp.status, 200)
                v1_data = await v1_resp.json()
                self.post_ids.append(v1_data["post"]["id"])
                self.assertGreaterEqual(v1_data["matches_count"], 1)

                # 5. Unauthorized guest PUT/DELETE blocked; valid X-Manage-Token succeeds
                unauth_del = await client.delete(f"/api/have-need/{guest_post_id}")
                self.assertEqual(unauth_del.status, 401)

                wrong_del = await client.delete(
                    f"/api/have-need/{guest_post_id}",
                    headers={"X-Manage-Token": "wrong_secret_token_value_12345"},
                )
                self.assertEqual(wrong_del.status, 404)

                upd_resp = await client.put(
                    f"/api/have-need/{guest_post_id}",
                    headers={"X-Manage-Token": manage_token},
                    json={"notes": "Updated guest note", "is_anonymous": True},
                )
                self.assertEqual(upd_resp.status, 200)
                upd_json = await upd_resp.json()
                self.assertEqual(upd_json["post"]["notes"], "Updated guest note")
                self.assertTrue(upd_json["post"]["is_anonymous"])

                ok_del = await client.delete(
                    f"/api/have-need/{guest_post_id}",
                    headers={"X-Manage-Token": manage_token},
                )
                self.assertEqual(ok_del.status, 200)

                # 6. Parse-text endpoint returns structured payload
                parse_resp = await client.post(
                    "/api/have-need/parse-text",
                    json={"text": "Have: Global Health\nNeed: Free Giveaway / Dropping"},
                )
                self.assertEqual(parse_resp.status, 200)
                parse_json = await parse_resp.json()
                self.assertTrue(parse_json["ok"])
                self.assertTrue(parse_json["need_criteria"]["is_giveaway"])

    async def test_telegram_swap_hub_and_match_dm_dispatch(self) -> None:
        mock_bot = AsyncMock()
        async with get_db_session() as session:
            # User A posts via Telegram /swap wanting S. Manukyan's History 2
            tg_post = await create_have_need_post(
                session=session,
                web_user_id=None,
                telegram_user_id=self.tg_uid_a,
                source="telegram",
                have_items=[course_to_item_dict(self.c_hist_saf)],
                need_items=[course_to_item_dict(self.c_hist_man)],
                need_criteria=normalize_need_criteria({}),
                contact_dm="https://t.me/aua_anonymous_bot?start=inv_testtoken",
                is_anonymous=True,
            )
            self.post_ids.append(tg_post.id)

            hub_text, hub_kb = await build_swap_hub_view(
                session=session,
                user_id=self.tg_uid_a,
                username="tg_swap_tester",
            )
            self.assertIn(self.c_hist_saf.course_code, hub_text)
            cb_datas = [btn.callback_data for row in hub_kb.inline_keyboard for btn in row if btn.callback_data]
            self.assertIn(f"swap:del:{tg_post.id}", cb_datas)

            # User B posts reciprocal swap via Telegram -> triggers instant Telegram DM to both!
            peer_post = await create_have_need_post(
                session=session,
                web_user_id=None,
                telegram_user_id=self.tg_uid_b,
                source="telegram",
                have_items=[course_to_item_dict(self.c_hist_man)],
                need_items=[course_to_item_dict(self.c_hist_saf)],
                need_criteria=normalize_need_criteria({}),
                contact_dm="@tg_peer_student",
                is_anonymous=False,
            )
            self.post_ids.append(peer_post.id)

            matched = await process_have_need_matches(
                session=session,
                post=peer_post,
                user=None,
                bot=mock_bot,
            )
            self.assertEqual(matched, 1)

        # Allow scheduled asyncio.create_task DMs to flush
        await asyncio.sleep(0.05)
        sent_chat_ids = {call.kwargs.get("chat_id") for call in mock_bot.send_message.call_args_list}
        self.assertIn(self.tg_uid_a, sent_chat_ids)
        self.assertIn(self.tg_uid_b, sent_chat_ids)


if __name__ == "__main__":
    unittest.main()
