"""SQLAlchemy 2.0 async database models for Anonymous AUA Bot."""

from datetime import datetime
from typing import Optional
import enum

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    """Base class for SQLAlchemy declarative models."""
    pass


class SexEnum(str, enum.Enum):
    """User sex enumeration."""
    MALE = "male"
    FEMALE = "female"


class OrientationEnum(str, enum.Enum):
    """User sexual orientation enumeration."""
    STRAIGHT = "straight"
    BISEXUAL = "bisexual"
    GAY = "gay"
    LESBIAN = "lesbian"


class FeedbackTypeEnum(str, enum.Enum):
    """Session feedback rating types."""
    LIKE = "like"
    DISLIKE = "dislike"
    SPAM = "spam"
    NOT_AUA = "not_aua"


class User(Base):
    """Represents a Telegram user registered in the Anonymous AUA system."""
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, index=True)
    username: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    sex: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    orientation: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    priority: Mapped[int] = mapped_column(Integer, default=50, nullable=False)
    is_searching: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    current_partner_id: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    target_sexes: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    target_orientations: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    custom_target_sexes: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    custom_target_orientations: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    search_mode: Mapped[Optional[str]] = mapped_column(
        String(32), default="preferences", nullable=True, server_default=text("'preferences'")
    )
    show_typing: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, server_default=func.true())
    is_banned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default=func.false(), index=True)
    completed_sessions_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    spam_flags_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sex_updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    last_suggestion_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    email: Mapped[Optional[str]] = mapped_column(String(128), nullable=True, index=True)
    is_verified: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false(), index=True
    )
    verification_code: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    verification_code_expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verification_attempts: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    verification_email_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verification_emails_sent_today: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    verification_emails_reset_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_gender_verified: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false(), index=True
    )
    inferred_gender: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    gender_mismatch: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false(), index=True
    )
    gender_appeal_pending: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false()
    )
    is_alumni: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false(), index=True
    )
    verified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    academic_year_verified: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True, index=True
    )
    last_annual_reverification_prompt_year: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    last_verification_reminder_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verification_reminders_disabled: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false()
    )
    verification_reminder_snoozed_until: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_setup_reminder_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_bot_blocked: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false(), index=True
    )
    bot_blocked_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Optional Vibe Profile (Mini MBTI + Interests for compatibility matching)
    mbti_type: Mapped[Optional[str]] = mapped_column(String(4), nullable=True)
    vibe_interests: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    show_vibe_on_match: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default=text("true")
    )
    vibe_romance_prompted: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    # Relationships
    suggestions = relationship("Suggestion", back_populates="user", cascade="all, delete-orphan")

    def __init__(self, **kwargs):
        kwargs.setdefault("show_typing", True)
        kwargs.setdefault("is_banned", False)
        kwargs.setdefault("priority", 50)
        kwargs.setdefault("is_searching", False)
        kwargs.setdefault("completed_sessions_count", 0)
        kwargs.setdefault("spam_flags_count", 0)
        kwargs.setdefault("show_vibe_on_match", True)
        kwargs.setdefault("vibe_romance_prompted", False)
        super().__init__(**kwargs)

    def __repr__(self) -> str:
        return f"<User id={self.id} username={self.username} priority={self.priority}>"



class ChatSession(Base):
    """Represents an active or historic anonymous chat session between two users."""
    __tablename__ = "chat_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user1_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    user2_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    last_activity_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    messages_count: Mapped[int] = mapped_column(
        Integer,
        default=0,
        nullable=False,
        server_default=text("0"),
    )
    inactivity_warned: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
        server_default=func.false(),
    )
    inactivity_warned_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    is_paused: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
        server_default=func.false(),
    )
    paused_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    ended_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    # Relationships
    feedbacks = relationship("Feedback", back_populates="session", cascade="all, delete-orphan")
    reports = relationship("Report", back_populates="session", cascade="all, delete-orphan")

    def __repr__(self) -> str:
        return f"<ChatSession id={self.id} user1={self.user1_id} user2={self.user2_id} is_active={self.is_active}>"


class Feedback(Base):
    """User feedback left on a completed chat session."""
    __tablename__ = "feedbacks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=False
    )
    from_user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    to_user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    feedback_type: Mapped[str] = mapped_column(String(32), nullable=False)
    priority_delta_applied: Mapped[int] = mapped_column(
        Integer,
        default=0,
        nullable=False,
        server_default=text("0"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    session = relationship("ChatSession", back_populates="feedbacks")

    __table_args__ = (
        UniqueConstraint("session_id", "from_user_id", name="uq_session_from_user"),
    )

    def __repr__(self) -> str:
        return f"<Feedback id={self.id} session_id={self.session_id} from={self.from_user_id} type={self.feedback_type}>"


class Report(Base):
    """Report submitted by a user against another user during/after a session.
    
    Evaluated by Gemini AI Moderator with Zero-Knowledge RAM Buffer.
    Personal Telegram IDs are never stored unless identity_revealed_for_illegal is True.
    """
    __tablename__ = "reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=True, index=True
    )
    inbox_message_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("inbox_messages.id", ondelete="CASCADE"), nullable=True, index=True
    )
    thread_token: Mapped[Optional[str]] = mapped_column(
        String(32), nullable=True, index=True
    )
    reporter_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reported_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reason_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    evidence_file_id: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    penalty_applied: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    is_resolved: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, server_default=func.true())

    # Automated AI Moderator Verdict Audit Fields
    guilty_party: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    severity_category: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    reported_user_penalty: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    reporter_penalty: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    reported_user_blocked: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false()
    )
    reporter_blocked: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false()
    )
    identity_revealed_for_illegal: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false()
    )
    anonymized_summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    session = relationship("ChatSession", back_populates="reports")

    def __repr__(self) -> str:
        return (
            f"<Report id={self.id} session_id={self.session_id} "
            f"guilty={self.guilty_party} category={self.severity_category} "
            f"illegal_unmasked={self.identity_revealed_for_illegal}>"
        )


class Suggestion(Base):
    """User feedback and suggestions submitted to improve the bot."""
    __tablename__ = "suggestions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    suggestion_text: Mapped[str] = mapped_column(Text, nullable=False)
    admin_reply: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_replied: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    replied_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    user = relationship("User", back_populates="suggestions")

    def __repr__(self) -> str:
        return f"<Suggestion id={self.id} user_id={self.user_id} replied={self.is_replied}>"


class ChatMessageMap(Base):
    """Bidirectional message ID mapping between partners in an active chat session."""
    __tablename__ = "chat_message_maps"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_id: Mapped[int] = mapped_column(BigInteger, nullable=False, index=True)
    sender_msg_id: Mapped[int] = mapped_column(Integer, nullable=False)
    receiver_id: Mapped[int] = mapped_column(BigInteger, nullable=False, index=True)
    receiver_msg_id: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    __table_args__ = (
        Index("ix_cmm_sender", "sender_id", "sender_msg_id"),
        Index("ix_cmm_receiver", "receiver_id", "receiver_msg_id"),
    )

    def __repr__(self) -> str:
        return f"<ChatMessageMap id={self.id} session_id={self.session_id} sender={self.sender_id}:{self.sender_msg_id} -> receiver={self.receiver_id}:{self.receiver_msg_id}>"


class UserBlock(Base):
    """Tracks partner-to-partner blocks and temporary 'do not connect again' cooldowns."""
    __tablename__ = "user_blocks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    blocked_user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        index=True,
    )
    reason: Mapped[Optional[str]] = mapped_column(
        String(32),
        nullable=True,
        default=None,
    )

    __table_args__ = (
        UniqueConstraint("user_id", "blocked_user_id", name="uq_user_blocked_pair"),
        Index("ix_ub_lookup", "user_id", "blocked_user_id", "expires_at"),
    )

    def __repr__(self) -> str:
        return f"<UserBlock id={self.id} user={self.user_id} blocked={self.blocked_user_id} expires={self.expires_at}>"


class AnonymousInbox(Base):
    """Stores unique shareable link tokens for a user's anonymous message inbox."""
    __tablename__ = "anonymous_inboxes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    deactivated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    user = relationship("User")

    def __repr__(self) -> str:
        return f"<AnonymousInbox id={self.id} user_id={self.user_id} token={self.token} active={self.is_active}>"


class InboxBlock(Base):
    """Tracks senders blocked from sending messages to an anonymous inbox owner."""
    __tablename__ = "inbox_blocks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    blocked_sender_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint("owner_id", "blocked_sender_id", name="uq_inbox_owner_blocked_sender"),
    )

    def __repr__(self) -> str:
        return f"<InboxBlock id={self.id} owner={self.owner_id} blocked={self.blocked_sender_id}>"


class InboxMessage(Base):
    """Stores anonymous inbox messages, reply thread tokens, and delivery timestamps."""
    __tablename__ = "inbox_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    thread_token: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    message_type: Mapped[str] = mapped_column(String(32), default="text", nullable=False)
    content_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    reply_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_replied: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=func.false()
    )
    reply_count: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    replied_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    __table_args__ = (
        Index("ix_inbox_msg_sender_owner", "sender_id", "owner_id", "created_at"),
    )

    def __repr__(self) -> str:
        return f"<InboxMessage id={self.id} thread={self.thread_token} sender={self.sender_id} -> owner={self.owner_id}>"


class ChatInvite(Base):
    """Stores direct 1-on-1 chat invitation links (one-time or persistent)."""
    __tablename__ = "chat_invites"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    creator_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    invite_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    invite_type: Mapped[str] = mapped_column(String(16), default="one_time", nullable=False)
    is_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    used_by_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    used_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    creator = relationship("User", foreign_keys=[creator_id])

    def __repr__(self) -> str:
        return f"<ChatInvite id={self.id} code={self.invite_code} type={self.invite_type} active={self.is_active} used={self.is_used}>"

class WebUser(Base):
    """Represents a registered student or alumni on the AUA Hub web platform."""
    __tablename__ = "web_users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    email: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    password_hash: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    google_sub: Mapped[Optional[str]] = mapped_column(String(128), unique=True, nullable=True, index=True)
    bio: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    avatar_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    inbox_link: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    telegram_user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), unique=True, nullable=True, index=True
    )
    is_deleted: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false"), index=True
    )
    token_version: Mapped[int] = mapped_column(
        Integer, default=1, nullable=False, server_default=text("1")
    )
    deleted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    telegram_user = relationship("User", foreign_keys=[telegram_user_id])


class WebOtpCode(Base):
    """Stores pending registration OTP codes for AUA Hub email verification."""
    __tablename__ = "web_otp_codes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    otp_code: Mapped[str] = mapped_column(String(16), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class WebPasswordResetCode(Base):
    """Stores pending password reset OTP hashes for AUA Hub accounts."""
    __tablename__ = "web_password_reset_codes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    email: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    otp_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])


class WebEmailCooldown(Base):
    """Persistent per-email cooldown and 24-hour dispatch counter across OTP and reset emails."""
    __tablename__ = "web_email_cooldowns"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    last_sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    daily_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False, server_default=text("0"))
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        UniqueConstraint("email", "purpose", name="uq_web_email_cooldowns_email_purpose"),
    )


class WebSyncCode(Base):
    """Stores temporary 6-digit sync codes connecting AUA Hub accounts with @aua_anonymous_bot."""
    __tablename__ = "web_sync_codes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    code: Mapped[str] = mapped_column(String(16), unique=True, nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    is_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default=text("false"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])


class Course(Base):
    """Stores AUA courses parsed from Sonis (auasonis.jenzabarcloud.com/GENSRsC.cfm)."""
    __tablename__ = "courses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    semester_label: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    school_year_code: Mapped[str] = mapped_column(String(16), nullable=False)
    semester_code: Mapped[str] = mapped_column(String(16), nullable=False)
    course_code: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    course_title: Mapped[str] = mapped_column(String(256), nullable=False)
    section: Mapped[str] = mapped_column(String(32), nullable=False)
    credits: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    instructor: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    schedule_times: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    location: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    seats_taken: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    seats_total: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    seats_waiting: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class HaveNeedPost(Base):
    """Stores student course section swap & giveaway listings on AUA Hub (web, guest, or Telegram bot)."""
    __tablename__ = "have_need_posts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    telegram_user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    source: Mapped[str] = mapped_column(
        String(24), default="web", nullable=False, server_default=text("'web'")
    )
    guest_name: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    guest_token_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    have_course_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("courses.id", ondelete="SET NULL"), nullable=True, index=True
    )
    need_course_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("courses.id", ondelete="SET NULL"), nullable=True, index=True
    )
    have_items_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    need_items_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    need_criteria_json: Mapped[str] = mapped_column(
        Text, default="{}", nullable=False, server_default=text("'{}'")
    )
    contact_dm: Mapped[str] = mapped_column(String(128), nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_anonymous: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default=text("false"))
    notify_email: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, server_default=text("true"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, server_default=text("true"))
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])
    have_course = relationship("Course", foreign_keys=[have_course_id])
    need_course = relationship("Course", foreign_keys=[need_course_id])


class AnonymousPublicPost(Base):
    """Stores indexed public anonymous posts created through @aua_anonymous_bot (/post) or drop.auahub.am."""
    __tablename__ = "anonymous_public_posts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    telegram_user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    source: Mapped[str] = mapped_column(
        String(24), default="telegram", nullable=False, server_default=text("'telegram'")
    )
    content_text: Mapped[str] = mapped_column(Text, nullable=False)
    report_count: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    is_hidden: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false"), index=True
    )
    moderation_status: Mapped[str] = mapped_column(
        String(32), default="valid", nullable=False, server_default=text("'valid'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AnonymousDropQueue(Base):
    """Anti-timing-correlation queue for pre-screened anonymous web/Tor dropbox posts.

    Stores zero user, IP, header, or transport (clearnet/onion) metadata.
    `created_at` is rounded down to the nearest 5-minute UTC bucket and rows are purged
    immediately upon publication.
    """
    __tablename__ = "anonymous_drop_queue"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    publish_after: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(
        String(16), default="queued", nullable=False, server_default=text("'queued'"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )


class AnonymousPublicPostReport(Base):
    """Stores unique community reports on public anonymous posts for Tier 3 moderation."""
    __tablename__ = "anonymous_public_post_reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("anonymous_public_posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    web_user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    reporter_key: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    reason: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint("post_id", "reporter_key", name="uq_anon_post_report_user"),
    )


class AnonymousPostComment(Base):
    """Stores Telegram-style comments on public anonymous posts (supports anonymous or named mode)."""
    __tablename__ = "anonymous_post_comments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("anonymous_public_posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    web_user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reply_to_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("anonymous_post_comments.id", ondelete="SET NULL"), nullable=True
    )
    content_text: Mapped[str] = mapped_column(Text, nullable=False)
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default=text("true")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])
    reply_to = relationship("AnonymousPostComment", remote_side=[id], foreign_keys=[reply_to_id])


class AnonymousPublicPostReaction(Base):
    """Stores strictly anonymous emoji reactions on public anonymous posts."""
    __tablename__ = "anonymous_public_post_reactions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("anonymous_public_posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    emoji: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint("post_id", "web_user_id", name="uq_anon_post_reaction_post_user"),
    )


class AnonymousPostCommentReaction(Base):
    """Stores strictly anonymous emoji reactions on anonymous post comments."""
    __tablename__ = "anonymous_post_comment_reactions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    comment_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("anonymous_post_comments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    emoji: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint("comment_id", "web_user_id", name="uq_anon_comment_reaction_comment_user"),
    )


class TelegramGroup(Base):
    """Stores student-submitted Telegram groups and communities on AUA Hub."""
    __tablename__ = "telegram_groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    invite_link: Mapped[str] = mapped_column(String(256), nullable=False)
    image_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    semester_label: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    is_anonymous: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false")
    )
    guest_token_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])


class SpamChatMessage(Base):
    """Stores messages posted in the AUA Hub Campus Chat / Global Chat."""
    __tablename__ = "spam_chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    content_html: Mapped[str] = mapped_column(Text, nullable=False)
    image_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    media_type: Mapped[Optional[str]] = mapped_column(String(32), default="image", nullable=True)
    reply_to_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("spam_chat_messages.id", ondelete="SET NULL"), nullable=True, index=True
    )
    is_edited: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, server_default=text("false"))
    edited_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])
    reply_to = relationship("SpamChatMessage", remote_side=[id], foreign_keys=[reply_to_id])
    reactions = relationship("SpamChatReaction", back_populates="message", cascade="all, delete-orphan", lazy="selectin")


class SpamChatReaction(Base):
    """Stores emoji reactions on Campus Chat messages."""
    __tablename__ = "spam_chat_reactions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    message_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("spam_chat_messages.id", ondelete="CASCADE"), nullable=False, index=True
    )
    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    emoji: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        UniqueConstraint("message_id", "web_user_id", name="uq_spam_chat_reaction_msg_user"),
    )

    message = relationship("SpamChatMessage", back_populates="reactions", foreign_keys=[message_id])
    web_user = relationship("WebUser", foreign_keys=[web_user_id])


class SpamChatRead(Base):
    """Tracks the last read message ID per user in Spam Chat to compute unread counts."""
    __tablename__ = "spam_chat_reads"

    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), primary_key=True
    )
    last_read_message_id: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AcademicFeedback(Base):
    """Stores student feedbacks & ratings for AUA Instructors and Courses parsed from Jenzabar & JenzaReviews."""
    __tablename__ = "academic_feedbacks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    target_type: Mapped[str] = mapped_column(String(16), nullable=False, index=True)  # "instructor" or "course"
    target_key: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    target_title: Mapped[str] = mapped_column(String(256), nullable=False)
    target_subtitle: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    rating: Mapped[int] = mapped_column(Integer, default=5, nullable=False, server_default=text("5"))
    comment: Mapped[str] = mapped_column(Text, nullable=False)
    is_anonymous: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, server_default=text("true"))
    remote_review_id: Mapped[Optional[int]] = mapped_column(BigInteger, unique=True, index=True, nullable=True)
    remote_professor_id: Mapped[Optional[int]] = mapped_column(BigInteger, index=True, nullable=True)
    course_name: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    would_take_again: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    moderation_status: Mapped[str] = mapped_column(
        String(16), default="approved", nullable=False, server_default=text("'approved'"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])

class WebAnalyticsEvent(Base):
    """Stores user interaction events, button clicks, and module engagements on AUA Hub."""
    __tablename__ = "web_analytics_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    web_user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    meta_info: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])


class UserNotification(Base):
    """Stores in-app real-time notifications for AUA Hub users."""
    __tablename__ = "user_notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recipient_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    category: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    target_type: Mapped[str] = mapped_column(String(64), nullable=False)
    target_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    extra_data: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_read: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )

    recipient = relationship("WebUser", foreign_keys=[recipient_id])
    sender = relationship("WebUser", foreign_keys=[sender_id])


class ReconnectRequest(Base):
    """Stores reconnection requests sent from /recent to a past chat partner."""
    __tablename__ = "reconnect_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    recipient_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reason_tag: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(
        String(32), default="pending", nullable=False, server_default=text("'pending'"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )

    __table_args__ = (
        Index("ix_reconn_sender_recipient", "sender_id", "recipient_id", "created_at"),
    )

    def __repr__(self) -> str:
        return (
            f"<ReconnectRequest id={self.id} session={self.session_id} "
            f"sender={self.sender_id} -> recipient={self.recipient_id} status={self.status}>"
        )


class JenzaProfessor(Base):
    """Local mirror of remote jenzareviews `public.professors` table."""
    __tablename__ = "jenza_professors"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String(256), unique=True, nullable=False, index=True)
    department: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class JenzaReview(Base):
    """Local mirror of remote jenzareviews `public.reviews` table."""
    __tablename__ = "jenza_reviews"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    professor_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("jenza_professors.id", ondelete="SET NULL"), nullable=True, index=True
    )
    rating: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    comment: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    course: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    would_take_again: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    upvotes: Mapped[int] = mapped_column(Integer, default=0, nullable=False, server_default=text("0"))
    downvotes: Mapped[int] = mapped_column(Integer, default=0, nullable=False, server_default=text("0"))
    local_feedback_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, index=True)
    synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class JenzaReviewVote(Base):
    """Local mirror of remote jenzareviews `public.review_votes` table."""
    __tablename__ = "jenza_review_votes"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    review_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("jenza_reviews.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    vote: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class JenzaProfessorRequest(Base):
    """Local mirror of remote jenzareviews `public.professor_requests` table."""
    __tablename__ = "jenza_professor_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    department: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class WebUserAIChatSession(Base):
    """Stores a signed-in user's active AI Assistant chat session so mobile and desktop stay synchronized."""
    __tablename__ = "web_user_ai_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    session_id: Mapped[str] = mapped_column(String(64), nullable=False)
    prompts_used: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    history_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    reset_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    web_user = relationship("WebUser", foreign_keys=[web_user_id])


class BotActivitySnapshot(Base):
    """Periodic time-series snapshot of live anonymous chat concurrency, search queue, and web WS traffic."""
    __tablename__ = "bot_activity_snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    active_chats: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    non_paused_chats: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    searching_users: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    web_ws_clients: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )


class AIUsageLog(Base):
    """Privacy-preserving telemetry log for every AUA Hub AI Assistant prompt invocation."""
    __tablename__ = "ai_usage_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    web_user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    session_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    prompt_index: Mapped[int] = mapped_column(
        Integer, default=1, nullable=False, server_default=text("1")
    )
    tools_used_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    sources_count: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    latency_ms: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    used_gemini: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default=text("true")
    )
    prompt_length: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    answer_length: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default=text("0")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )


class SyllabusCache(Base):
    """Deduplicated cache of parsed syllabus files keyed by SHA-256 file_hash and optional text_hash."""
    __tablename__ = "syllabus_caches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    file_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    text_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    original_filename: Mapped[str] = mapped_column(String(256), nullable=False)
    backup_path: Mapped[str] = mapped_column(String(512), nullable=False)
    has_grading_breakdown: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false")
    )
    parsed_json: Mapped[str] = mapped_column(
        Text, default="{}", nullable=False, server_default=text("'{}'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )


class UserCourse(Base):
    """Stores an authenticated student's tracked course, grading scale, and assignment weights/scores."""
    __tablename__ = "user_courses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    course_name: Mapped[str] = mapped_column(String(180), nullable=False)
    credits: Mapped[float] = mapped_column(
        Float, default=3.0, nullable=False, server_default=text("3.0")
    )
    target_percent: Mapped[float] = mapped_column(
        Float, default=90.0, nullable=False, server_default=text("90.0")
    )
    grading_scale_json: Mapped[str] = mapped_column(
        Text, default="{}", nullable=False, server_default=text("'{}'")
    )
    assignments_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    syllabus_cache_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("syllabus_caches.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    user = relationship("WebUser", foreign_keys=[user_id])
    syllabus_cache = relationship("SyllabusCache", foreign_keys=[syllabus_cache_id])


class UserScheduleState(Base):
    """Stores an authenticated student's Course Scheduler plans (Plan A/B/C + custom blocks) per semester."""
    __tablename__ = "user_schedule_states"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    semester_label: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    active_plan_key: Mapped[str] = mapped_column(
        String(16), default="plan_a", nullable=False, server_default=text("'plan_a'")
    )
    plans_json: Mapped[str] = mapped_column(
        Text, default="{}", nullable=False, server_default=text("'{}'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    user = relationship("WebUser", foreign_keys=[user_id])

    __table_args__ = (
        UniqueConstraint("user_id", "semester_label", name="uq_user_schedule_semester"),
    )


class GenEdCatalogCourse(Base):
    """Stores official AUA General Education courses synced from gened.aua.am."""
    __tablename__ = "gened_catalog_courses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    course_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    subject_code: Mapped[str] = mapped_column(String(16), nullable=False)
    course_number: Mapped[str] = mapped_column(String(16), nullable=False)
    course_title: Mapped[str] = mapped_column(String(256), nullable=False)
    areas_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    level: Mapped[str] = mapped_column(String(16), nullable=False)  # "lower" | "upper"
    restricted_majors_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class UserGenEdState(Base):
    """Stores an authenticated student's AUA major, GenEd breadth entries, and Foundation checklist."""
    __tablename__ = "user_gened_states"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("web_users.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    major_key: Mapped[str] = mapped_column(
        String(24), default="", nullable=False, server_default=text("''")
    )
    military_exempt: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false")
    )
    foundations_json: Mapped[str] = mapped_column(
        Text, default="{}", nullable=False, server_default=text("'{}'")
    )
    breadth_entries_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    user = relationship("WebUser", foreign_keys=[user_id])


# ==============================================================================
# Telegram Anonymous Group Chats Models
# ==============================================================================

GROUP_CHAT_MIN_CAPACITY = 3
GROUP_CHAT_MAX_CAPACITY = 15

GROUP_CHAT_CATEGORIES = [
    {"key": "discussion", "label": "Discussion", "emoji": "💬", "short_label": "Discussion"},
    {"key": "debate", "label": "Debate", "emoji": "⚖️", "short_label": "Debate"},
    {"key": "killing_time", "label": "Killing Time", "emoji": "⏳", "short_label": "Killing Time"},
    {"key": "interview_ama", "label": "Interview / AMA", "emoji": "🎙️", "short_label": "AMA"},
    {"key": "confessions_vent", "label": "Confessions & Vent", "emoji": "🤫", "short_label": "Confessions"},
    {"key": "study_academics", "label": "Study & Academics", "emoji": "📚", "short_label": "Study"},
    {"key": "games_trivia", "label": "Games & Trivia", "emoji": "🎮", "short_label": "Games"},
    {"key": "interests_fandoms", "label": "Interests & Fandoms", "emoji": "🎵", "short_label": "Interests"},
]
GROUP_CHAT_CATEGORY_MAP = {c["key"]: c for c in GROUP_CHAT_CATEGORIES}
DEFAULT_GROUP_CHAT_CATEGORY = "discussion"


def normalize_group_category(raw: Optional[str]) -> str:
    """Normalize a category key to a valid predefined group category (defaults to 'discussion')."""
    if not raw:
        return DEFAULT_GROUP_CHAT_CATEGORY
    key = str(raw).strip().lower()
    return key if key in GROUP_CHAT_CATEGORY_MAP else DEFAULT_GROUP_CHAT_CATEGORY


def get_group_category_meta(category: Optional[str]) -> dict:
    """Return metadata dict (key, label, emoji, short_label) for a group category."""
    return GROUP_CHAT_CATEGORY_MAP[normalize_group_category(category)]


class GroupChat(Base):
    """Represents a user-created digital anonymous group chat inside the Telegram bot."""
    __tablename__ = "group_chats"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    creator_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(40), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    category: Mapped[str] = mapped_column(
        String(32),
        default=DEFAULT_GROUP_CHAT_CATEGORY,
        nullable=False,
        server_default=text("'discussion'"),
        index=True,
    )
    current_topic: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    ama_host_enabled: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false")
    )
    max_participants: Mapped[int] = mapped_column(
        Integer, default=10, nullable=False, server_default=text("10")
    )
    allowed_gender: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    allowed_orientation: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    verified_only: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false")
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default=text("true"), index=True
    )
    last_activity_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    members = relationship("GroupChatMember", back_populates="group", cascade="all, delete-orphan")
    bans = relationship("GroupChatBan", back_populates="group", cascade="all, delete-orphan")
    messages = relationship("GroupChatMessage", back_populates="group", cascade="all, delete-orphan")
    moderation_logs = relationship("GroupModerationLog", back_populates="group", cascade="all, delete-orphan")
    waitlist_entries = relationship("GroupSpotWaitlist", back_populates="group", cascade="all, delete-orphan")
    polls = relationship("GroupChatPoll", back_populates="group", cascade="all, delete-orphan")

    def __init__(self, **kwargs):
        kwargs.setdefault("category", DEFAULT_GROUP_CHAT_CATEGORY)
        kwargs.setdefault("ama_host_enabled", False)
        kwargs.setdefault("max_participants", 10)
        kwargs.setdefault("verified_only", False)
        kwargs.setdefault("is_active", True)
        super().__init__(**kwargs)

    def __repr__(self) -> str:
        return f"<GroupChat id={self.id} name={self.name!r} cat={self.category!r} active={self.is_active}>"


class GroupChatMember(Base):
    """Represents a member (active or former) in a digital anonymous group chat with a sticky nickname."""
    __tablename__ = "group_chat_members"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    group_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("group_chats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    nickname: Mapped[str] = mapped_column(String(24), nullable=False)
    nickname_lower: Mapped[str] = mapped_column(String(24), nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default=text("true"), index=True
    )
    is_muted: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default=text("false")
    )
    joined_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    left_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    group = relationship("GroupChat", back_populates="members")

    __table_args__ = (
        UniqueConstraint("group_id", "user_id", name="uq_group_chat_member_user"),
        UniqueConstraint("group_id", "nickname_lower", name="uq_group_chat_member_nickname_lower"),
    )

    def __init__(self, **kwargs):
        if "nickname" in kwargs and "nickname_lower" not in kwargs and kwargs["nickname"]:
            kwargs["nickname_lower"] = str(kwargs["nickname"]).strip().lower()
        kwargs.setdefault("is_active", True)
        kwargs.setdefault("is_muted", False)
        super().__init__(**kwargs)

    def __repr__(self) -> str:
        return f"<GroupChatMember group={self.group_id} user={self.user_id} nick={self.nickname!r} active={self.is_active}>"


class GroupChatBan(Base):
    """Represents a user banned from a specific digital anonymous group chat."""
    __tablename__ = "group_chat_bans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    group_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("group_chats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    group = relationship("GroupChat", back_populates="bans")

    __table_args__ = (
        UniqueConstraint("group_id", "user_id", name="uq_group_chat_ban_user"),
    )

    def __repr__(self) -> str:
        return f"<GroupChatBan group={self.group_id} user={self.user_id}>"


class GroupChatMessage(Base):
    """Stores a rolling window (latest 100 messages per group) for multi-party AI moderation."""
    __tablename__ = "group_chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    group_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("group_chats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_nickname: Mapped[str] = mapped_column(String(24), nullable=False)
    msg_type: Mapped[str] = mapped_column(
        String(24), default="text", nullable=False, server_default=text("'text'")
    )
    text_content: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    telegram_file_id: Mapped[Optional[str]] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )

    group = relationship("GroupChat", back_populates="messages")

    def __repr__(self) -> str:
        return f"<GroupChatMessage id={self.id} group={self.group_id} sender={self.sender_nickname!r} type={self.msg_type}>"


class GroupModerationLog(Base):
    """Audit log of multi-party AI moderation judgments on a group chat."""
    __tablename__ = "group_moderation_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    group_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("group_chats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reporter_user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reported_user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    ai_summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    actions_json: Mapped[str] = mapped_column(
        Text, default="[]", nullable=False, server_default=text("'[]'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )

    group = relationship("GroupChat", back_populates="moderation_logs")

    def __repr__(self) -> str:
        return f"<GroupModerationLog id={self.id} group={self.group_id}>"


class GroupSpotWaitlist(Base):
    """Tracks users who opted in to be notified when a spot opens in a full group chat."""
    __tablename__ = "group_spot_waitlist"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    group_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("group_chats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    group = relationship("GroupChat", back_populates="waitlist_entries")

    __table_args__ = (
        UniqueConstraint("group_id", "user_id", name="uq_group_spot_waitlist_user"),
    )

    def __repr__(self) -> str:
        return f"<GroupSpotWaitlist group={self.group_id} user={self.user_id}>"


class GroupChatPoll(Base):
    """Anonymous in-group quick poll created via /poll."""
    __tablename__ = "group_chat_polls"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    group_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("group_chats.id", ondelete="CASCADE"), nullable=False, index=True
    )
    creator_user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    creator_nickname: Mapped[str] = mapped_column(String(24), nullable=False)
    question: Mapped[str] = mapped_column(String(200), nullable=False)
    options_json: Mapped[str] = mapped_column(Text, nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default=text("true")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )

    group = relationship("GroupChat", back_populates="polls")
    votes = relationship("GroupChatPollVote", back_populates="poll", cascade="all, delete-orphan")

    def __init__(self, **kwargs):
        kwargs.setdefault("is_active", True)
        super().__init__(**kwargs)

    def __repr__(self) -> str:
        return f"<GroupChatPoll id={self.id} group={self.group_id} q={self.question!r}>"


class GroupChatPollVote(Base):
    """Stores one anonymous vote per user per group poll (voter identity is never shown to members)."""
    __tablename__ = "group_chat_poll_votes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    poll_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("group_chat_polls.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    option_index: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    poll = relationship("GroupChatPoll", back_populates="votes")

    __table_args__ = (
        UniqueConstraint("poll_id", "user_id", name="uq_group_chat_poll_vote_user"),
    )

    def __repr__(self) -> str:
        return f"<GroupChatPollVote poll={self.poll_id} user={self.user_id} opt={self.option_index}>"






