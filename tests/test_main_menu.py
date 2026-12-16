"""Tests for the root /menu (/panel) hub and hierarchical bot navigation tree."""

from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock

from sqlalchemy import delete

from app.database.crud import (
    create_group_chat_with_creator,
    get_user,
    set_user_searching,
)
from app.database.models import GroupChat, User
from app.database.session import engine, get_db_session, init_db
from app.handlers.menu import (
    build_main_menu_view,
    handle_menu_action_callback,
    handle_menu_chat_callback,
    handle_menu_command,
    handle_menu_groups_callback,
    handle_menu_info_callback,
    handle_menu_links_callback,
    handle_menu_root_callback,
    handle_menu_settings_callback,
    handle_menu_web_callback,
)
from app.states.states import PreferencesState, SuggestionState, WebBridgeState


def _collect_callbacks(reply_markup) -> list[str]:
    if not reply_markup:
        return []
    out = []
    for row in reply_markup.inline_keyboard:
        for btn in row:
            if btn.callback_data:
                out.append(btn.callback_data)
    return out


def _make_state():
    st = MagicMock()
    st._state = None
    st._data = {}
    st.clear = AsyncMock(side_effect=lambda: st._data.clear() or setattr(st, "_state", None))
    st.set_state = AsyncMock(side_effect=lambda s: setattr(st, "_state", s))
    st.update_data = AsyncMock(side_effect=lambda **kw: st._data.update(kw))
    st.get_data = AsyncMock(side_effect=lambda: dict(st._data))
    return st


class TestMainMenuTree(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await init_db()
        self.test_uid = 8899101
        async with get_db_session() as session:
            await session.execute(delete(GroupChat).where(GroupChat.creator_id == self.test_uid))
            await session.execute(delete(User).where(User.id == self.test_uid))
            await session.commit()

            session.add(
                User(
                    id=self.test_uid,
                    username="menu_tester",
                    sex="male",
                    orientation="straight",
                    is_verified=True,
                    show_typing=True,
                    priority=50,
                )
            )
            await session.commit()

    async def asyncTearDown(self):
        async with get_db_session() as session:
            await session.execute(delete(GroupChat).where(GroupChat.creator_id == self.test_uid))
            await session.execute(delete(User).where(User.id == self.test_uid))
            await session.commit()
        await engine.dispose()

    async def test_root_menu_idle_searching_and_active_group_contexts(self):
        """Verify /menu adapts live controls for Idle, Searching, and Active Group states while preserving all 6 hubs."""
        st = _make_state()
        msg = SimpleNamespace(
            from_user=SimpleNamespace(id=self.test_uid, username="menu_tester"),
            answer=AsyncMock(),
        )
        await handle_menu_command(msg, st)
        msg.answer.assert_awaited_once()
        text = msg.answer.call_args[0][0]
        kb = msg.answer.call_args.kwargs["reply_markup"]
        cbs = _collect_callbacks(kb)

        self.assertIn("Main Menu", text)
        for hub_cb in ("menu:chat", "menu:groups", "menu:links", "menu:web", "menu:settings", "menu:info"):
            self.assertIn(hub_cb, cbs)
        self.assertNotIn("menu:act:search_cancel", cbs)
        self.assertNotIn("menu:act:grp_leave", cbs)

        # Searching state shows Cancel Search quick button
        async with get_db_session() as session:
            await set_user_searching(session, user_id=self.test_uid, is_searching=True)
            s_text, s_kb = await build_main_menu_view(session, self.test_uid, "menu_tester")
            self.assertIn("Searching", s_text)
            self.assertIn("menu:act:search_cancel", _collect_callbacks(s_kb))
            await set_user_searching(session, user_id=self.test_uid, is_searching=False)

            # Active Group state shows live group controls right at top of Main Menu
            user = await get_user(session, self.test_uid)
            grp, _, err = await create_group_chat_with_creator(
                session, user, "Menu Test Room", None, 8, None, None, False, "MenuFox",
                category="discussion",
            )
            self.assertEqual(err, "")
            g_text, g_kb = await build_main_menu_view(session, self.test_uid, "menu_tester")
            g_cbs = _collect_callbacks(g_kb)
            self.assertIn("Menu Test Room", g_text)
            for grp_cb in (
                "menu:act:grp_members",
                "menu:act:grp_catchup",
                "menu:act:grp_icebreaker",
                "menu:act:grp_share",
                "menu:act:grp_topic",
                "menu:act:grp_mute_toggle",
                "menu:act:grp_leave",
            ):
                self.assertIn(grp_cb, g_cbs)

    async def test_all_submenus_and_leaf_back_navigation(self):
        """Traverse every branch of the menu tree and verify every screen links cleanly back to its parent/root."""
        st = _make_state()
        bot = MagicMock()
        bot.get_me = AsyncMock(return_value=SimpleNamespace(username="aua_anonymous_bot"))

        def _make_cb(data: str):
            return SimpleNamespace(
                data=data,
                from_user=SimpleNamespace(id=self.test_uid, username="menu_tester"),
                message=SimpleNamespace(edit_text=AsyncMock(), answer=AsyncMock()),
                answer=AsyncMock(),
            )

        # 1. Chat Hub -> Search Modes -> Back to Chat
        cb_chat = _make_cb("menu:chat")
        await handle_menu_chat_callback(cb_chat, st)
        self.assertIn("menu:root", _collect_callbacks(cb_chat.message.edit_text.call_args.kwargs["reply_markup"]))

        cb_search = _make_cb("menu:act:search")
        await handle_menu_action_callback(cb_search, bot, st)
        self.assertIn("menu:chat", _collect_callbacks(cb_search.message.edit_text.call_args.kwargs["reply_markup"]))

        # 2. Group Chats browser has Main Menu back button
        cb_groups = _make_cb("menu:groups")
        await handle_menu_groups_callback(cb_groups, st)
        self.assertIn("menu:root", _collect_callbacks(cb_groups.message.edit_text.call_args.kwargs["reply_markup"]))

        # 3. Inbox & Invites -> Inbox & Invite screens carry Back + Main Menu
        cb_links = _make_cb("menu:links")
        await handle_menu_links_callback(cb_links, st)
        self.assertIn("menu:root", _collect_callbacks(cb_links.message.edit_text.call_args.kwargs["reply_markup"]))

        for act in ("menu:act:inbox", "menu:act:invite"):
            cb_sub = _make_cb(act)
            await handle_menu_action_callback(cb_sub, bot, st)
            cbs = _collect_callbacks(cb_sub.message.edit_text.call_args.kwargs["reply_markup"])
            self.assertIn("menu:links", cbs)
            self.assertIn("menu:root", cbs)

        # 4. AUA Hub Web -> Post & Sync enter FSM with Cancel & Back
        cb_web = _make_cb("menu:web")
        await handle_menu_web_callback(cb_web, st)
        self.assertIn("menu:root", _collect_callbacks(cb_web.message.edit_text.call_args.kwargs["reply_markup"]))

        cb_post = _make_cb("menu:act:post")
        await handle_menu_action_callback(cb_post, bot, st)
        self.assertEqual(st._state, WebBridgeState.waiting_for_post_text)
        self.assertIn("menu:web", _collect_callbacks(cb_post.message.edit_text.call_args.kwargs["reply_markup"]))

        cb_sync = _make_cb("menu:act:sync")
        await handle_menu_action_callback(cb_sync, bot, st)
        self.assertEqual(st._state, WebBridgeState.waiting_for_sync_code)
        self.assertIn("menu:web", _collect_callbacks(cb_sync.message.edit_text.call_args.kwargs["reply_markup"]))

        # 5. Profile & Settings -> Toggle Typing in place + Preferences with Back
        cb_set = _make_cb("menu:settings")
        await handle_menu_settings_callback(cb_set, st)
        self.assertIn("menu:root", _collect_callbacks(cb_set.message.edit_text.call_args.kwargs["reply_markup"]))

        cb_typ = _make_cb("menu:act:toggle_typing")
        await handle_menu_action_callback(cb_typ, bot, st)
        async with get_db_session() as session:
            u = await get_user(session, self.test_uid)
            self.assertFalse(u.show_typing)

        cb_pref = _make_cb("menu:act:preferences")
        await handle_menu_action_callback(cb_pref, bot, st)
        self.assertEqual(st._state, PreferencesState.configuring)
        self.assertIn("menu:settings", _collect_callbacks(cb_pref.message.edit_text.call_args.kwargs["reply_markup"]))

        # 6. Stats & Help -> Stats, Safety, Privacy, Help, Suggestion all carry Back to Stats & Help
        cb_info = _make_cb("menu:info")
        await handle_menu_info_callback(cb_info, st)
        self.assertIn("menu:root", _collect_callbacks(cb_info.message.edit_text.call_args.kwargs["reply_markup"]))

        for act in ("menu:act:stats", "menu:act:safety", "menu:act:privacy", "menu:act:help", "menu:act:suggestion"):
            cb_sub = _make_cb(act)
            await handle_menu_action_callback(cb_sub, bot, st)
            cbs = _collect_callbacks(cb_sub.message.edit_text.call_args.kwargs["reply_markup"])
            self.assertIn("menu:info", cbs)
            self.assertIn("menu:root", cbs)
        self.assertEqual(st._state, SuggestionState.waiting_for_suggestion)

        # Returning to root clears any active FSM state
        cb_root = _make_cb("menu:root")
        await handle_menu_root_callback(cb_root, st)
        self.assertIsNone(st._state)


if __name__ == "__main__":
    unittest.main()
