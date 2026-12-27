"""Cloud account session, Fernet-encrypted token vault, silent refresh, sync, and LLM proxy."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx

from ..config import DEFAULT_CLOUD_BASE_URL, ConfigStore, atomic_write_private
from ..errors import ApiError, BadRequest
from ..security import get_vault, redact_text

LOGGER = logging.getLogger("jarvis.desktop.cloud")

CLOUD_SESSION_FILENAME = "cloud_session.json"
CLOUD_MODELS_CACHE_FILENAME = "cloud_models_cache.json"

# Only explicit server-side session revocation/invalidation should clear local auth state.
_FATAL_REFRESH_ERROR_CODES = frozenset(
    {
        "invalid_refresh_token",
        "refresh_token_expired",
        "token_revoked",
        "user_banned",
        "user_not_found",
    }
)


class CloudInsufficientCreditsError(ApiError):
    def __init__(
        self,
        message: str = "当前积分不足，请充值兑换码或切换为本地自带 API Key",
    ) -> None:
        super().__init__(402, "insufficient_credits", message)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _platform_tag() -> str:
    if sys.platform == "win32":
        return "windows"
    if sys.platform == "darwin":
        return "macos"
    return "linux"


class CloudAccountService:
    """Manages Jarvis Cloud authentication, encrypted tokens, quota, sync, and chat forwarding."""

    def __init__(self, store: ConfigStore, *, transport: Any = None) -> None:
        self.store = store
        self._transport = transport
        self._lock = threading.RLock()
        self._refresh_lock = threading.Lock()
        self._refresh_cond = threading.Condition(self._refresh_lock)
        self._refresh_in_flight = False
        self._token_generation = 0
        self._last_refresh_error: Optional[Exception] = None
        self._retry_backoff_base = 0.4
        self._session: Dict[str, Any] = self._load_session()
        self._models_cache: Dict[str, Any] = self._load_models_cache()

    @property
    def session_path(self) -> Path:
        return self.store.home / CLOUD_SESSION_FILENAME

    @property
    def models_cache_path(self) -> Path:
        return self.store.home / CLOUD_MODELS_CACHE_FILENAME

    @property
    def base_url(self) -> str:
        url = (self.store.config.cloud_base_url or DEFAULT_CLOUD_BASE_URL).strip().rstrip("/")
        return url or DEFAULT_CLOUD_BASE_URL

    @property
    def device_fingerprint(self) -> str:
        node_id = self.store.config.node_id or "jarvis-desktop"
        return hashlib.sha256(f"jarvis-desktop:{node_id}".encode("utf-8")).hexdigest()[:32]

    # ------------------------------------------------------------------ persistence
    def _load_session(self) -> Dict[str, Any]:
        if not self.session_path.is_file():
            return {}
        try:
            raw = json.loads(self.session_path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, dict) else {}
        except Exception:
            return {}

    def _save_session(self, data: Dict[str, Any]) -> None:
        self._session = dict(data)
        atomic_write_private(
            self.session_path,
            json.dumps(self._session, indent=2, ensure_ascii=False) + "\n",
        )

    def _clear_session(self) -> None:
        with self._lock:
            self._save_session({})
            self._token_generation += 1

    def _load_models_cache(self) -> Dict[str, Any]:
        if not self.models_cache_path.is_file():
            return {}
        try:
            raw = json.loads(self.models_cache_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("models"), list):
                return raw
        except Exception:
            pass
        return {}

    def _save_models_cache(self, base_url: str, models: List[Dict[str, Any]]) -> None:
        payload = {
            "base_url": base_url,
            "models": list(models),
            "updated_at": _now_iso(),
        }
        with self._lock:
            self._models_cache = payload
            atomic_write_private(
                self.models_cache_path,
                json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
            )

    def _encrypt(self, plaintext: str) -> str:
        return get_vault(self.store.home).encrypt(plaintext)

    def _decrypt(self, blob: Optional[str]) -> str:
        if not blob:
            return ""
        return get_vault(self.store.home).decrypt(blob) or ""

    def _store_auth_payload(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        access_token = str(payload.get("access_token") or "")
        refresh_token = str(payload.get("refresh_token") or "")
        expires_in = int(payload.get("expires_in") or 7200)
        user = payload.get("user") if isinstance(payload.get("user"), dict) else {}
        with self._lock:
            prev = dict(self._session)
            next_refresh_enc = (
                self._encrypt(refresh_token)
                if refresh_token
                else str(prev.get("refresh_token_enc") or "")
            )
            next_session = {
                "access_token_enc": self._encrypt(access_token) if access_token else "",
                "refresh_token_enc": next_refresh_enc,
                "access_expires_at": int(time.time()) + expires_in,
                "user_id": str(user.get("user_id") or prev.get("user_id") or ""),
                "email": str(user.get("email") or prev.get("email") or ""),
                "nickname": str(user.get("nickname") or prev.get("nickname") or ""),
                "membership_tier": str(user.get("membership_tier") or prev.get("membership_tier") or "member"),
                "membership_tier_label": str(
                    user.get("membership_tier_label") or prev.get("membership_tier_label") or "普通会员"
                ),
                "can_access_admin": bool(user.get("can_access_admin", prev.get("can_access_admin", False))),
                "admin_role": str(user.get("admin_role") or prev.get("admin_role") or "none"),
                "balance_credits": float(user.get("balance_credits") or 0.0),
                "total_used_credits": float(user.get("total_used_credits") or 0.0),
                "signup_bonus_claimed": bool(user.get("signup_bonus_claimed", False)),
                "last_sync_at": prev.get("last_sync_at"),
                "sync_seq": int(prev.get("sync_seq") or 0),
            }
            self._save_session(next_session)
            self._token_generation += 1
            return next_session

    def is_logged_in(self) -> bool:
        with self._lock:
            return bool(self._session.get("access_token_enc") and self._session.get("refresh_token_enc"))

    # ------------------------------------------------------------------ http helpers
    def _client(self, timeout: float = 20.0) -> httpx.Client:
        kwargs: Dict[str, Any] = {"timeout": timeout}
        if self._transport is not None:
            kwargs["transport"] = self._transport
        return httpx.Client(**kwargs)

    def _async_client(self, timeout: float = 90.0) -> httpx.AsyncClient:
        kwargs: Dict[str, Any] = {"timeout": timeout}
        if self._transport is not None:
            kwargs["transport"] = self._transport
        return httpx.AsyncClient(**kwargs)

    @staticmethod
    def _raise_from_response(resp: httpx.Response) -> None:
        code = f"http_{resp.status_code}"
        message = f"云端请求失败（HTTP {resp.status_code}）"
        try:
            data = resp.json()
            if isinstance(data, dict):
                err = data.get("error")
                if isinstance(err, dict):
                    code = str(err.get("code") or code)
                    if err.get("message"):
                        message = str(err["message"])
                elif data.get("message"):
                    message = str(data["message"])
                elif isinstance(data.get("detail"), str) and data["detail"].strip():
                    message = data["detail"].strip()
        except Exception:
            raw_text = (resp.text or "").strip()
            if raw_text and not raw_text.startswith("<"):
                message = raw_text[:200]
        if resp.status_code == 402 or code == "insufficient_credits":
            raise CloudInsufficientCreditsError(message)
        raise ApiError(resp.status_code, code, redact_text(message))

    @staticmethod
    def _extract_error_code(resp: httpx.Response) -> str:
        try:
            data = resp.json()
            if isinstance(data, dict):
                err = data.get("error")
                if isinstance(err, dict) and err.get("code"):
                    return str(err["code"])
                if data.get("code"):
                    return str(data["code"])
        except Exception:
            pass
        return f"http_{resp.status_code}"

    def get_valid_access_token(
        self,
        *,
        force_refresh: bool = False,
        failed_token: Optional[str] = None,
    ) -> str:
        """Return a valid access token using single-flight refresh coordination."""
        return self._ensure_access_token(force_refresh=force_refresh, failed_token=failed_token)

    def _ensure_access_token(
        self,
        *,
        force_refresh: bool = False,
        failed_token: Optional[str] = None,
    ) -> str:
        with self._lock:
            if not self.is_logged_in():
                raise ApiError(401, "cloud_not_logged_in", "请先登录 Jarvis 云端账号")
            current_token = self._decrypt(self._session.get("access_token_enc"))
            exp = int(self._session.get("access_expires_at") or 0)
            now = int(time.time())
            if not force_refresh and exp - now > 60 and current_token:
                return current_token
            if force_refresh and failed_token and current_token and current_token != failed_token and exp - now > 60:
                return current_token
            seen_generation = self._token_generation

        with self._refresh_cond:
            while self._refresh_in_flight:
                self._refresh_cond.wait(timeout=30.0)
                with self._lock:
                    if not self.is_logged_in():
                        raise ApiError(401, "cloud_reauth_required", "云端登录已过期，请重新登录")
                    latest_token = self._decrypt(self._session.get("access_token_enc"))
                    if self._token_generation != seen_generation and latest_token:
                        return latest_token
                if self._last_refresh_error is not None:
                    raise self._last_refresh_error

            # Double-check after acquiring coordinator lock in case another thread just refreshed.
            with self._lock:
                if not self.is_logged_in():
                    raise ApiError(401, "cloud_not_logged_in", "请先登录 Jarvis 云端账号")
                latest_token = self._decrypt(self._session.get("access_token_enc"))
                latest_exp = int(self._session.get("access_expires_at") or 0)
                now = int(time.time())
                if self._token_generation != seen_generation and latest_token:
                    return latest_token
                if not force_refresh and latest_exp - now > 60 and latest_token:
                    return latest_token
                if force_refresh and failed_token and latest_token and latest_token != failed_token and latest_exp - now > 60:
                    return latest_token
                refresh_token = self._decrypt(self._session.get("refresh_token_enc"))
                base_url = self.base_url

            if not refresh_token:
                self._clear_session()
                raise ApiError(401, "cloud_reauth_required", "云端登录已过期，请重新登录")

            self._refresh_in_flight = True
            self._last_refresh_error = None

        try:
            new_token = self._perform_refresh_http(base_url, refresh_token)
            return new_token
        except Exception as exc:
            with self._refresh_cond:
                self._last_refresh_error = exc
            raise
        finally:
            with self._refresh_cond:
                self._refresh_in_flight = False
                self._refresh_cond.notify_all()

    def _perform_refresh_http(self, base_url: str, refresh_token: str) -> str:
        max_attempts = 3
        last_exc: Optional[Exception] = None

        for attempt in range(max_attempts):
            try:
                with self._client(timeout=18.0) as client:
                    resp = client.post(
                        f"{base_url}/v1/auth/refresh",
                        json={
                            "refresh_token": refresh_token,
                            "device_fingerprint": self.device_fingerprint,
                        },
                    )
            except Exception as exc:
                LOGGER.warning(
                    "cloud refresh network error (attempt=%d/%d): %s",
                    attempt + 1,
                    max_attempts,
                    redact_text(str(exc)),
                )
                last_exc = ApiError(
                    502,
                    "cloud_unreachable",
                    f"无法连接云端服务：{redact_text(str(exc))}",
                )
                if attempt + 1 < max_attempts:
                    time.sleep(self._retry_backoff_base * (2**attempt))
                    continue
                raise last_exc from exc

            if resp.status_code in (401, 403):
                err_code = self._extract_error_code(resp)
                if err_code in _FATAL_REFRESH_ERROR_CODES:
                    LOGGER.warning(
                        "cloud refresh fatal auth error; clearing local session (status=%d, code=%s)",
                        resp.status_code,
                        err_code,
                    )
                    self._clear_session()
                    raise ApiError(401, "cloud_reauth_required", "云端登录已过期，请重新登录")
                LOGGER.warning(
                    "cloud refresh non-fatal %d (%s); keeping local session intact",
                    resp.status_code,
                    err_code,
                )
                # Non-fatal 401/403 (e.g., transient gateway/WAF block without fatal error code):
                # keep local session intact and surface error without logging user out.
                self._raise_from_response(resp)

            if resp.status_code == 429 or resp.status_code >= 500:
                LOGGER.warning(
                    "cloud refresh transient HTTP %d (attempt=%d/%d); keeping local session",
                    resp.status_code,
                    attempt + 1,
                    max_attempts,
                )
                if attempt + 1 < max_attempts:
                    time.sleep(self._retry_backoff_base * (2**attempt))
                    continue
                self._raise_from_response(resp)

            if resp.status_code >= 400:
                self._raise_from_response(resp)

            data = resp.json()
            self._store_auth_payload(data)
            return str(data.get("access_token") or "")

        if last_exc is not None:
            raise last_exc
        raise ApiError(502, "cloud_unreachable", "无法连接云端服务")

    def _authed_request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        params: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        token = self._ensure_access_token()
        url = f"{self.base_url}{path}"
        for attempt in range(2):
            try:
                with self._client() as client:
                    resp = client.request(
                        method,
                        url,
                        headers={"Authorization": f"Bearer {token}"},
                        json=json_body,
                        params=params,
                    )
            except Exception as exc:
                raise ApiError(502, "cloud_unreachable", f"无法连接云端服务：{redact_text(str(exc))}") from exc

            if resp.status_code == 401 and attempt == 0:
                token = self._ensure_access_token(force_refresh=True, failed_token=token)
                continue
            if resp.status_code >= 400:
                self._raise_from_response(resp)
            return resp.json()
        raise ApiError(401, "cloud_reauth_required", "云端登录已过期，请重新登录")

    # ------------------------------------------------------------------ public API
    def status(self) -> Dict[str, Any]:
        connected = False
        try:
            with self._client(timeout=3.0) as client:
                r = client.get(f"{self.base_url}/healthz")
                connected = r.status_code == 200
        except Exception:
            connected = False

        with self._lock:
            logged_in = self.is_logged_in()
            return {
                "logged_in": logged_in,
                "connected": connected,
                "cloud_base_url": self.base_url,
                "user_id": self._session.get("user_id") if logged_in else None,
                "email": self._session.get("email") if logged_in else None,
                "nickname": self._session.get("nickname") if logged_in else None,
                "membership_tier": self._session.get("membership_tier", "member") if logged_in else "member",
                "membership_tier_label": (
                    self._session.get("membership_tier_label", "普通会员") if logged_in else "普通会员"
                ),
                "can_access_admin": bool(self._session.get("can_access_admin", False)) if logged_in else False,
                "admin_role": self._session.get("admin_role", "none") if logged_in else "none",
                "balance_credits": float(self._session.get("balance_credits") or 0.0) if logged_in else 0.0,
                "total_used_credits": float(self._session.get("total_used_credits") or 0.0) if logged_in else 0.0,
                "signup_bonus_claimed": bool(self._session.get("signup_bonus_claimed", False)) if logged_in else False,
                "last_sync_at": self._session.get("last_sync_at") if logged_in else None,
            }

    def update_config(self, cloud_base_url: str) -> Dict[str, Any]:
        clean = str(cloud_base_url or "").strip().rstrip("/")
        if not clean.startswith(("http://", "https://")):
            raise BadRequest("invalid_url", "云端地址必须以 http:// 或 https:// 开头")
        prev_url = self.base_url
        self.store.update({"cloud_base_url": clean})
        if clean != prev_url:
            with self._lock:
                self._models_cache = {}
        return self.status()

    def send_otp(self, email: str, purpose: str = "register") -> Dict[str, Any]:
        try:
            with self._client() as client:
                resp = client.post(
                    f"{self.base_url}/v1/auth/send-otp",
                    json={"email": email, "purpose": purpose},
                )
        except Exception as exc:
            raise ApiError(502, "cloud_unreachable", f"无法连接云端服务：{redact_text(str(exc))}") from exc
        if resp.status_code >= 400:
            self._raise_from_response(resp)
        return resp.json()

    def register(
        self, *, email: str, otp_code: str, password: str, nickname: str = ""
    ) -> Dict[str, Any]:
        try:
            with self._client() as client:
                resp = client.post(
                    f"{self.base_url}/v1/auth/register",
                    json={
                        "email": email,
                        "otp_code": otp_code,
                        "password": password,
                        "nickname": nickname,
                        "device_fingerprint": self.device_fingerprint,
                        "platform": _platform_tag(),
                    },
                )
        except Exception as exc:
            raise ApiError(502, "cloud_unreachable", f"无法连接云端服务：{redact_text(str(exc))}") from exc
        if resp.status_code >= 400:
            self._raise_from_response(resp)
        data = resp.json()
        self._store_auth_payload(data)
        return {
            "logged_in": True,
            "bonus_granted": bool(data.get("bonus_granted", False)),
            "bonus_credits": float(data.get("bonus_credits") or 0.0),
            "message": str(data.get("message") or "注册成功"),
            "status": self.status(),
        }

    def login(
        self,
        *,
        email: str,
        password: Optional[str] = None,
        otp_code: Optional[str] = None,
    ) -> Dict[str, Any]:
        try:
            with self._client() as client:
                resp = client.post(
                    f"{self.base_url}/v1/auth/login",
                    json={
                        "email": email,
                        "password": password,
                        "otp_code": otp_code,
                        "device_fingerprint": self.device_fingerprint,
                        "platform": _platform_tag(),
                    },
                )
        except Exception as exc:
            raise ApiError(502, "cloud_unreachable", f"无法连接云端服务：{redact_text(str(exc))}") from exc
        if resp.status_code >= 400:
            self._raise_from_response(resp)
        data = resp.json()
        self._store_auth_payload(data)
        return {"logged_in": True, "status": self.status()}

    def logout(self) -> Dict[str, Any]:
        with self._lock:
            refresh_token = self._decrypt(self._session.get("refresh_token_enc"))
        if refresh_token:
            try:
                with self._client(timeout=5.0) as client:
                    client.post(
                        f"{self.base_url}/v1/auth/logout",
                        json={"refresh_token": refresh_token},
                    )
            except Exception:
                pass
        self._clear_session()
        return {"logged_out": True}

    def delete_account(
        self, *, password: Optional[str] = None, otp_code: Optional[str] = None
    ) -> Dict[str, Any]:
        res = self._authed_request(
            "DELETE",
            "/v1/auth/account",
            json_body={"password": password, "otp_code": otp_code},
        )
        self._clear_session()
        return res

    def get_quota(self) -> Dict[str, Any]:
        data = self._authed_request("GET", "/v1/me/quota")
        with self._lock:
            if self.is_logged_in():
                updated = dict(self._session)
                updated["balance_credits"] = float(data.get("balance_credits") or 0.0)
                updated["total_used_credits"] = float(data.get("total_used_credits") or 0.0)
                updated["nickname"] = str(data.get("nickname") or updated.get("nickname") or "")
                updated["membership_tier"] = str(
                    data.get("membership_tier") or updated.get("membership_tier") or "member"
                )
                updated["membership_tier_label"] = str(
                    data.get("membership_tier_label") or updated.get("membership_tier_label") or "普通会员"
                )
                updated["can_access_admin"] = bool(data.get("can_access_admin", False))
                updated["admin_role"] = str(data.get("admin_role") or "none")
                updated["signup_bonus_claimed"] = bool(data.get("signup_bonus_claimed", False))
                self._save_session(updated)
        return data

    def refresh_quota_safe(self) -> Optional[float]:
        if not self.is_logged_in():
            return None
        try:
            q = self.get_quota()
            return float(q.get("balance_credits") or 0.0)
        except Exception:
            return None

    def get_ledger(self, *, limit: int = 30, offset: int = 0) -> Dict[str, Any]:
        return self._authed_request(
            "GET", "/v1/me/ledger", params={"limit": limit, "offset": offset}
        )

    def redeem(self, code: str) -> Dict[str, Any]:
        res = self._authed_request("POST", "/v1/me/redeem", json_body={"code": code})
        with self._lock:
            if self.is_logged_in() and "balance_credits" in res:
                updated = dict(self._session)
                updated["balance_credits"] = float(res["balance_credits"])
                self._save_session(updated)
        return res

    def list_models(self) -> Dict[str, Any]:
        current_base = self.base_url
        try:
            with self._client(timeout=12.0) as client:
                resp = client.get(f"{current_base}/v1/models")
            if resp.status_code == 200:
                data = resp.json()
                models = data.get("data")
                if isinstance(models, list):
                    self._save_models_cache(current_base, models)
                    return {"models": models, "reachable": True, "cached": False}
        except Exception:
            pass

        with self._lock:
            cached = self._models_cache if self._models_cache.get("base_url") == current_base else {}
            cached_models = cached.get("models") if isinstance(cached.get("models"), list) else []
        if cached_models:
            return {"models": list(cached_models), "reachable": False, "cached": True}
        return {"models": [], "reachable": False, "cached": False}

    def sync_now(self, local_preferences: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        cfg = self.store.config
        prefs = {
            "jai_default_model_id": cfg.jai_default_model_id,
            "jai_fast_model_id": cfg.jai_fast_model_id,
            "jai_web_search_mode": cfg.jai_web_search_mode,
            "jai_reasoning_effort": cfg.jai_reasoning_effort,
        }
        if isinstance(local_preferences, dict):
            for k, v in local_preferences.items():
                if k in ("theme", "jai_default_model_id", "jai_fast_model_id", "jai_web_search_mode", "jai_reasoning_effort"):
                    prefs[k] = v

        push_res = self._authed_request(
            "POST",
            "/v1/sync/push",
            json_body={
                "namespace": "preferences",
                "records": [{"record_key": "desktop_prefs", "payload": prefs}],
            },
        )
        with self._lock:
            since_seq = int(self._session.get("sync_seq") or 0)
        pull_res = self._authed_request(
            "GET",
            "/v1/sync/pull",
            params={"namespace": "preferences", "since_seq": since_seq},
        )
        now_iso = _now_iso()
        latest_seq = int(pull_res.get("latest_seq") or push_res.get("latest_seq") or since_seq)
        with self._lock:
            if self.is_logged_in():
                updated = dict(self._session)
                updated["last_sync_at"] = now_iso
                updated["sync_seq"] = latest_seq
                self._save_session(updated)
        return {
            "synced": True,
            "last_sync_at": now_iso,
            "latest_seq": latest_seq,
            "records": pull_res.get("records") or [],
        }

    # ------------------------------------------------------------------ LLM streaming
    async def stream_chat_completion(
        self,
        *,
        model_id: str,
        messages: List[Dict[str, Any]],
        temperature: float = 0.4,
    ) -> AsyncIterator[str]:
        """Forward chat completion to Jarvis Cloud and yield text delta chunks."""
        token = await asyncio.to_thread(self._ensure_access_token)
        url = f"{self.base_url}/v1/chat/completions"
        payload = {
            "model": model_id,
            "messages": messages,
            "temperature": temperature,
            "stream": True,
        }

        for attempt in range(2):
            async with self._async_client() as client:
                async with client.stream(
                    "POST",
                    url,
                    headers={"Authorization": f"Bearer {token}"},
                    json=payload,
                ) as resp:
                    if resp.status_code == 401 and attempt == 0:
                        token = await asyncio.to_thread(
                            self._ensure_access_token,
                            force_refresh=True,
                            failed_token=token,
                        )
                        continue
                    if resp.status_code >= 400:
                        raw_err = await resp.aread()
                        code = f"http_{resp.status_code}"
                        msg = f"云端模型调用失败（HTTP {resp.status_code}）"
                        try:
                            parsed = json.loads(raw_err.decode("utf-8", errors="ignore"))
                            err = parsed.get("error") if isinstance(parsed, dict) else None
                            if isinstance(err, dict):
                                code = str(err.get("code") or code)
                                msg = str(err.get("message") or msg)
                        except Exception:
                            pass
                        if resp.status_code == 402 or code == "insufficient_credits":
                            raise CloudInsufficientCreditsError(msg)
                        raise ApiError(resp.status_code, code, redact_text(msg))

                    async for line in resp.aiter_lines():
                        if not line or not line.startswith("data: "):
                            continue
                        raw = line[6:].strip()
                        if raw == "[DONE]":
                            return
                        try:
                            chunk = json.loads(raw)
                        except Exception:
                            continue
                        if isinstance(chunk, dict) and chunk.get("error"):
                            err = chunk["error"]
                            raise ApiError(502, str(err.get("code") or "cloud_error"), str(err.get("message") or "云端推理失败"))
                        for choice in chunk.get("choices") or []:
                            delta = (choice.get("delta") or {}).get("content")
                            if isinstance(delta, str) and delta:
                                yield delta
                    return
