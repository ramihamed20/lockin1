from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True, slots=True)
class ConfigurationDefinition:
    key: str
    name: str
    description: str
    value_type: str
    default: Any
    minimum: int | None = None
    maximum: int | None = None


DEFINITIONS = {
    item.key: item
    for item in (
        ConfigurationDefinition(
            key="analytics.default_window_days",
            name="Default analytics window",
            description="Default number of UTC calendar days shown in operational trends.",
            value_type="integer",
            default=14,
            minimum=1,
            maximum=90,
        ),
        ConfigurationDefinition(
            key="reporting.max_export_rows",
            name="Maximum export rows",
            description="Hard row limit for synchronous operational CSV exports.",
            value_type="integer",
            default=5000,
            minimum=100,
            maximum=10000,
        ),
        ConfigurationDefinition(
            key="operations.max_action_targets",
            name="Maximum action targets",
            description="Hard target limit for a single confirmed operational action.",
            value_type="integer",
            default=100,
            minimum=1,
            maximum=250,
        ),
        ConfigurationDefinition(
            key="operations.preview_ttl_seconds",
            name="Preview confirmation lifetime",
            description="Seconds before an action or report confirmation expires.",
            value_type="integer",
            default=900,
            minimum=300,
            maximum=3600,
        ),
        ConfigurationDefinition(
            key="platform.maintenance_mode",
            name="Maintenance mode",
            description=(
                "Signals a planned maintenance window to the application shell. "
                "API enforcement is deployed separately."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="registration.enabled",
            name="Registration availability",
            description="Controls whether new public account registrations are accepted.",
            value_type="boolean",
            default=True,
        ),
        ConfigurationDefinition(
            key="feature.focus_workspace_enabled",
            name="Focus Workspace availability",
            description=(
                "Controls availability messaging for the Focus Workspace; entitlement "
                "enforcement remains server-authoritative."
            ),
            value_type="boolean",
            default=True,
        ),
        ConfigurationDefinition(
            key="uploads.max_file_size_mb",
            name="Upload size limit",
            description="Operational user-interface limit for managed uploads in megabytes.",
            value_type="integer",
            default=50,
            minimum=1,
            maximum=500,
        ),
        ConfigurationDefinition(
            key="pagination.default_page_size",
            name="Default pagination size",
            description="Default operational list page size for compatible client requests.",
            value_type="integer",
            default=25,
            minimum=10,
            maximum=100,
        ),
        ConfigurationDefinition(
            key="sessions.default_duration_seconds",
            name="Default session duration",
            description="Documented default duration for new standard browser sessions in seconds.",
            value_type="integer",
            default=43200,
            minimum=900,
            maximum=2592000,
        ),
        ConfigurationDefinition(
            key="platform.branding_name",
            name="Platform branding name",
            description="Plain-text platform name used in operational notification templates.",
            value_type="string",
            default="Lock-in",
        ),
        ConfigurationDefinition(
            key="notifications.default_template_prefix",
            name="Notification template prefix",
            description="Plain-text default prefix for administrator-created notifications.",
            value_type="string",
            default="Lock-in update",
        ),
        ConfigurationDefinition(
            key="notifications.max_campaign_recipients",
            name="Maximum notification campaign recipients",
            description=(
                "Hard recipient limit for a synchronous campaign dispatch when no "
                "background worker is configured."
            ),
            value_type="integer",
            default=5000,
            minimum=1,
            maximum=10000,
        ),
        ConfigurationDefinition(
            key="telegram.notifications_enabled",
            name="Telegram payment notifications",
            description="Enables outbound Telegram notifications for manual payment events.",
            value_type="boolean",
            default=True,
        ),
        ConfigurationDefinition(
            key="telegram.new_payment_notifications_enabled",
            name="Telegram new payment notifications",
            description="Sends Telegram notifications when a Libyana payment request is submitted.",
            value_type="boolean",
            default=True,
        ),
        ConfigurationDefinition(
            key="telegram.approval_notifications_enabled",
            name="Telegram payment approval notifications",
            description="Sends Telegram notifications when a Libyana payment is approved.",
            value_type="boolean",
            default=True,
        ),
        ConfigurationDefinition(
            key="telegram.rejection_notifications_enabled",
            name="Telegram payment rejection notifications",
            description="Sends Telegram notifications when a Libyana payment is rejected.",
            value_type="boolean",
            default=True,
        ),
        ConfigurationDefinition(
            key="wallet.libyana_receiving_phone",
            name="Libyana receiving number",
            description=(
                "Staging transfer destination. Leave blank to disable "
                "new student transfer requests."
            ),
            value_type="string",
            default="",
        ),
        ConfigurationDefinition(
            key="wallet.night_mode",
            name="Night mode for unverified recharge cards",
            description="Temporary study access only; automatically expires after 12 hours.",
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="wallet.libyana_autopay_enabled",
            name="Libyana Hybrid AutoPay automatic approval",
            description=(
                "Emergency switch controlling automatic Libyana wallet approval. "
                "Disabling this immediately halts automatic credit while preserving "
                "manual Telegram and Admin Panel payment approvals. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="intelligence_core",
            name="Lock-in Intelligence core pipeline",
            description=(
                "Enables unified LearningEvent emission, transactional outbox processing, "
                "and deterministic LearnerConceptState memory updates. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="content_quality_quarantine",
            name="Content quality quarantine & evidence invalidation",
            description=(
                "Enables question/content defect quarantine and deterministic memory "
                "recomputation on evidence invalidation. Requires intelligence_core."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="history_backfill",
            name="Historical learning event backfill",
            description=(
                "Enables resumable, idempotent administrative backfill of verified historical "
                "learning records. Requires intelligence_core and content_quality_quarantine."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="knowledge_map",
            name="Knowledge graph & learner memory map",
            description=(
                "Enables cross-year CanonicalConcept graph queries and the student "
                "concept-level learning memory view. Requires intelligence_core."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="intelligence_beta_v1_config",
            name="Mastery model beta_v1 calibration thresholds (JSON)",
            description=(
                "Versioned, transparent JSON calibration thresholds for deterministic "
                "4D mastery (tau_days, difficulty_mult, item_type_mult, status thresholds)."
            ),
            value_type="string",
            default=(
                '{"model_version":"beta_v1","min_evidence_count":4,"min_distinct_items":3,'
                '"verification_gap_days":30.0,"good_evidence_score":0.78,'
                '"good_evidence_confidence":0.60,"good_evidence_min_sessions":2,'
                '"needs_practice_score":0.58}'
            ),
        ),
        ConfigurationDefinition(
            key="smart_recovery_v1",
            name="Deterministic Smart Recovery & Central Decision Engine",
            description=(
                "Enables cautious diagnosis, centralized DecisionEngine, interventions, "
                "StudyPlanAdapter, and deterministic adaptive strategy tracking. "
                "Requires intelligence_core, content_quality_quarantine, and "
                "knowledge_map. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="personal_bundle_deterministic",
            name="Deterministic PersonalBundle (Tier 0 & Tier 1)",
            description=(
                "Enables zero-AI deterministic assembly of PersonalBundle and curated "
                "SharedBundleCache resources. Requires smart_recovery_v1. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="starmo_proactive",
            name="Unified Starmo & Starsea proactive recommendations",
            description=(
                "Enables Quiet/Balanced/Proactive deterministic Starmo & Starsea nudges "
                "and typed recommendation actions. Requires smart_recovery_v1. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="feature.store_v1_enabled",
            name="Lock-in Store 1.0 availability",
            description=(
                "Controls access to the Lock-in Store 1.0 reward catalog. "
                "Disabling never revokes owned themes or Lock Coin balances. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="feature.lock_coin_rewards_enabled",
            name="Lock Coin study rewards",
            description=(
                "Controls automatic Lock Coin reward earning from verified study milestones. "
                "Default OFF in production until owner approval."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="feature.paid_themes_enabled",
            name="Store 1.0 theme purchases",
            description=(
                "Controls whether students can purchase themes using Lock Coin. "
                "Disabling preserves all existing owned themes and balances. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="feature.curriculum_discovery_enabled",
            name="Other colleges curriculum discovery",
            description=(
                "Controls visibility of same-specialty curricula from other colleges in "
                "Settings and Materials. Visibility only; "
                "never bypasses cohort/entitlement rules. Default OFF."
            ),
            value_type="boolean",
            default=False,
        ),
        ConfigurationDefinition(
            key="mobile.android.min_version_code",
            name="Android minimum supported versionCode",
            description=(
                "Builds below this monotonic Android versionCode receive a mandatory "
                "critical-update prompt before entering the workspace."
            ),
            value_type="integer",
            default=1,
        ),
        ConfigurationDefinition(
            key="mobile.android.recommended_version_code",
            name="Android recommended versionCode",
            description=(
                "Builds below this Android versionCode see a non-blocking flexible update prompt."
            ),
            value_type="integer",
            default=1,
        ),
        ConfigurationDefinition(
            key="mobile.android.store_url",
            name="Android store listing URL",
            description="Official Google Play listing URL for the Lock-in Android app.",
            value_type="string",
            default="https://play.google.com/store/apps/details?id=ly.lockin.app",
        ),
        ConfigurationDefinition(
            key="mobile.android.update_message_ar",
            name="Android update notice (Arabic)",
            description=(
                "Optional Arabic notice shown when an Android update is "
                "recommended or required."
            ),
            value_type="string",
            default="يتوفر تحديث جديد لتطبيق Lock-in يتضمن تحسينات في الأداء والأمان.",
        ),
        ConfigurationDefinition(
            key="mobile.android.update_message_en",
            name="Android update notice (English)",
            description=(
                "Optional English notice shown when an Android update is "
                "recommended or required."
            ),
            value_type="string",
            default=(
                "A new Lock-in Android update is available with performance "
                "and security improvements."
            ),
        ),
    )
}
