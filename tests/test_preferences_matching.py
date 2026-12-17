"""Automated test suite for user matching preferences, checkbox menus, and mutual compatibility."""

import asyncio
import logging
from sqlalchemy import delete, select, text

from app.database.session import get_db_session, init_db
from app.database.models import User, ChatSession
from app.database.crud import (
    apply_user_search_mode,
    get_or_create_user,
    update_user_profile,
    update_user_preferences,
    end_active_session,
)
from app.services.matcher import (
    SEARCH_MODE_FRIENDSHIP,
    SEARCH_MODE_KILLING_TIME,
    SEARCH_MODE_PREFERENCES,
    SEARCH_MODE_ROMANCE,
    get_default_preferences,
    match_user_in_queue,
)
from app.keyboards.inline import get_preferences_keyboard, get_search_mode_keyboard

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("test_preferences")

U1 = 99990001  # Straight Male
U2 = 99990002  # Straight Female
U3 = 99990003  # Gay Male
U4 = 99990004  # Lesbian Female
U5 = 99990005  # Bisexual Male
U6 = 99990006  # Straight Male 2

ALL_TEST_USERS = [U1, U2, U3, U4, U5, U6]


async def cleanup_users():
    async with get_db_session() as session:
        await session.execute(
            delete(ChatSession).where(
                (ChatSession.user1_id.in_(ALL_TEST_USERS)) |
                (ChatSession.user2_id.in_(ALL_TEST_USERS))
            )
        )
        await session.execute(
            delete(User).where(User.id.in_(ALL_TEST_USERS))
        )
        await session.commit()


async def test_preferences_matching():
    logger.info("Starting Preferences & Mutual Matchmaking test suite...")

    # 1. Test database schema migration & table init
    await init_db()
    logger.info("init_db executed successfully.")

    await cleanup_users()

    # 2. Test get_default_preferences logic
    str_m_sex, str_m_ori = get_default_preferences("male", "straight")
    assert str_m_sex == ["female"], f"Unexpected: {str_m_sex}"
    assert "straight" in str_m_ori and "bisexual" in str_m_ori

    str_f_sex, str_f_ori = get_default_preferences("female", "straight")
    assert str_f_sex == ["male"]
    assert "straight" in str_f_ori and "bisexual" in str_f_ori

    gay_m_sex, gay_m_ori = get_default_preferences("male", "gay")
    assert gay_m_sex == ["male"]
    assert "gay" in gay_m_ori and "bisexual" in gay_m_ori

    les_f_sex, les_f_ori = get_default_preferences("female", "lesbian")
    assert les_f_sex == ["female"]
    assert "lesbian" in les_f_ori and "bisexual" in les_f_ori

    bi_m_sex, bi_m_ori = get_default_preferences("male", "bisexual")
    assert "female" in bi_m_sex and "male" in bi_m_sex
    assert "straight" in bi_m_ori and "bisexual" in bi_m_ori and "gay" in bi_m_ori

    bi_f_sex, bi_f_ori = get_default_preferences("female", "bisexual")
    assert "male" in bi_f_sex and "female" in bi_f_sex
    assert "straight" in bi_f_ori and "bisexual" in bi_f_ori and "lesbian" in bi_f_ori

    logger.info("Default preferences logic verified.")

    # 3. Test Keyboard Checkboxes and NO LGBT flags
    kb = get_preferences_keyboard(selected_sexes=["female"], selected_orientations=["straight", "bisexual"])
    button_texts = [btn.text for row in kb.inline_keyboard for btn in row]
    logger.info("Keyboard buttons generated: %s", button_texts)

    # Verify no LGBT flags anywhere in button text
    forbidden_flags = ["🌈", "🏳️‍🌈", "⚧", "👭", "👬"]
    for text_val in button_texts:
        for flag in forbidden_flags:
            assert flag not in text_val, f"Forbidden flag '{flag}' found in button text '{text_val}'"

    # Verify checkboxes present
    assert any("Male" in t for t in button_texts)
    assert any("Female" in t for t in button_texts)
    assert any("Straight" in t for t in button_texts)
    assert any("Bisexual" in t for t in button_texts)
    assert any("Lesbian" in t for t in button_texts)
    assert any("Gay" in t for t in button_texts)
    assert any("Save Preferences" in t for t in button_texts)

    # Check that selected ones have ✅ and unselected have ⬜
    assert "⬜ Male" in button_texts
    assert "✅ Female" in button_texts
    assert "✅ Straight" in button_texts
    assert "✅ Bisexual" in button_texts
    assert "⬜ Lesbian" in button_texts
    assert "⬜ Gay" in button_texts
    logger.info("Preferences keyboard layout and flags restriction verified.")

    # 4. Test Live Database Setup & Onboarding Defaults (using priority=100 to strictly isolate test pairs)
    async with get_db_session() as session:
        # Create users
        u1 = await get_or_create_user(session, U1, username="str_male_1")
        u1.priority = 100
        await session.commit()
        await update_user_profile(session, U1, sex="male", orientation="straight")

        u2 = await get_or_create_user(session, U2, username="str_female")
        u2.priority = 100
        await session.commit()
        await update_user_profile(session, U2, sex="female", orientation="straight")

        u3 = await get_or_create_user(session, U3, username="gay_male")
        u3.priority = 100
        await session.commit()
        await update_user_profile(session, U3, sex="male", orientation="gay")

        u4 = await get_or_create_user(session, U4, username="les_female")
        u4.priority = 100
        await session.commit()
        await update_user_profile(session, U4, sex="female", orientation="lesbian")

        u6 = await get_or_create_user(session, U6, username="str_male_2")
        u6.priority = 100
        await session.commit()
        await update_user_profile(session, U6, sex="male", orientation="straight")

    # 5. Scenario A: Straight Male & Straight Female match by default
    async with get_db_session() as session:
        c1, s1 = await match_user_in_queue(session, U1, allowed_candidate_ids=ALL_TEST_USERS)
        assert c1 is None and s1 is None, "First queued user should not immediately match"

        c2, s2 = await match_user_in_queue(session, U2, allowed_candidate_ids=ALL_TEST_USERS)
        assert c2 is not None and c2.id == U1
        assert s2 is not None and s2.is_active is True
        logger.info("Scenario A Passed: Straight Male and Straight Female connected (Session %d)", s2.id)

        await end_active_session(session, U1)

    # 6. Scenario B: Incompatible defaults do NOT match
    # Straight Male 1 (U1) queues. Straight Male 2 (U6) queues.
    # By default, both only want females. They must NOT match!
    async with get_db_session() as session:
        c1, s1 = await match_user_in_queue(session, U1, allowed_candidate_ids=ALL_TEST_USERS)
        assert c1 is None and s1 is None

        c2, s2 = await match_user_in_queue(session, U6, allowed_candidate_ids=ALL_TEST_USERS)
        assert c2 is None and s2 is None, "Straight males should not match each other by default!"
        logger.info("Scenario B Passed: Two straight males in queue did not match each other.")

        # Clean queue
        u1 = await session.get(User, U1)
        u1.is_searching = False
        u6 = await session.get(User, U6)
        u6.is_searching = False
        await session.commit()

    # 7. Scenario C: Custom Preferences - Straight Male wants to talk with anyone (Male, Female)
    # Gay Male wants to talk with Male (Straight, Bisexual, Gay)
    async with get_db_session() as session:
        # U1 (Straight male) customizes preferences to allow talking to Male
        await update_user_preferences(
            session,
            user_id=U1,
            target_sexes=["male", "female"],
            target_orientations=["straight", "bisexual", "gay", "lesbian"],
        )
        # U3 (Gay male) customizes preferences to allow talking to straight male friends
        await update_user_preferences(
            session,
            user_id=U3,
            target_sexes=["male"],
            target_orientations=["straight", "bisexual", "gay"],
        )

        # U1 queues
        c1, s1 = await match_user_in_queue(session, U1, allowed_candidate_ids=ALL_TEST_USERS)
        assert c1 is None and s1 is None

        # U3 queues -> Should now match U1!
        c2, s2 = await match_user_in_queue(session, U3, allowed_candidate_ids=ALL_TEST_USERS)
        assert c2 is not None and c2.id == U1
        assert s2 is not None and s2.is_active is True
        logger.info("Scenario C Passed: Custom preferences matched U1 and U3 (Session %d)", s2.id)

        await end_active_session(session, U1)

    # 8. Scenario D: Asymmetric Preferences - Only one wants to talk, the other doesn't
    async with get_db_session() as session:
        # U4 (Lesbian female) only wants females
        await update_user_preferences(
            session,
            user_id=U4,
            target_sexes=["female"],
            target_orientations=["lesbian", "bisexual"],
        )
        # U1 (Straight male) wants female and male
        await update_user_preferences(
            session,
            user_id=U1,
            target_sexes=["female", "male"],
            target_orientations=["straight", "bisexual", "lesbian"],
        )

        # U4 queues
        c1, s1 = await match_user_in_queue(session, U4, allowed_candidate_ids=ALL_TEST_USERS)
        assert c1 is None and s1 is None

        # U1 queues -> Even though U1 accepts females (including lesbians), U4 does NOT accept males!
        c2, s2 = await match_user_in_queue(session, U1, allowed_candidate_ids=ALL_TEST_USERS)
        assert c2 is None and s2 is None, "Asymmetric preference should NOT produce a match!"
        logger.info("Scenario D Passed: Asymmetric preferences correctly prevented one-way match.")

        u4 = await session.get(User, U4)
        u4.is_searching = False
        u1 = await session.get(User, U1)
        u1.is_searching = False
        await session.commit()

    # 9. Scenario E: Both customize preferences across orientations
    async with get_db_session() as session:
        # U4 (Lesbian female) wants to chat with Gay Male (U3)
        await update_user_preferences(
            session,
            user_id=U4,
            target_sexes=["male"],
            target_orientations=["gay"],
        )
        # U3 (Gay male) wants to chat with Lesbian Female (U4)
        await update_user_preferences(
            session,
            user_id=U3,
            target_sexes=["female"],
            target_orientations=["lesbian"],
        )

        c1, s1 = await match_user_in_queue(session, U4, allowed_candidate_ids=ALL_TEST_USERS)
        assert c1 is None and s1 is None

        c2, s2 = await match_user_in_queue(session, U3, allowed_candidate_ids=ALL_TEST_USERS)
        assert c2 is not None and c2.id == U4
        assert s2 is not None and s2.is_active is True
        logger.info("Scenario E Passed: Mutual custom preferences connected Lesbian Female and Gay Male (Session %d)", s2.id)

        await end_active_session(session, U4)

    # 10. Scenario F: Search Modes (Friendship & Killing Time) + Non-Destructive Custom Preferences + /next Persistence
    search_kb = get_search_mode_keyboard(current_mode=SEARCH_MODE_FRIENDSHIP, is_currently_searching=False)
    search_btns = [btn.text for row in search_kb.inline_keyboard for btn in row]
    assert any("Making friendships" in t for t in search_btns)
    assert any("Killing time" in t for t in search_btns)
    assert any("Looking for romance" in t for t in search_btns)
    assert any("By set /preferences" in t for t in search_btns)

    async with get_db_session() as session:
        # Reset U1 and U6 to strict custom preferences (only female/lesbian for U1, only female/straight for U6)
        await update_user_preferences(session, U1, target_sexes=["female"], target_orientations=["lesbian"])
        await update_user_preferences(session, U6, target_sexes=["female"], target_orientations=["straight"])

        # Both select "Making friendships" and "Killing time"
        await apply_user_search_mode(session, U1, mode=SEARCH_MODE_FRIENDSHIP)
        await apply_user_search_mode(session, U6, mode=SEARCH_MODE_KILLING_TIME)

        # They should match because both modes open preferences to any gender & orientation!
        c1, s1 = await match_user_in_queue(session, U1, allowed_candidate_ids=ALL_TEST_USERS)
        assert c1 is None and s1 is None
        c2, s2 = await match_user_in_queue(session, U6, allowed_candidate_ids=ALL_TEST_USERS)
        assert c2 is not None and c2.id == U1, "Friendship and Killing Time modes should match any gender/orientation!"
        logger.info("Scenario F1 Passed: Friendship & Killing Time modes matched U1 and U6 (Session %d)", s2.id)
        await end_active_session(session, U1)

        # Simulate /next (mode=None preserves last selected search_mode)
        u1_after_next = await apply_user_search_mode(session, U1, mode=None)
        assert u1_after_next.search_mode == SEARCH_MODE_FRIENDSHIP
        assert "male" in u1_after_next.target_sexes and "female" in u1_after_next.target_sexes
        logger.info("Scenario F2 Passed: /next preserves previously selected search_mode (%s)", u1_after_next.search_mode)

        # Switch U1 back to "By set /preferences" -> custom preferences ("female" + "lesbian") must be intact!
        u1_restored = await apply_user_search_mode(session, U1, mode=SEARCH_MODE_PREFERENCES)
        assert u1_restored.search_mode == SEARCH_MODE_PREFERENCES
        assert u1_restored.target_sexes == "female"
        assert u1_restored.target_orientations == "lesbian"
        logger.info("Scenario F3 Passed: Switching back to 'preferences' restored custom saved preferences intact.")

        # Switch U1 to "Looking for romance" -> Straight Male gets Female + Straight,Bisexual
        u1_romance = await apply_user_search_mode(session, U1, mode=SEARCH_MODE_ROMANCE)
        assert u1_romance.search_mode == SEARCH_MODE_ROMANCE
        assert u1_romance.target_sexes == "female"
        assert "straight" in u1_romance.target_orientations and "bisexual" in u1_romance.target_orientations
        logger.info("Scenario F4 Passed: 'Looking for romance' applied romantic preferences based on sex/orientation.")

        # Scenario G: Strict Intent Isolation (romance matches ONLY romance — never friendship, killing_time, or preferences)
        # U1 = Straight Male (romance), U2 = Straight Female (friendship / killing_time / preferences / romance)
        await apply_user_search_mode(session, U1, mode=SEARCH_MODE_ROMANCE)
        await apply_user_search_mode(session, U2, mode=SEARCH_MODE_FRIENDSHIP)

        # U2 (friendship) queues, U1 (romance) searches -> MUST NOT match!
        c1, s1 = await match_user_in_queue(session, U2, allowed_candidate_ids=ALL_TEST_USERS, ignore_rematch_cooldown=True)
        assert c1 is None and s1 is None
        c2, s2 = await match_user_in_queue(session, U1, allowed_candidate_ids=ALL_TEST_USERS, ignore_rematch_cooldown=True)
        assert c2 is None and s2 is None, "Romance user must NOT match with Friendship user!"

        # Reverse order: U1 (romance) is in queue, U2 switches to killing_time and searches -> MUST NOT match!
        await apply_user_search_mode(session, U2, mode=SEARCH_MODE_KILLING_TIME)
        c3, s3 = await match_user_in_queue(session, U2, allowed_candidate_ids=ALL_TEST_USERS, ignore_rematch_cooldown=True)
        assert c3 is None and s3 is None, "Killing Time user must NOT match with Romance user!"

        # U2 switches to preferences (accepting male/straight) and searches while U1 (romance) is in queue -> MUST NOT match!
        await apply_user_search_mode(session, U2, mode=SEARCH_MODE_PREFERENCES)
        await update_user_preferences(session, U2, target_sexes=["male"], target_orientations=["straight", "bisexual"])
        c3b, s3b = await match_user_in_queue(session, U2, allowed_candidate_ids=ALL_TEST_USERS, ignore_rematch_cooldown=True)
        assert c3b is None and s3b is None, "Preferences user must NOT match with Romance user!"

        # And U1 (romance) searching while U2 (preferences) is in queue -> MUST NOT match!
        c3c, s3c = await match_user_in_queue(session, U1, allowed_candidate_ids=ALL_TEST_USERS, ignore_rematch_cooldown=True)
        assert c3c is None and s3c is None, "Romance user must NOT match with Preferences user!"

        # U2 switches to romance -> MUST match U1 immediately!
        await apply_user_search_mode(session, U2, mode=SEARCH_MODE_ROMANCE)
        c4, s4 = await match_user_in_queue(session, U2, allowed_candidate_ids=ALL_TEST_USERS, ignore_rematch_cooldown=True)
        assert c4 is not None and c4.id == U1, "Romance user MUST match compatible Romance user!"
        assert s4 is not None and s4.is_active is True
        await end_active_session(session, U1)

        # Intent priority check: exact friendship <-> friendship beats friendship <-> killing_time even with larger priority gap
        u5_obj = await get_or_create_user(session, U5, username="bi_female_pref")
        await update_user_profile(session, U5, sex="female", orientation="bisexual")
        u1_obj = await session.get(User, U1)
        u2_obj = await session.get(User, U2)
        u5_obj = await session.get(User, U5)
        u1_obj.priority = 50
        u2_obj.priority = 80  # larger priority diff, but exact friendship match
        u5_obj.priority = 50  # exact priority diff 0, but killing_time mode
        await session.commit()

        await apply_user_search_mode(session, U2, mode=SEARCH_MODE_FRIENDSHIP)
        await apply_user_search_mode(session, U5, mode=SEARCH_MODE_KILLING_TIME)
        # Put both U2 and U5 directly into the waiting queue simultaneously
        u2_obj = await session.get(User, U2)
        u5_obj = await session.get(User, U5)
        u2_obj.is_searching = True
        u5_obj.is_searching = True
        await session.commit()

        await apply_user_search_mode(session, U1, mode=SEARCH_MODE_FRIENDSHIP)
        best_cand, best_sess = await match_user_in_queue(
            session, U1, allowed_candidate_ids=ALL_TEST_USERS, ignore_rematch_cooldown=True
        )
        assert best_cand is not None and best_cand.id == U2, (
            f"Expected exact friendship match (U2) to outrank killing_time match (U5), got {best_cand.id if best_cand else None}"
        )
        await end_active_session(session, U1)
        logger.info("Scenario G Passed: Strict romance-only isolation and exact-mode priority verified!")

    await cleanup_users()
    logger.info("ALL PREFERENCES MATCHING TESTS PASSED SUCCESSFULLY! 🎉")


if __name__ == "__main__":
    asyncio.run(test_preferences_matching())
