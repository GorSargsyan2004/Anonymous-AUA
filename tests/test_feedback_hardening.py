"""Automated tests for hardened signed-in Academic Feedbacks anti-manipulation defenses."""

import asyncio
import secrets
import unittest
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import TestClient, TestServer
from sqlalchemy import delete, select

from app.database.models import AcademicFeedback, WebUser
from app.database.session import engine, get_db_session, init_db
from app.web.server import create_jwt_token, create_web_app


class TestFeedbackHardening(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        await engine.dispose()
        await init_db()
        self._tag = secrets.token_hex(4)
        self.user_ids = []
        self.target_key = f"Prof Brigading Test {self._tag}"
        self.target_key_2 = f"Prof Second Test {self._tag}"

        async with get_db_session() as session:
            users = []
            for idx in range(5):
                u = WebUser(
                    name=f"FB Tester {idx}",
                    email=f"fb_harden_{self._tag}_{idx}@edu.aua.am",
                    password_hash="hashed",
                )
                users.append(u)
            session.add_all(users)
            await session.flush()
            self.user_ids = [u.id for u in users]
            admin_row = (
                await session.execute(select(WebUser).where(WebUser.email == "gor_sargsyan@edu.aua.am"))
            ).scalar_one_or_none()
            self.admin_id = admin_row.id if admin_row else None
            self.admin_tv = getattr(admin_row, "token_version", 1) if admin_row else 1
            await session.commit()

    async def asyncTearDown(self) -> None:
        async with get_db_session() as session:
            await session.execute(
                delete(AcademicFeedback).where(AcademicFeedback.web_user_id.in_(self.user_ids))
            )
            await session.execute(delete(WebUser).where(WebUser.id.in_(self.user_ids)))
            await session.commit()
        await engine.dispose()

    def _auth_hdr(self, uid: int, tv: int = 1) -> dict:
        return {"Authorization": f"Bearer {create_jwt_token(uid, token_version=tv)}"}

    async def test_guest_blocked_quality_floor_upsert_duplicate_and_rate_limit(self) -> None:
        app = create_web_app()
        u0 = self.user_ids[0]
        hdr0 = self._auth_hdr(u0)

        with patch("app.services.jenzareviews_sync.push_anonymized_review_to_remote", new=AsyncMock(return_value=None)), \
             patch("app.services.jenzareviews_sync.update_anonymized_review_on_remote", new=AsyncMock(return_value=True)):
            async with TestClient(TestServer(app)) as client:
                # 1. Guest strictly blocked (401)
                r_guest = await client.post(
                    "/api/feedbacks",
                    json={
                        "target_type": "instructor",
                        "target_key": self.target_key,
                        "rating": 5,
                        "comment": "This should never work without signing in first.",
                    },
                )
                self.assertEqual(r_guest.status, 401)

                # 2. Short comment (<20 chars) rejected
                r_short = await client.post(
                    "/api/feedbacks",
                    headers=hdr0,
                    json={"target_type": "instructor", "target_key": self.target_key, "rating": 1, "comment": "Very bad prof!"},
                )
                self.assertEqual(r_short.status, 400)

                # 3. Repeated-char filler spam rejected
                r_spam = await client.post(
                    "/api/feedbacks",
                    headers=hdr0,
                    json={"target_type": "instructor", "target_key": self.target_key, "rating": 1, "comment": "aaaaaaaaaaaaaaaaaaaaaaaaa"},
                )
                self.assertEqual(r_spam.status, 400)

                # 4. Valid first review creates 1 row (rating=1)
                first_comment = "Clear lectures overall, though the midterm grading felt quite strict."
                r1 = await client.post(
                    "/api/feedbacks",
                    headers=hdr0,
                    json={
                        "target_type": "instructor",
                        "target_key": self.target_key,
                        "target_title": self.target_key,
                        "rating": 1,
                        "comment": first_comment,
                    },
                )
                self.assertEqual(r1.status, 200, await r1.text())
                d1 = await r1.json()
                self.assertFalse(d1["was_updated"])
                fb_id = d1["feedback"]["id"]

                # 5. Submitting again for SAME instructor (different casing!) UPDATES instead of duplicating
                r2 = await client.post(
                    "/api/feedbacks",
                    headers=hdr0,
                    json={
                        "target_type": "instructor",
                        "target_key": self.target_key.upper(),
                        "target_title": self.target_key,
                        "rating": 5,
                        "comment": "Actually after the final exam I realized the curve was super fair!",
                    },
                )
                self.assertEqual(r2.status, 200, await r2.text())
                d2 = await r2.json()
                self.assertTrue(d2["was_updated"])
                self.assertEqual(d2["feedback"]["id"], fb_id)
                self.assertEqual(d2["feedback"]["rating"], 5)

                # Confirm average rating has ONLY 1 review (avg=5.0), NOT 2!
                r_list = await (
                    await client.get(f"/api/feedbacks?type=instructor&target_key={self.target_key}")
                ).json()
                self.assertEqual(r_list["summary"]["total_reviews"], 1)
                self.assertEqual(r_list["summary"]["avg_rating"], 5.0)

                # 6. Copy-pasting the exact same comment onto a DIFFERENT instructor is rejected
                r_dup = await client.post(
                    "/api/feedbacks",
                    headers=hdr0,
                    json={
                        "target_type": "instructor",
                        "target_key": self.target_key_2,
                        "rating": 5,
                        "comment": "Actually after the final exam I realized the curve was super fair!",
                    },
                )
                self.assertEqual(r_dup.status, 400)

                # 7. Rate limit: 3rd hourly call succeeds, 4th call blocked with 429
                r3 = await client.post(
                    "/api/feedbacks",
                    headers=hdr0,
                    json={
                        "target_type": "instructor",
                        "target_key": self.target_key_2,
                        "rating": 4,
                        "comment": "Well structured assignments and helpful office hours throughout the term.",
                    },
                )
                self.assertEqual(r3.status, 200)
                r4 = await client.post(
                    "/api/feedbacks",
                    headers=hdr0,
                    json={
                        "target_type": "instructor",
                        "target_key": f"Prof Third {self._tag}",
                        "rating": 4,
                        "comment": "Trying to exceed the three per hour feedback quota right now.",
                    },
                )
                self.assertEqual(r4.status, 429)

    async def test_brigading_burst_holds_review_alerts_admin_and_admin_can_approve_or_delete(self) -> None:
        mock_bot = AsyncMock()
        app = create_web_app(bot=mock_bot)

        with patch("app.services.jenzareviews_sync.push_anonymized_review_to_remote", new=AsyncMock(return_value=None)):
            async with TestClient(TestServer(app)) as client:
                # 3 distinct users submit 1-star ratings within 2h -> approved
                for i in range(3):
                    r = await client.post(
                        "/api/feedbacks",
                        headers=self._auth_hdr(self.user_ids[i + 1]),
                        json={
                            "target_type": "instructor",
                            "target_key": self.target_key,
                            "target_title": self.target_key,
                            "rating": 1,
                            "comment": f"Detailed student review number {i} explaining grading concerns clearly.",
                        },
                    )
                    self.assertEqual(r.status, 200, await r.text())
                    self.assertFalse((await r.json())["held_for_review"])

                # 4th distinct user submits 1-star rating within 2h -> FLAGGED / HELD!
                r_burst = await client.post(
                    "/api/feedbacks",
                    headers=self._auth_hdr(self.user_ids[4]),
                    json={
                        "target_type": "instructor",
                        "target_key": self.target_key,
                        "target_title": self.target_key,
                        "rating": 1,
                        "comment": "Fourth extreme one-star review arriving in the exact same two hour burst.",
                    },
                )
                self.assertEqual(r_burst.status, 200, await r_burst.text())
                burst_data = await r_burst.json()
                self.assertTrue(burst_data["held_for_review"])
                flagged_id = burst_data["feedback"]["id"]
                self.assertEqual(burst_data["feedback"]["moderation_status"], "flagged")

                await asyncio.sleep(0.05)
                self.assertTrue(mock_bot.send_message.called)

                # Public viewer does NOT see the flagged review and summary count stays 3 (not 4)
                pub_list = await (
                    await client.get(f"/api/feedbacks?type=instructor&target_key={self.target_key}")
                ).json()
                self.assertEqual(pub_list["summary"]["total_reviews"], 3)
                self.assertNotIn(flagged_id, [f["id"] for f in pub_list["feedbacks"]])

                # Non-admin cannot approve or delete another user's review
                r_forb = await client.post(
                    f"/api/feedbacks/{flagged_id}/approve",
                    headers=self._auth_hdr(self.user_ids[1]),
                )
                self.assertEqual(r_forb.status, 403)

                # Admin sees flagged review, can approve it, and can delete any review
                if self.admin_id:
                    adm_hdr = self._auth_hdr(self.admin_id, tv=self.admin_tv)
                    r_app = await client.post(f"/api/feedbacks/{flagged_id}/approve", headers=adm_hdr)
                    self.assertEqual(r_app.status, 200)
                    pub_after = await (
                        await client.get(f"/api/feedbacks?type=instructor&target_key={self.target_key}")
                    ).json()
                    self.assertEqual(pub_after["summary"]["total_reviews"], 4)

                    r_adm_del = await client.delete(f"/api/feedbacks/{flagged_id}", headers=adm_hdr)
                    self.assertEqual(r_adm_del.status, 200)


if __name__ == "__main__":
    unittest.main()
