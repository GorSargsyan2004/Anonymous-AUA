"""Cross-feature isolation guards between active 1-on-1/Group chats and side-actions (Inbox, /post, /sync, etc.)."""

from collections import OrderedDict
import html
from typing import Optional, Tuple

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, Message
from sqlalchemy.ext.asyncio import AsyncSession

from app.database.crud import get_user, get_user_active_group_member

# Bounded tracker of delivered Anonymous Inbox message IDs so accidental native swipe-replies
# in Telegram never leak into an active Group Chat or 1-on-1 Anonymous Chat.
_INBOX_HEADER_MARKERS = (
    "New Anonymous Message!",
    "Reply from the Inbox Owner:",
    "Follow-up from Anonymous Sender:",
)

_FSM_STATE_LABELS = {
    "InboxState:waiting_for_message": "an Anonymous Inbox message",
    "InboxState:waiting_for_reply": "an Anonymous Inbox reply",
    "WebBridgeState:waiting_for_post_text": "an AUA Hub Anonymous Post (/post)",
    "WebBridgeState:waiting_for_sync_code": "an AUA Hub Sync code (/sync)",
    "WebBridgeState:waiting_for_swap_text": "a Course Swap Have-Need post (/swap)",
    "WebBridgeState:confirming_swap_contact": "confirming your Course Swap contact (/swap)",
    "VerificationState:waiting_for_email": "AUA Email Verification (/verify)",
    "VerificationState:waiting_for_code": "your AUA Verification OTP code",
    "SuggestionState:waiting_for_suggestion": "a Suggestion to Admins (/suggestion)",
    "GroupChatTopicState:waiting_for_topic": "a Room Topic update (/topic)",
    "GroupChatReportState:waiting_for_reason": "a Group Moderation Report",
    "GroupChatCreateState:waiting_for_name": "Group Creation (Name)",
    "GroupChatCreateState:waiting_for_description": "Group Creation (Description)",
    "GroupChatCreateState:waiting_for_max_participants": "Group Creation (Max Participants)",
    "GroupChatCreateState:waiting_for_creator_nickname": "Group Creation (Nickname)",
    "GroupChatJoinState:waiting_for_nickname": "Joining a Group Chat (Nickname)",
    "ReportState:waiting_for_reason": "a Chat Safety Report",
    "GenderAppealState:waiting_for_explanation": "a Gender Verification Appeal",
}


class InboxMessageTracker:
    """Bounded LRU map of (recipient_user_id, telegram_message_id) -> inbox thread_token."""

    MAX_ENTRIES = 5000

    def __init__(self) -> None:
        self._by_msg: "OrderedDict[Tuple[int, int], str]" = OrderedDict()

    def record(self, user_id: int, message_id: Optional[int], thread_token: str) -> None:
        if message_id is None or not thread_token:
            return
        key = (int(user_id), int(message_id))
        if key in self._by_msg:
            self._by_msg.move_to_end(key)
        else:
            if len(self._by_msg) >= self.MAX_ENTRIES:
                self._by_msg.popitem(last=False)
        self._by_msg[key] = str(thread_token)

    def lookup(self, user_id: int, message_id: Optional[int]) -> Optional[str]:
        if message_id is None:
            return None
        return self._by_msg.get((int(user_id), int(message_id)))

    def is_inbox_bot_message(
        self,
        user_id: int,
        replied_msg: Optional[Message],
    ) -> Tuple[bool, Optional[str]]:
        """Detect whether `replied_msg` is a delivered Anonymous Inbox message/reply.

        Uses exact message_id tracking first, plus a restart-safe fallback matching
        the bot's canonical Inbox message headers.
        """
        if replied_msg is None:
            return False, None

        msg_id = getattr(replied_msg, "message_id", None)
        token = self.lookup(user_id, msg_id)
        if token:
            return True, token

        from_user = getattr(replied_msg, "from_user", None)
        if from_user is not None and getattr(from_user, "is_bot", False):
            raw = (getattr(replied_msg, "text", None) or getattr(replied_msg, "caption", None) or "")
            if any(marker in raw for marker in _INBOX_HEADER_MARKERS):
                return True, None

        return False, None

    def clear_for_testing(self) -> None:
        self._by_msg.clear()


inbox_message_tracker = InboxMessageTracker()


def describe_fsm_state(state_name: Optional[str]) -> str:
    """Return a clean human-readable description for an active FSM state."""
    if not state_name:
        return "an active action"
    return _FSM_STATE_LABELS.get(str(state_name), "an active prompt")


async def get_active_chat_context(
    session: AsyncSession,
    user_id: int,
) -> Optional[Tuple[str, str]]:
    """Return ('group', group.name) or ('1on1', 'your 1-on-1 chat') if user has an active chat, else None."""
    active_group = await get_user_active_group_member(session, user_id=user_id)
    if active_group is not None:
        _, group = active_group
        return "group", group.name

    user = await get_user(session, user_id=user_id)
    if user is not None and user.current_partner_id is not None:
        return "1on1", "your 1-on-1 chat"

    return None


def format_active_chat_pause_banner(
    active_ctx: Optional[Tuple[str, str]],
    target_action_label: str,
) -> str:
    """Return a clear HTML warning banner when entering a side-input flow during an active chat."""
    if not active_ctx:
        return ""
    kind, label = active_ctx
    if kind == "group":
        return (
            f"\n\n⏸ <b>Group Chat Paused for Input:</b> Your next message will go <b>only</b> to "
            f"{html.escape(target_action_label)} — it will <b>NOT</b> be sent to <b>{html.escape(label)}</b>. "
            "Normal group chatting resumes automatically right after!"
        )
    return (
        f"\n\n⏸ <b>1-on-1 Chat Paused for Input:</b> Your next message will go <b>only</b> to "
        f"{html.escape(target_action_label)} — it will <b>NOT</b> be sent to your chat partner. "
        "Normal chatting resumes automatically right after!"
    )


def format_active_chat_resumed_notice(active_ctx: Optional[Tuple[str, str]]) -> str:
    """Return a brief confirmation footer when an active chat automatically resumes after a side-action."""
    if not active_ctx:
        return ""
    kind, label = active_ctx
    if kind == "group":
        return f"\n\n💬 <i>Back in <b>{html.escape(label)}</b> — your next message will go to the group.</i>"
    return "\n\n💬 <i>Back in your 1-on-1 chat — your next message will go to your partner.</i>"


def get_fsm_cancel_resume_keyboard(label: str = "❌ Cancel Action & Resume Chat") -> InlineKeyboardMarkup:
    """Return a 1-tap cancel button to exit any stuck/unfinished FSM prompt."""
    return InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text=label, callback_data="fsm_cancel_resume")]]
    )
