"""Handlers package. Registers all sub-routers to the main Dispatcher."""

from aiogram import Dispatcher

from app.handlers.admin import router as admin_router
from app.handlers.feedback import router as feedback_router
from app.handlers.group_chats import router as group_chats_router
from app.handlers.inbox import router as inbox_router
from app.handlers.invites import router as invites_router
from app.handlers.matchmaking import router as matchmaking_router
from app.handlers.menu import router as menu_router
from app.handlers.start import router as start_router
from app.handlers.verification import router as verification_router
from app.handlers.vibe import router as vibe_router
from app.handlers.web_bridge import router as web_bridge_router


def register_handlers(dp: Dispatcher) -> None:
    """Register all routers to the dispatcher in prioritized order.

    Order is critical:
    1. admin_router (handles admin commands and report actions)
    2. start_router (handles onboarding commands and callback queries)
    3. menu_router (handles /menu, /panel root hub and hierarchical sub-menus)
    4. vibe_router (handles /vibe mini MBTI quiz & interest tags)
    5. inbox_router (handles /link personal inbox and two-way replies)
    6. invites_router (handles /invite direct chat links)
    7. verification_router (handles /verify email confirmation flow)
    8. web_bridge_router (handles /post and /sync for AUA Hub website)
    9. group_chats_router (handles /groups, /rooms, /leave, /members, group creation & reporting)
    10. feedback_router (handles ratings and report reason input)
    11. matchmaking_router (handles /search, /stop, /next, and anonymous message relay fallback)
    """
    dp.include_router(admin_router)
    dp.include_router(start_router)
    dp.include_router(menu_router)
    dp.include_router(vibe_router)
    dp.include_router(inbox_router)
    dp.include_router(invites_router)
    dp.include_router(verification_router)
    dp.include_router(web_bridge_router)
    dp.include_router(group_chats_router)
    dp.include_router(feedback_router)
    dp.include_router(matchmaking_router)

