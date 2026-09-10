#!/usr/bin/env python3
"""Sync DeepSeek model ids from the DeepSeek API into pi's models.json.

Adds ids that pi does not know yet (with sensible DeepSeek defaults), prunes
entries this script previously added once pi ships them natively or the API
retires them, and never fails a session start: expected errors are recorded
in the state file and the process exits 0.

Used by the `sessionStart` hook in ~/.pi/agent/hooks.json. Run with
--dry-run to print the planned diff without touching any file.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

API_URL = "https://api.deepseek.com/models"
STALE_AFTER_MS = 6 * 60 * 60 * 1000
HTTP_TIMEOUT_S = 8
LIST_MODELS_TIMEOUT_S = 10
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")

# Mirrors the metadata pi 0.85.1 ships for its built-in deepseek-v4 entries.
COMPAT = {
    "supportsStore": False,
    "supportsDeveloperRole": False,
    "maxTokensField": "max_tokens",
    "requiresReasoningContentOnAssistantMessages": True,
    "thinkingFormat": "deepseek",
}
THINKING_LEVEL_MAP = {
    "minimal": None,
    "low": None,
    "medium": None,
    "high": "high",
    "max": "max",
}


class SyncError(Exception):
    """Expected failure: log it, change nothing, exit 0."""


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------


def agent_dir() -> Path:
    override = os.environ.get("PI_CODING_AGENT_DIR")
    return Path(override).expanduser() if override else Path.home() / ".pi" / "agent"


def read_json(path: Path, *, required: bool = False, tolerate_invalid: bool = False):
    try:
        with path.open("r", encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError:
        if required:
            raise SyncError(f"missing file: {path}") from None
        return None
    except (OSError, json.JSONDecodeError) as exc:
        if tolerate_invalid:
            return None
        raise SyncError(f"cannot read {path}: {exc}") from None


def atomic_write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------


def deepseek_key(auth_path: Path) -> str:
    auth = read_json(auth_path, required=True)
    entry = auth.get("deepseek") if isinstance(auth, dict) else None
    if not isinstance(entry, dict):
        raise SyncError("auth.json has no deepseek credential")
    key = entry.get("key") or entry.get("access")
    if not isinstance(key, str) or not key:
        raise SyncError("deepseek credential has no key")
    return key


def _curl_config(key: str) -> str:
    def quote(value: str) -> str:
        return value.replace("\\", "\\\\").replace('"', '\\"')

    return (
        f'header = "Authorization: Bearer {quote(key)}"\n'
        'header = "Accept: application/json"\n'
        'user-agent = "pi-deepseek-model-sync"\n'
    )


def fetch_api_ids(key: str) -> tuple[list[str], list[str]]:
    # curl supplies TLS trust through the system store; Python builds that
    # lack CA certificates would otherwise fail on HTTPS. The key travels in
    # a stdin config, never in argv.
    try:
        result = subprocess.run(
            [
                "curl",
                "--silent",
                "--show-error",
                "--fail",
                "--max-time",
                str(HTTP_TIMEOUT_S),
                "--config",
                "-",
                API_URL,
            ],
            input=_curl_config(key),
            capture_output=True,
            text=True,
            timeout=HTTP_TIMEOUT_S + 4,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise SyncError(f"API request failed: {exc}") from None
    if result.returncode != 0:
        detail = result.stderr.strip() or f"curl exited with code {result.returncode}"
        raise SyncError(f"API request failed: {detail}")

    try:
        payload = json.loads(result.stdout)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise SyncError(f"API response is not JSON: {exc}") from None

    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, list):
        raise SyncError("unexpected API response shape")

    ids: list[str] = []
    skipped: list[str] = []
    for item in data:
        model_id = item.get("id") if isinstance(item, dict) else None
        if isinstance(model_id, str) and ID_RE.match(model_id):
            if model_id not in ids:
                ids.append(model_id)
        else:
            skipped.append(repr(model_id))
    return ids, skipped


def builtin_deepseek_ids() -> set[str]:
    pi_exe = shutil.which("pi")
    if pi_exe is None:
        fallback = Path.home() / ".bun" / "bin" / "pi"
        pi_exe = str(fallback) if os.access(fallback, os.X_OK) else None
    if pi_exe is None:
        raise SyncError("pi executable not found on PATH")

    try:
        result = subprocess.run(
            [pi_exe, "--list-models"],
            capture_output=True,
            text=True,
            timeout=LIST_MODELS_TIMEOUT_S,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise SyncError(f"pi --list-models failed: {exc}") from None
    if result.returncode != 0:
        raise SyncError(f"pi --list-models exited with code {result.returncode}")

    ids: set[str] = set()
    for line in result.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[0] == "deepseek":
            ids.add(parts[1])
    if not ids:
        # Without a reliable built-in list every API id would look new and
        # shadow curated pi entries. Refuse instead.
        raise SyncError("no deepseek models reported by pi; refusing to sync")
    return ids


# ---------------------------------------------------------------------------
# Merge
# ---------------------------------------------------------------------------


def entry_for(model_id: str) -> dict:
    tail = model_id[len("deepseek-"):] if model_id.startswith("deepseek-") else model_id
    name = "DeepSeek " + " ".join(part.title() for part in tail.split("-") if part)
    return {
        "id": model_id,
        "name": name,
        "reasoning": True,
        "input": ["text", "image"] if "vision" in model_id else ["text"],
        "contextWindow": 1000000,
        "maxTokens": 384000,
        "compat": dict(COMPAT),
        "thinkingLevelMap": dict(THINKING_LEVEL_MAP),
    }


def plan_sync(api_ids: list[str], builtin_ids: set[str], managed: set[str], models_json):
    """Return (to_add, to_prune, updated_models_json_or_None)."""
    if models_json is None:
        models: dict = {}
    elif isinstance(models_json, dict):
        models = models_json
    else:
        raise SyncError("models.json root is not an object")

    providers = models.get("providers")
    if providers is None:
        providers = models["providers"] = {}
    if not isinstance(providers, dict):
        raise SyncError("models.json providers is not an object")

    provider = providers.get("deepseek")
    if provider is None:
        provider = providers["deepseek"] = {}
    if not isinstance(provider, dict):
        raise SyncError("models.json deepseek provider is not an object")

    entries = provider.get("models")
    if entries is None:
        entries = []
    if not isinstance(entries, list):
        raise SyncError("models.json deepseek models is not a list")

    custom_ids = {entry.get("id") for entry in entries if isinstance(entry, dict)}
    api_set = set(api_ids)

    to_add = [mid for mid in api_ids if mid not in builtin_ids and mid not in custom_ids]
    # Only prune entries this script added. Hand-written deepseek entries are
    # never touched, even when the API no longer lists them.
    to_prune = {mid for mid in managed if mid in builtin_ids or mid not in api_set}

    if not to_add and not to_prune:
        return [], set(), None

    kept = [entry for entry in entries if not (isinstance(entry, dict) and entry.get("id") in to_prune)]
    provider["models"] = kept + [entry_for(mid) for mid in to_add]
    return to_add, to_prune, models


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def load_state(state_path: Path) -> dict:
    state = read_json(state_path, tolerate_invalid=True)
    return state if isinstance(state, dict) else {}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="print the planned diff; write nothing; ignore the freshness window",
    )
    args = parser.parse_args(argv)

    directory = agent_dir()
    models_path = directory / "models.json"
    state_path = directory / "var" / "deepseek-sync.json"
    now = int(time.time() * 1000)

    state = load_state(state_path)
    last_sync = state.get("lastSync")
    if not args.dry_run and isinstance(last_sync, int) and 0 <= now - last_sync < STALE_AFTER_MS:
        print(f"deepseek-model-sync: fresh (last sync {last_sync}); skipping")
        return 0

    try:
        api_ids, skipped = fetch_api_ids(deepseek_key(directory / "auth.json"))
        builtin_ids = builtin_deepseek_ids()
        managed = {mid for mid in state.get("managed", []) if isinstance(mid, str)}
        models_json = read_json(models_path)
        to_add, to_prune, updated = plan_sync(api_ids, builtin_ids, managed, models_json)

        for bad in skipped:
            print(f"deepseek-model-sync: skipped invalid API id {bad}")
        print(
            f"deepseek-model-sync: {len(api_ids)} API ids, "
            f"{len(builtin_ids)} built-in, +{len(to_add)} added, -{len(to_prune)} pruned"
        )

        if args.dry_run:
            for mid in to_add:
                print(f"  add:   {mid}")
            for mid in sorted(to_prune):
                print(f"  prune: {mid}")
            print("deepseek-model-sync: dry run; no files written")
            return 0

        if updated is not None:
            atomic_write_json(models_path, updated)
        managed = (managed - to_prune) | set(to_add)
        atomic_write_json(
            state_path,
            {
                "lastSync": now,
                "added": to_add,
                "pruned": sorted(to_prune),
                "managed": sorted(managed),
                "lastError": None,
            },
        )
    except SyncError as exc:
        print(f"deepseek-model-sync: {exc}", file=sys.stderr)
        if not args.dry_run:
            try:
                atomic_write_json(state_path, {**state, "lastError": str(exc)})
            except OSError:
                pass
    except Exception as exc:  # never fail a session start
        print(f"deepseek-model-sync: unexpected error: {exc!r}", file=sys.stderr)
        if not args.dry_run:
            try:
                atomic_write_json(state_path, {**state, "lastError": f"unexpected: {exc!r}"})
            except OSError:
                pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
