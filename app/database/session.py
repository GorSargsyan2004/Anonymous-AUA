"""Async database engine and session factory configuration."""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from sqlalchemy import text
from app.config import settings
from app.database.models import Base

# Create asynchronous SQLAlchemy engine
engine = create_async_engine(
    settings.database_url,
    echo=False,
    pool_pre_ping=True,
    pool_size=20,
    max_overflow=10,
)

# Async session factory
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def init_db() -> None:
    """Initialize database tables and apply column additions asynchronously on application startup."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Ensure recently added columns exist for existing deployments
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS completed_sessions_count INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS target_sexes VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS target_orientations VARCHAR(128);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS show_typing BOOLEAN NOT NULL DEFAULT true;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS evidence_file_id VARCHAR(256);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS messages_count INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS inactivity_warned BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS inactivity_warned_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS paused_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS sex_updated_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS priority_delta_applied INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(128);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_code VARCHAR(16);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_code_expires_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_attempts INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_gender_verified BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS inferred_gender VARCHAR(16);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS gender_mismatch BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS gender_appeal_pending BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_email_sent_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_emails_sent_today INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_emails_reset_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        # Backfill default preferences for existing users who do not have them set
        await conn.execute(
            text(
                """
                UPDATE users SET 
                    target_sexes = CASE 
                        WHEN sex = 'male' AND orientation = 'straight' THEN 'female'
                        WHEN sex = 'female' AND orientation = 'straight' THEN 'male'
                        WHEN sex = 'male' AND orientation = 'gay' THEN 'male'
                        WHEN sex = 'female' AND orientation = 'lesbian' THEN 'female'
                        WHEN sex = 'male' AND orientation = 'bisexual' THEN 'female,male'
                        WHEN sex = 'female' AND orientation = 'bisexual' THEN 'male,female'
                        WHEN sex = 'male' THEN 'female'
                        WHEN sex = 'female' THEN 'male'
                        ELSE 'male,female'
                    END,
                    target_orientations = CASE 
                        WHEN sex = 'male' AND orientation = 'straight' THEN 'straight,bisexual'
                        WHEN sex = 'female' AND orientation = 'straight' THEN 'straight,bisexual'
                        WHEN sex = 'male' AND orientation = 'gay' THEN 'gay,bisexual'
                        WHEN sex = 'female' AND orientation = 'lesbian' THEN 'lesbian,bisexual'
                        WHEN sex = 'male' AND orientation = 'bisexual' THEN 'straight,bisexual,gay'
                        WHEN sex = 'female' AND orientation = 'bisexual' THEN 'straight,bisexual,lesbian'
                        ELSE 'straight,bisexual'
                    END
                WHERE target_sexes IS NULL AND sex IS NOT NULL AND orientation IS NOT NULL;
                """
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_target_sexes VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_target_orientations VARCHAR(128);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS search_mode VARCHAR(32) DEFAULT 'preferences';"
            )
        )
        await conn.execute(
            text(
                """
                UPDATE users SET
                    custom_target_sexes = target_sexes,
                    custom_target_orientations = target_orientations
                WHERE custom_target_sexes IS NULL AND target_sexes IS NOT NULL;
                """
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS spam_flags_count INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                """
                UPDATE users u SET spam_flags_count = COALESCE((
                    SELECT COUNT(DISTINCT f.from_user_id)
                    FROM feedbacks f
                    WHERE f.to_user_id = u.id AND f.feedback_type IN ('spam', 'not_aua')
                ), 0)
                WHERE spam_flags_count = 0;
                """
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_verification_reminder_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_reminders_disabled BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_reminder_snoozed_until TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_setup_reminder_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_alumni BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS academic_year_verified INTEGER;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_annual_reverification_prompt_year INTEGER;"
            )
        )
        await conn.execute(
            text(
                """
                UPDATE users
                SET academic_year_verified = 2026,
                    verified_at = COALESCE(verification_email_sent_at, created_at)
                WHERE is_verified = TRUE AND academic_year_verified IS NULL;
                """
            )
        )
        await conn.execute(
            text(
                """
                UPDATE users
                SET is_alumni = TRUE
                WHERE is_verified = TRUE AND email ILIKE '%@alumni.aua.am';
                """
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_bot_blocked BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS bot_blocked_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS is_replied BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS reply_count INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS replied_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS content_text TEXT;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS reply_text TEXT;"
            )
        )
        # Reports model refactoring for AI Moderation and Anonymity
        await conn.execute(
            text(
                "ALTER TABLE reports ALTER COLUMN reporter_id DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ALTER COLUMN reported_id DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ALTER COLUMN reason_text DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS guilty_party VARCHAR(32);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS severity_category VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS reported_user_penalty INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS reporter_penalty INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS reported_user_blocked BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS reporter_blocked BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS identity_revealed_for_illegal BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS anonymized_summary TEXT;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ALTER COLUMN session_id DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS inbox_message_id INTEGER REFERENCES inbox_messages(id) ON DELETE CASCADE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE reports ADD COLUMN IF NOT EXISTS thread_token VARCHAR(32);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE spam_chat_messages ADD COLUMN IF NOT EXISTS media_type VARCHAR(32) DEFAULT 'image';"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE spam_chat_messages ADD COLUMN IF NOT EXISTS reply_to_id INTEGER REFERENCES spam_chat_messages(id) ON DELETE SET NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE spam_chat_messages ADD COLUMN IF NOT EXISTS is_edited BOOLEAN NOT NULL DEFAULT FALSE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE spam_chat_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE spam_chat_reactions ALTER COLUMN emoji TYPE VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE academic_feedbacks ALTER COLUMN web_user_id DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE academic_feedbacks ADD COLUMN IF NOT EXISTS remote_review_id BIGINT UNIQUE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE academic_feedbacks ADD COLUMN IF NOT EXISTS remote_professor_id BIGINT;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE academic_feedbacks ADD COLUMN IF NOT EXISTS course_name VARCHAR(256);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE academic_feedbacks ADD COLUMN IF NOT EXISTS would_take_again BOOLEAN;"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_academic_feedbacks_remote_review_id ON academic_feedbacks (remote_review_id);"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_academic_feedbacks_remote_professor_id ON academic_feedbacks (remote_professor_id);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE web_user_ai_sessions ADD COLUMN IF NOT EXISTS reset_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS notify_email BOOLEAN NOT NULL DEFAULT true;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE anonymous_public_posts ALTER COLUMN telegram_user_id DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE anonymous_post_comments ALTER COLUMN web_user_id DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE anonymous_public_posts ADD COLUMN IF NOT EXISTS source VARCHAR(24) NOT NULL DEFAULT 'telegram';"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE anonymous_public_posts ADD COLUMN IF NOT EXISTS report_count INTEGER NOT NULL DEFAULT 0;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE anonymous_public_posts ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE anonymous_public_posts ADD COLUMN IF NOT EXISTS moderation_status VARCHAR(32) NOT NULL DEFAULT 'valid';"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_anonymous_public_posts_is_hidden ON anonymous_public_posts (is_hidden);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE web_users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE web_users ALTER COLUMN password_hash DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE web_users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(128);"
            )
        )
        await conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_web_users_google_sub ON web_users (google_sub);"
            )
        )
        # Clear any negative syllabus cache rows so previously failed uploads can be re-parsed cleanly
        await conn.execute(
            text(
                "DELETE FROM syllabus_caches WHERE has_grading_breakdown IS FALSE;"
            )
        )
        # Anonymous Group Chats v2 columns (categories, topics, AMA host tag, member mute)
        await conn.execute(
            text(
                "ALTER TABLE group_chats ADD COLUMN IF NOT EXISTS category VARCHAR(32) NOT NULL DEFAULT 'discussion';"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_group_chats_category ON group_chats (category);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE group_chats ADD COLUMN IF NOT EXISTS current_topic VARCHAR(200);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE group_chats ADD COLUMN IF NOT EXISTS ama_host_enabled BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE group_chat_members ADD COLUMN IF NOT EXISTS is_muted BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        # Optional Vibe Profile columns (Mini MBTI + Interests)
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS mbti_type VARCHAR(4);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS vibe_interests VARCHAR(256);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS show_vibe_on_match BOOLEAN NOT NULL DEFAULT true;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS vibe_romance_prompted BOOLEAN NOT NULL DEFAULT false;"
            )
        )
        # Have-Need v2 flexible multi-item, giveaway, guest & Telegram bot columns
        await conn.execute(
            text("ALTER TABLE have_need_posts ALTER COLUMN web_user_id DROP NOT NULL;")
        )
        await conn.execute(
            text("ALTER TABLE have_need_posts ALTER COLUMN have_course_id DROP NOT NULL;")
        )
        await conn.execute(
            text("ALTER TABLE have_need_posts ALTER COLUMN need_course_id DROP NOT NULL;")
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS telegram_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_have_need_posts_telegram_user_id ON have_need_posts (telegram_user_id);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS source VARCHAR(24) NOT NULL DEFAULT 'web';"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS guest_name VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS guest_token_hash VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_have_need_posts_guest_token_hash ON have_need_posts (guest_token_hash);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS have_items_json TEXT NOT NULL DEFAULT '[]';"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS need_items_json TEXT NOT NULL DEFAULT '[]';"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS need_criteria_json TEXT NOT NULL DEFAULT '{}';"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE have_need_posts ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE courses ADD COLUMN IF NOT EXISTS seats_taken INTEGER;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE courses ADD COLUMN IF NOT EXISTS seats_total INTEGER;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE courses ADD COLUMN IF NOT EXISTS seats_waiting INTEGER;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE telegram_groups ALTER COLUMN web_user_id DROP NOT NULL;"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS guest_token_hash VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_telegram_groups_guest_token_hash ON telegram_groups (guest_token_hash);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE telegram_groups ADD COLUMN IF NOT EXISTS semester_label VARCHAR(64);"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_telegram_groups_semester_label ON telegram_groups (semester_label);"
            )
        )
        await conn.execute(
            text(
                "ALTER TABLE academic_feedbacks ADD COLUMN IF NOT EXISTS moderation_status VARCHAR(16) NOT NULL DEFAULT 'approved';"
            )
        )
        await conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_academic_feedbacks_moderation_status ON academic_feedbacks (moderation_status);"
            )
        )
        await conn.execute(
            text(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS uq_academic_feedback_user_target
                ON academic_feedbacks (web_user_id, target_type, UPPER(target_key))
                WHERE web_user_id IS NOT NULL;
                """
            )
        )





@asynccontextmanager
async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """Context manager for obtaining a managed database session."""
    session: AsyncSession = AsyncSessionLocal()
    try:
        yield session
    except Exception:
        await session.rollback()
        raise
    finally:
        await session.close()
