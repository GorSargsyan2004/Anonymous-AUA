"""Tests for Vibe Profile (/vibe): 4-step Mini MBTI quiz, interest tags, privacy-safe match card, and soft match boost."""

from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock

from sqlalchemy import delete

from app.database.crud import (
    apply_user_search_mode,
    end_active_session,
    get_user,
    update_user_vibe_profile,
)
from app.database.models import ChatSession, User
from app.database.session import engine, get_db_session, init_db
from app.handlers.matchmaking import handle_search_mode_selected
from app.handlers.vibe import (
    handle_vibe_clear,
    handle_vibe_command,
    handle_vibe_interest_toggle,
    handle_vibe_quiz_step,
    handle_vibe_romance_proceed_search,
    handle_vibe_set_mbti,
    handle_vibe_toggle_visibility,
)
from app.services.matcher import SEARCH_MODE_ROMANCE, match_user_in_queue
from app.services.vibe_matcher import (
    compute_vibe_compatibility,
    format_match_vibe_card,
    parse_vibe_interests,
)


def _collect_callbacks(kb) -> list[str]:
    if not kb:
        return []
    return [btn.callback_data for row in kb.inline_keyboard for btn in row if btn.callback_data]


class TestVibeProfileAndMatching(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await init_db()
        self.uids = [8899201, 8899202, 8899203]
        async with get_db_session() as session:
            await session.execute(
                delete(ChatSession).where(
                    (ChatSession.user1_id.in_(self.uids)) | (ChatSession.user2_id.in_(self.uids))
                )
            )
            await session.execute(delete(User).where(User.id.in_(self.uids)))
            await session.commit()

            session.add_all(
                [
                    User(id=self.uids[0], username="vibe_u0", sex="male", orientation="straight", priority=50),
                    User(id=self.uids[1], username="vibe_u1", sex="female", orientation="straight", priority=50),
                    User(id=self.uids[2], username="vibe_u2", sex="female", orientation="straight", priority=50),
                ]
            )
            await session.commit()

    async def asyncTearDown(self):
        async with get_db_session() as session:
            await session.execute(
                delete(ChatSession).where(
                    (ChatSession.user1_id.in_(self.uids)) | (ChatSession.user2_id.in_(self.uids))
                )
            )
            await session.execute(delete(User).where(User.id.in_(self.uids)))
            await session.commit()
        await engine.dispose()

    async def test_stateless_mini_mbti_quiz_direct_picker_and_interest_limit(self):
        """Verify 4-step Mini MBTI quiz, direct picker, max-5 interests limit, visibility toggle, and clear."""
        uid = self.uids[0]

        def _cb(data: str):
            return SimpleNamespace(
                data=data,
                from_user=SimpleNamespace(id=uid, username="vibe_u0"),
                message=SimpleNamespace(edit_text=AsyncMock(), answer=AsyncMock()),
                answer=AsyncMock(),
            )

        # /vibe opens hub
        msg = SimpleNamespace(from_user=SimpleNamespace(id=uid, username="vibe_u0"), answer=AsyncMock())
        await handle_vibe_command(msg)
        self.assertIn("My Vibe Profile", msg.answer.call_args[0][0])

        # 8-question adaptive quiz with weighted strengths:
        # EI: '3' (+2) + '1' (-1) = +1 -> E (58%)
        # SN: '0' (-2) + '1' (-1) = -3 -> N (83%)
        # TF: '0' (-2) + '0' (-2) = -4 -> F (94%)
        # JP: '2' (+1) + '1' (-1) = 0  -> EXACT TIE! Should trigger JP tie-breaker!
        base_8 = "31010021"
        cb_q8 = _cb(f"vibe:q:{base_8}:0")
        await handle_vibe_quiz_step(cb_q8)
        tie_text = cb_q8.message.edit_text.call_args[0][0]
        tie_cbs = _collect_callbacks(cb_q8.message.edit_text.call_args.kwargs["reply_markup"])
        self.assertIn("Adaptive Tie-Breaker", tie_text)
        self.assertIn(f"vibe:q:{base_8}b:0", tie_cbs)
        # Verify Previous Question button slices back cleanly and all callback_data stay well under 64 bytes
        self.assertIn(f"vibe:q:{base_8[:-1]}:0", tie_cbs)
        for c in tie_cbs:
            self.assertLessEqual(len(c.encode("utf-8")), 64)

        # Answering 'b' on JP tie-breaker resolves JP -> P, giving ENFP + % bars!
        cb_final = _cb(f"vibe:q:{base_8}b:0")
        await handle_vibe_quiz_step(cb_final)
        final_text = cb_final.message.edit_text.call_args[0][0]
        self.assertIn("ENFP", final_text)
        self.assertIn("94%", final_text)
        self.assertIn("83%", final_text)

        async with get_db_session() as session:
            u = await get_user(session, uid)
            self.assertEqual(u.mbti_type, "ENFP")

        # Direct MBTI picker switches to INTJ
        await handle_vibe_set_mbti(_cb("vibe:set_mbti:INTJ:0"))
        async with get_db_session() as session:
            u = await get_user(session, uid)
            self.assertEqual(u.mbti_type, "INTJ")

        # Pick 5 interests cleanly, 6th is blocked with alert
        for tag in ("movies", "music", "gaming", "coffee", "deep_talks"):
            await handle_vibe_interest_toggle(_cb(f"vibe:int:{tag}:0"))

        cb_sixth = _cb("vibe:int:anime:0")
        await handle_vibe_interest_toggle(cb_sixth)
        self.assertTrue(cb_sixth.answer.call_args.kwargs.get("show_alert"))

        async with get_db_session() as session:
            u = await get_user(session, uid)
            self.assertEqual(parse_vibe_interests(u.vibe_interests), ["movies", "music", "gaming", "coffee", "deep_talks"])

        # Toggle visibility OFF -> ON
        await handle_vibe_toggle_visibility(_cb("vibe:toggle_vis:0"))
        async with get_db_session() as session:
            u = await get_user(session, uid)
            self.assertFalse(u.show_vibe_on_match)

        # Clear vibe profile
        await handle_vibe_clear(_cb("vibe:clear:0"))
        async with get_db_session() as session:
            u = await get_user(session, uid)
            self.assertIsNone(u.mbti_type)
            self.assertIsNone(u.vibe_interests)

    async def test_privacy_safe_match_vibe_card(self):
        """Verify shared-only interests, hidden MBTI respect, and subtle tip when only one side has /vibe."""
        u_a = SimpleNamespace(mbti_type="ENFP", vibe_interests="movies,music,deep_talks", show_vibe_on_match=True)
        u_b = SimpleNamespace(mbti_type="INTJ", vibe_interests="movies,anime,tech", show_vibe_on_match=True)
        u_empty = SimpleNamespace(mbti_type=None, vibe_interests=None, show_vibe_on_match=True)

        comp = compute_vibe_compatibility(u_a, u_b)
        self.assertIsNotNone(comp)
        self.assertGreaterEqual(comp["score"], 80)
        self.assertEqual(comp["shared_keys"], ["movies"])

        card_a = format_match_vibe_card(u_a, u_b)
        self.assertIn("Vibe Match:", card_a)
        self.assertIn("ENFP", card_a)
        self.assertIn("INTJ", card_a)
        self.assertIn("Movies & Series", card_a)
        # Campus Privacy Guardrail: partner's unshared interests (Anime, Tech & CS) must NEVER be leaked!
        self.assertNotIn("Anime", card_a)
        self.assertNotIn("Tech & CS", card_a)

        # When partner hides MBTI, card still shows Vibe Match % and shared interests, but hides INTJ
        u_b.show_vibe_on_match = False
        card_hidden = format_match_vibe_card(u_a, u_b)
        self.assertIn("Vibe Match:", card_hidden)
        self.assertIn("Movies & Series", card_hidden)
        self.assertNotIn("INTJ", card_hidden)

        # When viewer has no /vibe but partner does, viewer sees gentle tip
        tip = format_match_vibe_card(u_empty, u_a)
        self.assertIn("/vibe", tip)
        self.assertEqual(format_match_vibe_card(u_a, u_empty), "")

    async def test_soft_compatibility_boost_and_romance_prompt(self):
        """Verify matcher softly prefers higher Vibe compatibility when multiple romance candidates are waiting."""
        u0_id, u1_id, u2_id = self.uids
        async with get_db_session() as session:
            # u0 = ENFP + movies, music, deep_talks
            # u1 = ISTJ + sports (lower compatibility, waiting first)
            # u2 = INTJ + movies, music, deep_talks (golden pair + 3 shared interests!)
            await update_user_vibe_profile(session, u0_id, mbti_type="ENFP", vibe_interests=["movies", "music", "deep_talks"])
            await update_user_vibe_profile(session, u1_id, mbti_type="ISTJ", vibe_interests=["sports"])
            await update_user_vibe_profile(session, u2_id, mbti_type="INTJ", vibe_interests=["movies", "music", "deep_talks"])

            await apply_user_search_mode(session, u0_id, mode=SEARCH_MODE_ROMANCE)
            await apply_user_search_mode(session, u1_id, mode=SEARCH_MODE_ROMANCE)
            await apply_user_search_mode(session, u2_id, mode=SEARCH_MODE_ROMANCE)

            u1 = await get_user(session, u1_id)
            u2 = await get_user(session, u2_id)
            u1.is_searching = True
            u2.is_searching = True
            await session.commit()

            # u0 searches -> should softly pick u2 (INTJ + 3 shared) over u1 (ISTJ + 0 shared)!
            matched, sess = await match_user_in_queue(
                session, u0_id, allowed_candidate_ids=self.uids, ignore_rematch_cooldown=True
            )
            self.assertIsNotNone(matched)
            self.assertEqual(matched.id, u2_id)
            await end_active_session(session, u0_id)

            # Even when ONLY 1 candidate with NO Vibe Profile is waiting, u0 STILL matches immediately (no wait penalty!)
            await update_user_vibe_profile(session, u1_id, mbti_type=None, vibe_interests=[])
            u1 = await get_user(session, u1_id)
            u2 = await get_user(session, u2_id)
            u1.is_searching = True
            u2.is_searching = False
            await session.commit()

            matched2, _ = await match_user_in_queue(
                session, u0_id, allowed_candidate_ids=self.uids, ignore_rematch_cooldown=True
            )
            self.assertIsNotNone(matched2)
            self.assertEqual(matched2.id, u1_id)
            await end_active_session(session, u0_id)

        # Optional 1-time Romance Vibe prompt test for u1 (who currently has no Vibe Profile)
        bot = MagicMock()
        bot.send_message = AsyncMock()
        st = MagicMock()
        st.clear = AsyncMock()
        cb_rom = SimpleNamespace(
            data="search_mode:romance",
            from_user=SimpleNamespace(id=u1_id, username="vibe_u1"),
            message=SimpleNamespace(edit_text=AsyncMock(), answer=AsyncMock()),
            answer=AsyncMock(),
        )
        await handle_search_mode_selected(cb_rom, bot, st)
        cbs = _collect_callbacks(cb_rom.message.edit_text.call_args.kwargs["reply_markup"])
        self.assertIn("vibe_rom_start", cbs)
        self.assertIn("vibe_rom_skip", cbs)

        # Clicking Skip marks vibe_romance_prompted=True and starts search
        cb_skip = SimpleNamespace(
            data="vibe_rom_skip",
            from_user=SimpleNamespace(id=u1_id, username="vibe_u1"),
            message=SimpleNamespace(edit_text=AsyncMock(), answer=AsyncMock()),
            answer=AsyncMock(),
        )
        await handle_vibe_romance_proceed_search(cb_skip, bot)
        async with get_db_session() as session:
            u1_after = await get_user(session, u1_id)
            self.assertTrue(u1_after.vibe_romance_prompted)


if __name__ == "__main__":
    unittest.main()
