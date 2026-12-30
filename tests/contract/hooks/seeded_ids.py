"""
Schemathesis hook that injects deterministic IDs sourced from tmp/contract-seed.json.

The hook ensures Hypothesis-generated cases always reference seeded rows, so stateful
endpoints hit real resources instead of random UUIDs that would 404. It also signs every
request in, and gives the routes that need a password, a link or a session a person who has
one (#248).
"""

from __future__ import annotations

import json
import os
import sys
import uuid
# example-domain:start
from datetime import datetime, timedelta, timezone
# example-domain:end
from pathlib import Path
from typing import Any, Dict, NoReturn, Optional
from urllib.parse import urlparse

# example-domain:start
import math
# example-domain:end
import re
import schemathesis
from schemathesis import GenerationMode
from schemathesis.core.control import SkipTest
# example-domain:start
try:  # Python 3.9+ stdlib
    from zoneinfo import ZoneInfo
except Exception:  # pragma: no cover - fallback for older runtimes
    ZoneInfo = None
# example-domain:end

SEED_FILE = Path(
    os.getenv("SCHEMATHESIS_SEED_FILE", "")
).expanduser()  # Defaults to repo/tmp/contract-seed.json
FORCED_MODE = (os.getenv("SCHEMATHESIS_LOCAL_MODE_EFFECTIVE") or "").strip().lower()
HOOK_DEBUG_ENABLED = (
    os.getenv("SCHEMATHESIS_HOOK_DEBUG", "").strip().lower() in ("1", "true", "yes")
)


def _load_seed() -> Dict[str, Any]:
    if not SEED_FILE or not SEED_FILE.exists():
        return {}
    try:
        return json.loads(SEED_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


SEED_DATA = _load_seed()
# example-domain:start
METRICS = SEED_DATA.get("metrics") or {}
CATEGORIES = SEED_DATA.get("categories") or {}
# example-domain:end
DELETABLE = SEED_DATA.get("deletable") or {}
PRIMARY_USER = SEED_DATA.get("primaryUser") or {}
PRIMARY_USER_EMAIL = PRIMARY_USER.get("email")
PRIMARY_USER_PASSWORD = PRIMARY_USER.get("password")
# The organization the primary token is scoped to. Organization routes answer 403 for any
# other id, so fuzzing them with random UUIDs would only exercise the rejection.
PRIMARY_ORG_ID = PRIMARY_USER.get("organizationId")
PRIMARY_USER_TOKEN = os.getenv("SCHEMATHESIS_LOCAL_TOKEN") or PRIMARY_USER.get("token")
# Each has a password, two sessions, an organization of their own, a membership in the primary
# one, and one unused link of every kind. Spent one per request, in `_use_a_person`.
PEOPLE = list(SEED_DATA.get("people") or [])


# example-domain:start
def _pick_metric(keys: tuple[str, ...]) -> Optional[Dict[str, Any]]:
    for key in keys:
        if key in METRICS:
            return METRICS[key]
    for entry in METRICS.values():
        return entry
    return None
# example-domain:end


# example-domain:start
def _pick_category(keys: tuple[str, ...]) -> Optional[Dict[str, Any]]:
    for key in keys:
        if key in CATEGORIES:
            return CATEGORIES[key]
    for entry in CATEGORIES.values():
        return entry
    return None
# example-domain:end


def _rotate_ids_for_worker(values: list[str]) -> list[str]:
    if not values:
        return values
    offset = os.getpid() % len(values)
    if offset == 0:
        return values
    return values[offset:] + values[:offset]


# example-domain:start
PRIMARY_METRIC = _pick_metric(("revenue", "productivity"))
PRIMARY_METRIC_ID = (PRIMARY_METRIC or {}).get("id")
PRIMARY_SETTINGS_ID = (PRIMARY_METRIC or {}).get("settingsId")
PRIMARY_LOG_ID = (PRIMARY_METRIC or {}).get("latestLogId")
GOAL_SETTINGS_ID = (_pick_metric(("productivity",)) or {}).get("settingsId")
PRIMARY_CATEGORY = _pick_category(("revenue", "productivity"))
PRIMARY_CATEGORY_ID = (PRIMARY_CATEGORY or {}).get("id")
DELETABLE_CATEGORY_IDS = _rotate_ids_for_worker(list(DELETABLE.get("categoryIds") or []))
DELETABLE_METRIC_IDS = _rotate_ids_for_worker(list(DELETABLE.get("metricIds") or []))
SETTINGS_CREATE_METRIC_IDS = _rotate_ids_for_worker(
    list(DELETABLE.get("metricIdsWithoutSettings") or [])
)
DELETABLE_SETTINGS_IDS = _rotate_ids_for_worker(
    list(DELETABLE.get("metricSettingsIds") or [])
)
DELETABLE_LOG_IDS = _rotate_ids_for_worker(list(DELETABLE.get("metricLogIds") or []))
# example-domain:end
DELETABLE_MEMBERSHIP_IDS = _rotate_ids_for_worker(list(DELETABLE.get("membershipIds") or []))
DELETABLE_INVITE_IDS = _rotate_ids_for_worker(list(DELETABLE.get("inviteIds") or []))
PATCH_MEMBERSHIP_ID = SEED_DATA.get("patchMembershipId")
# example-domain:start
CREATED_METRIC_IDS: list[str] = []
CREATED_CATEGORY_IDS: list[str] = []
CREATED_LOG_IDS: list[str] = []
CREATED_SETTINGS_IDS: list[str] = []
USED_SETTINGS_METRIC_IDS: set[str] = set()
MAX_LOG_VALUE = 1_000_000
LOGGED_AT_COUNTER = 0
MAX_BUCKETS = int(os.getenv("VIZ_MAX_BUCKETS", "400"))
LAST_WINDOW_RE = re.compile(r"^([1-9][0-9]*)([hdwmy])$")
LAST_UNIT_SECONDS = {
    "h": 60 * 60,
    "d": 24 * 60 * 60,
    "w": 7 * 24 * 60 * 60,
    "m": 30 * 24 * 60 * 60,
    "y": 365 * 24 * 60 * 60,
}
BUCKET_SECONDS = {
    "1h": 60 * 60,
    "1d": 24 * 60 * 60,
    "1w": 7 * 24 * 60 * 60,
    "1m": 30 * 24 * 60 * 60,
    "1y": 365 * 24 * 60 * 60,
}
BUCKET_UNIT = {
    "1h": "h",
    "1d": "d",
    "1w": "w",
    "1m": "m",
    "1y": "y",
}
# example-domain:end
HEADER_NAME_RE = re.compile(r"^[A-Za-z0-9!#$%&'*+.^_`|~-]+$")
HEADER_VALUE_RE = re.compile(r"^[\x20-\x7E]*$")


def _ensure_mapping(mapping: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if mapping is None:
        return {}
    if isinstance(mapping, dict):
        return dict(mapping)
    try:
        return dict(mapping)
    except Exception:
        return {}


def _update(mapping: Optional[Dict[str, Any]], values: Dict[str, Any]) -> Dict[str, Any]:
    target = _ensure_mapping(mapping)
    for key, value in values.items():
        if value is not None:
            target[key] = value
    return target


def _sanitize_headers(headers: Optional[Dict[str, Any]]) -> Dict[str, str]:
    mapping = _ensure_mapping(headers)
    if not mapping:
        return {}
    sanitized: Dict[str, str] = {}
    for key, value in mapping.items():
        if not isinstance(key, str) or not HEADER_NAME_RE.match(key):
            continue
        if isinstance(value, (list, tuple)):
            if not value:
                continue
            value = value[0]
        if value is None:
            continue
        if not isinstance(value, str):
            value = str(value)
        if not HEADER_VALUE_RE.match(value):
            continue
        sanitized[key] = value
    return sanitized


def _pop_deletable(pool: list[str], label: str) -> str:
    if pool:
        return pool.pop(0)
    _out_of_seeded(f"{label} left to delete")


def _out_of_seeded(what: str) -> NoReturn:
    # An error, not a skip: a skipped route goes untested and the run still passes.
    raise RuntimeError(
        f"No prepared {what}: seed the database again, or raise its count in "
        "scripts/seed-contract-tests.ts."
    )


@schemathesis.auth(refresh_interval=None)
class PrimaryUserAuth:
    """Signs every request in as the primary user.

    Here and not as `--header` on the command line: that one wins over the header a hook sets,
    so no request could be another person's (#248).
    """

    def get(self, case, context) -> Optional[str]:
        return PRIMARY_USER_TOKEN

    def set(self, case, data: str, context) -> None:
        case.headers = {**(case.headers or {}), "Authorization": f"Bearer {data}"}


# What a prepared person puts in the body, by route. These routes need a secret no generated
# request can hold, or end what they act on (a session, a link, a membership), so each request
# to one gets a person of its own and leaves nothing behind for the next (#248).
PERSON_BODY = {
    "/auth/refresh": lambda person: {},
    "/auth/logout": lambda person: {},
    "/auth/switch-org": lambda person: {"organizationId": person["organizationId"]},
    "/auth/leave-org": lambda person: {"organizationId": PRIMARY_ORG_ID},
    "/auth/sessions/{id}/end": lambda person: {"currentPassword": person["password"]},
    "/auth/sessions/end-others": lambda person: {"currentPassword": person["password"]},
    "/auth/change-password": lambda person: {"currentPassword": person["password"]},
    "/auth/change-email": lambda person: {"currentPassword": person["password"]},
    "/auth/reset-password": lambda person: {"token": person["resetToken"]},
    "/auth/verify-email": lambda person: {"token": person["verificationToken"]},
    "/auth/confirm-email-change": lambda person: {"token": person["emailChangeToken"]},
    "/invites/accept": lambda person: {"token": person["inviteToken"]},
    # The primary user is the owner who promotes them, so it is their password.
    "/memberships/{id}/make-owner": lambda person: {"currentPassword": PRIMARY_USER_PASSWORD},
}
PERSON_PATH_ID = {
    "/auth/sessions/{id}/end": "otherSessionId",
    "/memberships/{id}/make-owner": "membershipId",
}


def _use_a_person(case) -> None:
    route = _normalize_path(case.operation.path)
    if route not in PERSON_BODY:
        return
    if not PEOPLE:
        _out_of_seeded(f"person left for {route}")
    person = PEOPLE.pop(0)

    if route != "/memberships/{id}/make-owner":
        case.headers = {**case.headers, "Authorization": f"Bearer {person['token']}"}
    # Only where the case sent a cookie: signing out without one must work too. The refresh
    # token is the only cookie the API reads.
    if case.cookies:
        case.cookies = {name: person["refreshToken"] for name in case.cookies}
    if route in PERSON_PATH_ID:
        case.path_parameters = {"id": person[PERSON_PATH_ID[route]]}

    secrets = PERSON_BODY[route](person)
    if secrets:
        body = {**(case.body if isinstance(case.body, dict) else {}), **secrets}
        if route in ("/auth/change-password", "/auth/reset-password"):
            # The confirmation must be the password's, which no schema can say (#364).
            body["password"] = _password_within_72_bytes(body.get("password"))
            body["passwordConfirmation"] = body["password"]
        _set_case_body(case, body)


def _password_within_72_bytes(value: Any) -> str:
    # The spec can say 72 characters, not 72 bytes: a generated password of multi-byte
    # characters can pass the spec and break the rule (#317 Y10).
    if not isinstance(value, str) or not value or len(value.encode("utf-8")) > 72:
        return "newpassword123"
    return value


def _normalize_path(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw:
        return None

    if raw.startswith("http://") or raw.startswith("https://"):
        raw = urlparse(raw).path

    raw = raw.split("?", 1)[0]
    if not raw.startswith("/"):
        raw = f"/{raw}"

    normalized = raw.rstrip("/") or "/"
    for prefix in ("/api/v1", "/api", "api/v1", "api"):
        if normalized == prefix:
            return "/"
        prefixed = f"{prefix}/"
        if normalized.startswith(prefixed):
            return normalized[len(prefix) :]
    return normalized


def _is_path(case, target: str) -> bool:
    normalized_target = _normalize_path(target)
    if normalized_target is None:
        return False

    candidates = [
        getattr(case, "path", None),
        getattr(getattr(case, "operation", None), "path", None),
        getattr(getattr(case, "endpoint", None), "path", None),
    ]
    for candidate in candidates:
        if _normalize_path(candidate) == normalized_target:
            return True
    return False


def _debug_case_path(case, method: str, is_positive: bool) -> None:
    if not HOOK_DEBUG_ENABLED:
        return
    if method != "POST":
        return
    flags = {
        "login": _is_path(case, "/auth/login"),
        "register": _is_path(case, "/auth/register"),
        # example-domain:start
        "categories": _is_path(case, "/metric-categories"),
        "metrics": _is_path(case, "/metrics"),
        "metricLogs": _is_path(case, "/metric-logs"),
        "metricSettings": _is_path(case, "/metric-settings"),
        # example-domain:end
    }
    if not any(flags.values()):
        return
    operation_path = getattr(getattr(case, "operation", None), "path", None)
    endpoint_path = getattr(getattr(case, "endpoint", None), "path", None)
    print(
        "[schemathesis-hook] method=%s positive=%s path=%r operation_path=%r endpoint_path=%r flags=%s"
        % (method, is_positive, getattr(case, "path", None), operation_path, endpoint_path, flags),
        file=sys.stderr,
    )


def _unique_suffix() -> str:
    return uuid.uuid4().hex[:8]


# example-domain:start
def _next_settings_metric_id() -> Optional[str]:
    while SETTINGS_CREATE_METRIC_IDS:
        metric_id = SETTINGS_CREATE_METRIC_IDS.pop(0)
        if metric_id and metric_id not in USED_SETTINGS_METRIC_IDS:
            USED_SETTINGS_METRIC_IDS.add(metric_id)
            return metric_id
    return None


def _next_logged_at() -> str:
    global LOGGED_AT_COUNTER
    LOGGED_AT_COUNTER += 1
    return _to_iso(datetime.now(timezone.utc) + timedelta(seconds=LOGGED_AT_COUNTER))


def _parse_iso(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str):
        return None
    try:
        normalized = value.strip()
        if normalized.endswith("Z"):
            normalized = normalized[:-1] + "+00:00"
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


def _to_iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _normalize_range(query: Dict[str, Any]) -> None:
    # The analytics routes' rules between query parameters, which the spec states in their
    # descriptions and cannot state as a schema (ADR-0107, #371): `start` and `end` come
    # together, `end` is after `start`, and the range holds at most VIZ_MAX_BUCKETS buckets.
    start_raw = query.get("start")
    end_raw = query.get("end")

    if start_raw is None and end_raw is None:
        return

    start_dt = _parse_iso(start_raw)
    end_dt = _parse_iso(end_raw)

    if start_dt is None or end_dt is None:
        query.pop("start", None)
        query.pop("end", None)
        return

    if end_dt <= start_dt:
        end_dt = start_dt + timedelta(hours=1)

    bucket = _coerce_bucket(query.get("bucket"))
    bucket_seconds = BUCKET_SECONDS.get(bucket, BUCKET_SECONDS["1d"])
    span_seconds = (end_dt - start_dt).total_seconds()
    est = math.ceil(span_seconds / bucket_seconds) + 2
    if est > MAX_BUCKETS:
        end_dt = start_dt + timedelta(
            seconds=bucket_seconds * max(MAX_BUCKETS - 2, 1)
        )

    query["start"] = _to_iso(start_dt)
    query["end"] = _to_iso(end_dt)


def _order_settings_dates(body: Dict[str, Any]) -> None:
    # The settings bodies' one rule the spec states only in prose, since a schema cannot
    # compare two values (ADR-0107, #371): `deadlineDate` falls on a later UTC day than
    # `startDate`, the dates being stored as days.
    start_dt = _parse_iso(body.get("startDate"))
    deadline_dt = _parse_iso(body.get("deadlineDate"))
    if not (start_dt and deadline_dt):
        return
    start_day = start_dt.astimezone(timezone.utc).date()
    if deadline_dt.astimezone(timezone.utc).date() <= start_day:
        next_day = datetime.combine(start_day, datetime.min.time(), timezone.utc)
        body["deadlineDate"] = _to_iso(next_day + timedelta(days=1))


def _pair_settings_flags(body: Dict[str, Any]) -> None:
    # A goal or alert value sent without its flag is judged by the stored flag, which the
    # spec can state only in prose (ADR-0107, ADR-0133): sent here with the flag it fits.
    # `metric-settings.test.ts` covers a value sent alone.
    goal = [body.get(key) for key in ("goalType", "goalValue") if key in body]
    if goal and "goalEnabled" not in body:
        body["goalEnabled"] = len(goal) == 2 and None not in goal
    if "alertThresholds" in body and "alertEnabled" not in body:
        body["alertEnabled"] = body["alertThresholds"] is not None


def _coerce_bucket(value: Any) -> str:
    if isinstance(value, (list, tuple)) and value:
        value = value[0]
    if isinstance(value, str) and value in BUCKET_SECONDS:
        return value
    return "1d"


def _safe_last(bucket: Any) -> str:
    unit = BUCKET_UNIT.get(_coerce_bucket(bucket), "d")
    amount = min(30, MAX_BUCKETS)
    return f"{amount}{unit}"


def _normalize_last(query: Dict[str, Any]) -> None:
    # The same routes' rules on `last` (ADR-0107, #371): it is never sent with `start` or
    # `end`, and its window holds at most VIZ_MAX_BUCKETS buckets of `bucket`. The 30d
    # default counts too: with `bucket=1h` it is 722 buckets, so a request with no range
    # at all is refused.
    if query.get("start") is not None or query.get("end") is not None:
        query.pop("last", None)
        return
    last_raw = query.get("last")
    if not isinstance(last_raw, str):
        last_raw = "30d"
    match = LAST_WINDOW_RE.match(last_raw.strip())
    if match is None:
        return
    bucket = _coerce_bucket(query.get("bucket"))
    amount = int(match.group(1))
    unit = match.group(2)
    bucket_seconds = BUCKET_SECONDS.get(bucket, BUCKET_SECONDS["1d"])
    window_seconds = amount * LAST_UNIT_SECONDS[unit]
    est = math.ceil(window_seconds / bucket_seconds) + 2
    if est > MAX_BUCKETS:
        query["last"] = _safe_last(bucket)


def _is_valid_tz(value: Any) -> bool:
    if not isinstance(value, str) or not value:
        return False
    if value.upper() == "UTC":
        return True
    if ZoneInfo is None:
        return value in {"Asia/Jakarta", "America/New_York", "Europe/London"}
    try:
        ZoneInfo(value)
        return True
    except Exception:
        return False


def _force_valid_tz(query: Dict[str, Any]) -> None:
    # `tz` names a zone the server knows; the spec says so and cannot list them, since the
    # list follows the runtime's ICU (ADR-0107, #371). Python's zone list is not Node's, so
    # a zone only Node knows is rewritten too; that costs a case, never a false failure.
    tz = query.get("tz")
    if tz is None:
        return
    if not isinstance(tz, str) or not _is_valid_tz(tz):
        query["tz"] = "UTC"
# example-domain:end


def _sanitize_filter(query: Dict[str, Any]) -> None:
    if "filter" in query and not isinstance(query["filter"], dict):
        query.pop("filter", None)
    if isinstance(query.get("filter"), dict) and not query["filter"]:
        query.pop("filter", None)


def _set_case_body(case, body: Dict[str, Any]) -> None:
    operation_body = getattr(case, "operation", None)
    if operation_body is None or not hasattr(operation_body, "body"):
        return
    alternatives = list(operation_body.body)
    if not alternatives:
        return
    case.body = body
    media_type = getattr(case, "media_type", None)
    if not media_type or all(alt.media_type != media_type for alt in alternatives):
        case.media_type = alternatives[0].media_type


def _is_positive_case(case) -> bool:
    if FORCED_MODE == "positive":
        return True
    if FORCED_MODE == "negative":
        return False

    meta = getattr(case, "meta", None)
    generation = getattr(meta, "generation", None)
    mode = getattr(generation, "mode", None)
    if mode is None:
        return True

    # Schemathesis versions expose this field in different shapes:
    # - Enum-like object with `is_positive`
    # - Enum/string-like value
    # Keep detection resilient so positive-only runs still get seed normalization.
    is_positive = getattr(mode, "is_positive", None)
    if is_positive is not None:
        return bool(is_positive)

    raw_mode = mode
    if hasattr(mode, "value"):
        raw_mode = getattr(mode, "value")
    mode_text = str(raw_mode).strip().lower()
    if "positive" in mode_text:
        return True
    if "negative" in mode_text:
        return False

    return mode == GenerationMode.POSITIVE


@schemathesis.hook("before_call")
def inject_seeded_ids(context, case, kwargs) -> None:  # kwargs unused but required by hook spec
    is_positive = _is_positive_case(case)
    method = getattr(case, "method", "GET").upper()
    _debug_case_path(case, method, is_positive)

    case.headers = _sanitize_headers(case.headers)
    if not is_positive:
        if _is_path(case, "/auth/register"):
            raise SkipTest("Skip negative register cases (false positives).")

    if is_positive and method == "POST" and _is_path(case, "/auth/login"):
        body = case.body if isinstance(case.body, dict) else {}
        if PRIMARY_USER_EMAIL and PRIMARY_USER_PASSWORD:
            body["email"] = PRIMARY_USER_EMAIL
            body["password"] = PRIMARY_USER_PASSWORD
        _set_case_body(case, body)
    if is_positive and method == "PUT" and _is_path(case, "/auth/profile"):
        body = case.body if isinstance(case.body, dict) else {}
        username = PRIMARY_USER.get("username")
        if isinstance(username, str) and username:
            body["username"] = username
        body["isPublicProfile"] = bool(PRIMARY_USER.get("isPublicProfile", True))
        # Data, not a rule: the contract user keeps its own name and visibility, which
        # later cases rely on. The spec forbids `password` and `email` itself (#371).
        _set_case_body(case, body)

    # Keep generated negative cases intact so Schemathesis can assert rejection paths.
    if not is_positive:
        query = _ensure_mapping(case.query)
        query.pop("", None)
        _sanitize_filter(query)
        case.query = query
        return

    _use_a_person(case)

    # example-domain:start
    # Metrics CRUD
    if _is_path(case, "/metrics/{id}"):
        override_id = PRIMARY_METRIC_ID
        if method == "DELETE":
            if CREATED_METRIC_IDS:
                override_id = CREATED_METRIC_IDS.pop(0)
            else:
                override_id = _pop_deletable(DELETABLE_METRIC_IDS, "metric")
        elif method in ("PUT", "PATCH"):
            # One not deleted yet: a 404 is in the spec, so it would pass untested.
            override_id = next(reversed(CREATED_METRIC_IDS), PRIMARY_METRIC_ID)
        case.path_parameters = _update(case.path_parameters, {"id": override_id})
        if method in ("PUT", "PATCH"):
            body = case.body if isinstance(case.body, dict) else {}
            if "categoryId" in body:
                category_id = body.get("categoryId")
                if category_id in (None, ""):
                    body.pop("categoryId", None)
                elif PRIMARY_CATEGORY_ID is not None:
                    body["categoryId"] = PRIMARY_CATEGORY_ID
            if "originalMetricId" in body:
                original_id = body.get("originalMetricId")
                if original_id in (None, ""):
                    body.pop("originalMetricId", None)
                elif PRIMARY_METRIC_ID is not None:
                    body["originalMetricId"] = PRIMARY_METRIC_ID
            if "name" in body:
                body["name"] = f"metric-{_unique_suffix()}"
            if not body:
                body["name"] = f"metric-{_unique_suffix()}"
            _set_case_body(case, body)

    if _is_path(case, "/metrics/{metricId}/trends"):
        case.path_parameters = _update(
            case.path_parameters, {"metricId": PRIMARY_METRIC_ID}
        )

    if _is_path(case, "/metric-categories/{id}"):
        category_id = PRIMARY_CATEGORY_ID
        if method == "DELETE":
            if CREATED_CATEGORY_IDS:
                category_id = CREATED_CATEGORY_IDS.pop(0)
            else:
                category_id = _pop_deletable(
                    DELETABLE_CATEGORY_IDS, "metric category"
                )
        case.path_parameters = _update(case.path_parameters, {"id": category_id})
        if method in ("PUT", "PATCH"):
            body = case.body if isinstance(case.body, dict) else {}
            body["name"] = f"category-{_unique_suffix()}"
            body.setdefault("color", "#10B981")
            body.setdefault("icon", "🧪")
            _set_case_body(case, body)
    # example-domain:end

    # Organization routes (fuzz-organization-routes kit)
    if _is_path(case, "/organizations/{id}/members"):
        case.path_parameters = _update(case.path_parameters, {"id": PRIMARY_ORG_ID})
    if _is_path(case, "/memberships/{id}"):
        if method == "DELETE":
            membership_id = _pop_deletable(DELETABLE_MEMBERSHIP_IDS, "membership")
        else:
            membership_id = PATCH_MEMBERSHIP_ID
            body = case.body if isinstance(case.body, dict) else {}
            if body.get("role") not in ("admin", "member"):
                body["role"] = "member"
            _set_case_body(case, body)
        case.path_parameters = _update(case.path_parameters, {"id": membership_id})
    if method == "DELETE" and _is_path(case, "/invites/{id}"):
        case.path_parameters = _update(
            case.path_parameters, {"id": _pop_deletable(DELETABLE_INVITE_IDS, "invite")}
        )
    if method == "GET" and _is_path(case, "/organizations/{id}/invites"):
        case.path_parameters = _update(case.path_parameters, {"id": PRIMARY_ORG_ID})
    if method == "POST" and _is_path(case, "/organizations/{id}/invites"):
        case.path_parameters = _update(case.path_parameters, {"id": PRIMARY_ORG_ID})
        body = case.body if isinstance(case.body, dict) else {}
        # A unique address per case: a repeat is (correctly) a 409 pending-invite conflict.
        body["email"] = f"invitee-{_unique_suffix()}@example.com"
        if body.get("role") not in ("admin", "member"):
            body["role"] = "member"
        _set_case_body(case, body)

    # example-domain:start
    # Analytics visualizations per metric
    if _is_path(case, "/analytics/metrics/{metricId}"):
        case.path_parameters = _update(
            case.path_parameters, {"metricId": PRIMARY_METRIC_ID}
        )

    # Metric Settings endpoints with {id} + query metricId
    if _is_path(case, "/metric-settings/{id}"):
        settings_id = PRIMARY_SETTINGS_ID
        if method == "DELETE":
            if CREATED_SETTINGS_IDS:
                settings_id = CREATED_SETTINGS_IDS.pop(0)
            else:
                settings_id = _pop_deletable(
                    DELETABLE_SETTINGS_IDS, "metric settings"
                )
        case.path_parameters = _update(case.path_parameters, {"id": settings_id})

    # Only a goal that is on can be marked, which the spec can state only in prose (ADR-0107,
    # ADR-0159). An update may turn the primary settings' goal off, so this row is marked and
    # nothing else touches it. `metric-settings.test.ts` covers the refusal.
    if _is_path(case, "/metric-settings/{id}/achieve"):
        case.path_parameters = _update(case.path_parameters, {"id": GOAL_SETTINGS_ID})

    if (
        PRIMARY_SETTINGS_ID is not None
        and _is_path(case, "/metric-settings/{id}/display")
    ):
        case.path_parameters = _update(case.path_parameters, {"id": PRIMARY_SETTINGS_ID})
        if method in ("PATCH", "PUT"):
            body = case.body if isinstance(case.body, dict) else {}
            # The spec refuses an empty object (`minProperties: 1`), but Schemathesis
            # 4.4.4's coverage phase sends `{}` anyway and calls it schema-compliant: a
            # generator gap, not a spec gap (#371).
            display = body.get("displayOptions")
            if not isinstance(display, dict) or not display:
                body["displayOptions"] = {"showOnDashboard": True}
            _set_case_body(case, body)

    # Metric Logs endpoints
    if _is_path(case, "/metric-logs/{id}"):
        log_id = PRIMARY_LOG_ID
        if method == "DELETE":
            if CREATED_LOG_IDS:
                log_id = CREATED_LOG_IDS.pop(0)
            else:
                log_id = _pop_deletable(DELETABLE_LOG_IDS, "metric log")
        case.path_parameters = _update(case.path_parameters, {"id": log_id})
        # As the settings below: an update takes only the log's own metric (ADR-0138).
        if method == "PUT" and isinstance(case.body, dict) and "metricId" in case.body:
            _set_case_body(case, {**case.body, "metricId": PRIMARY_METRIC_ID})

    # Ensure POST bodies reference seeded metric IDs when applicable
    if method == "POST" and _is_path(case, "/metric-logs"):
        body = case.body if isinstance(case.body, dict) else {}
        if PRIMARY_METRIC_ID is not None:
            body["metricId"] = PRIMARY_METRIC_ID
        if body.get("type") not in ("manual", "automatic"):
            body["type"] = "manual"
        log_value = body.get("logValue")
        if (
            not isinstance(log_value, (int, float))
            or log_value < 0
            or log_value > MAX_LOG_VALUE
        ):
            body["logValue"] = 1
        body["loggedAt"] = _next_logged_at()
        _set_case_body(case, body)

    if method == "POST" and _is_path(case, "/metric-settings"):
        metric_id = _next_settings_metric_id()
        if not metric_id:
            _out_of_seeded("metric left without settings")
        USED_SETTINGS_METRIC_IDS.add(metric_id)
        # Data: a metric that has no settings yet, since a second create is a 409.
        body = dict(case.body) if isinstance(case.body, dict) else {}
        body["metricId"] = metric_id
        _order_settings_dates(body)
        _set_case_body(case, body)

    if method in ("PUT", "PATCH") and _is_path(case, "/metric-settings/{id}"):
        body = case.body if isinstance(case.body, dict) else {}
        # Only the settings' own metric is taken, which the spec can state only in prose
        # (ADR-0107, ADR-0138). `requests-match-the-spec.test.ts` covers another one.
        if "metricId" in body:
            body["metricId"] = PRIMARY_METRIC_ID
        _order_settings_dates(body)
        _pair_settings_flags(body)
        _set_case_body(case, body)
    # example-domain:end

    # Ensure creates use unique identifiers to avoid conflict 409s.
    if method == "POST" and _is_path(case, "/auth/register"):
        body = case.body if isinstance(case.body, dict) else {}
        suffix = _unique_suffix()
        body["username"] = f"schemathesis_{suffix}"
        body["email"] = f"schemathesis_{suffix}@example.com"
        password = _password_within_72_bytes(body.get("password"))
        body["password"] = password
        body["passwordConfirmation"] = password
        body["isPublicProfile"] = True
        _set_case_body(case, body)

    # example-domain:start
    if method == "POST" and _is_path(case, "/metric-categories"):
        body = case.body if isinstance(case.body, dict) else {}
        suffix = _unique_suffix()
        body["name"] = f"category-{suffix}"
        body.setdefault("color", "#10B981")
        body.setdefault("icon", "🧪")
        _set_case_body(case, body)

    if method == "POST" and _is_path(case, "/metrics"):
        body = case.body if isinstance(case.body, dict) else {}
        suffix = _unique_suffix()
        body["name"] = f"metric-{suffix}"
        if "categoryId" in body:
            category_id = body.get("categoryId")
            if category_id in (None, ""):
                body.pop("categoryId", None)
            elif PRIMARY_CATEGORY_ID is not None:
                body["categoryId"] = PRIMARY_CATEGORY_ID
        if "originalMetricId" in body:
            original_id = body.get("originalMetricId")
            if original_id in (None, ""):
                body.pop("originalMetricId", None)
            elif PRIMARY_METRIC_ID is not None:
                body["originalMetricId"] = PRIMARY_METRIC_ID
        _set_case_body(case, body)
    # example-domain:end


# Each list pages by an opaque cursor: `after` must be a nextCursor this API issued, and any
# other value is answered 400 by design, so a generated one would read as a refused
# schema-compliant request. A positive case drops it rather than the gate excusing every 400
# on these operations, which would hide a wrong 400 on `limit` (#315, #317, ADR-0104, ADR-0112).
CURSOR_LISTS = (
    "/organizations",
    "/organizations/{id}/members",
    "/organizations/{id}/invites",
    # example-domain:start
    "/metrics",
    "/metric-logs",
    "/metric-categories",
    "/metric-settings",
    # example-domain:end
)


def _fit_query(query: Dict[str, Any], method: str, route: str) -> None:
    query.pop("", None)
    _sanitize_filter(query)
    if method != "GET":
        return
    if route in CURSOR_LISTS:
        query.pop("after", None)
    # example-domain:start
    if route in ("/analytics/dashboard", "/analytics/metrics/{metricId}"):
        _normalize_range(query)
        _normalize_last(query)
        _force_valid_tz(query)
    if route in ("/metric-logs", "/metric-settings"):
        query["filter[metricId]"] = PRIMARY_METRIC_ID
    if route in ("/metric-logs/{id}", "/metric-logs/stats"):
        query["metricId"] = PRIMARY_METRIC_ID
    # example-domain:end


@schemathesis.hook("before_call")
def change_in_place(context, case, kwargs) -> None:
    """The query and the cookies, which cannot be assigned like the rest.

    After an assignment the tool checks the request against the spec again. It has already
    written the query as text by then (`"true"`, `filter[metricId]`), which the spec does not
    allow, so it would take the request for an invalid one and let any refusal pass (#543).

    So this comes after `inject_seeded_ids`: reading `meta` has the tool check the request, and
    nothing may be assigned after it. `require_a_judged_answer` fails the run if this stops
    working.
    """
    _ = case.meta
    if _is_positive_case(case) and isinstance(case.query, dict):
        _fit_query(case.query, case.method.upper(), _normalize_path(case.operation.path))

    # The tool keeps the cookie of each answer and sends it first on that route's next request:
    # every refresh after the first would renew the first person's session, and one without a
    # cookie would have one. A `Cookie` header wins over what it kept (#248).
    if not len(case.operation.cookies):
        return
    cookie = "; ".join(f"{name}={value}" for name, value in (case.cookies or {}).items())
    if HEADER_VALUE_RE.match(cookie):
        case.headers["Cookie"] = cookie


# The tool itself makes some bodies here that break the spec. A refusal of those is right, so
# only their body goes unjudged.
BODIES_THE_TOOL_GETS_WRONG = (
    # example-domain:start
    # It does not follow the `if` rules on the dates (ADR-0107).
    "PUT /metric-settings/{id}",
    # example-domain:end
)


@schemathesis.hook("after_call")
def require_a_judged_answer(context, case, response) -> None:
    """The tool lets any refusal of a request it holds for invalid pass, and a value a hook set
    can make it one. That would hide a wrong 400, so it fails the run (#248, #543).
    """
    if FORCED_MODE != "positive" or case.meta is None:
        return
    parts = [
        location.value
        for location, part in case.meta.components.items()
        if not part.mode.is_positive
    ]
    if case.operation.label in BODIES_THE_TOOL_GETS_WRONG and parts == ["body"]:
        return
    if parts or not case.meta.generation.mode.is_positive:
        raise RuntimeError(
            f"The {' and '.join(parts) or 'request'} of {case.operation.label} is not one the "
            "spec allows, so no refusal of it would count."
        )


# example-domain:start
@schemathesis.hook("after_call")
def capture_created_metric(context, case, response) -> None:
    if getattr(case, "method", "GET").upper() != "POST":
        return
    if not _is_path(case, "/metrics"):
        return
    if response.status_code not in (200, 201):
        return
    try:
        payload = response.json()
    except Exception:
        return
    metric_id = payload.get("data", {}).get("id")
    if isinstance(metric_id, str) and metric_id:
        CREATED_METRIC_IDS.append(metric_id)


@schemathesis.hook("after_call")
def capture_created_metric_log(context, case, response) -> None:
    if getattr(case, "method", "GET").upper() != "POST":
        return
    if not _is_path(case, "/metric-logs"):
        return
    if response.status_code not in (200, 201):
        return
    try:
        payload = response.json()
    except Exception:
        return
    log_id = payload.get("data", {}).get("id")
    if isinstance(log_id, str) and log_id:
        CREATED_LOG_IDS.append(log_id)


@schemathesis.hook("after_call")
def capture_created_metric_category(context, case, response) -> None:
    if getattr(case, "method", "GET").upper() != "POST":
        return
    if not _is_path(case, "/metric-categories"):
        return
    if response.status_code not in (200, 201):
        return
    try:
        payload = response.json()
    except Exception:
        return
    category_id = payload.get("data", {}).get("id")
    if isinstance(category_id, str) and category_id:
        CREATED_CATEGORY_IDS.append(category_id)


@schemathesis.hook("after_call")
def capture_created_metric_settings(context, case, response) -> None:
    if getattr(case, "method", "GET").upper() != "POST":
        return
    if not _is_path(case, "/metric-settings"):
        return
    if response.status_code not in (200, 201):
        return
    try:
        payload = response.json()
    except Exception:
        return
    settings_id = payload.get("data", {}).get("id")
    if isinstance(settings_id, str) and settings_id:
        CREATED_SETTINGS_IDS.append(settings_id)
# example-domain:end
