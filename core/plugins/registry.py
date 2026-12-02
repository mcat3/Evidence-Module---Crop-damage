"""The models that are installed: the built-in ones, plus any registered under the `solaris.models` entry point group.

The list is read once per process, so the API and worker must restart after a model is installed or removed.
A model that can't be loaded, or that was written for another contract version, is left out and the reason is logged:
one broken model never stops the others.
"""
from __future__ import annotations

import logging
from functools import lru_cache
from importlib.metadata import EntryPoint, entry_points

from .contract import CONTRACT_VERSION, ENTRY_POINT_GROUP, ModelPlugin

log = logging.getLogger(__name__)

DEFAULT_MODEL = "mining-activity"
# Part of the app, so they don't need to be installed. Built-ins win if a package uses the same ID.
BUILTIN = ("backend.mining.plugin:plugin",)


def _builtin(ref: str) -> EntryPoint:
    return EntryPoint(name=ref, value=ref, group=ENTRY_POINT_GROUP)


def _discovered() -> list[EntryPoint]:
    return list(entry_points(group=ENTRY_POINT_GROUP))


def _check(plugin: object) -> str | None:
    """Why this object can't be used as a model, or None if it can."""
    if not isinstance(plugin, ModelPlugin):
        return "it doesn't have a manifest and run, package, published_artifacts and build_result"
    version = getattr(plugin.manifest, "contract_version", None)
    if version != CONTRACT_VERSION:
        return f"it was written for contract version {version}, and this app uses {CONTRACT_VERSION}"
    if not plugin.manifest.id:
        return "its manifest has no ID"
    return None


@lru_cache(maxsize=1)
def installed() -> dict[str, ModelPlugin]:
    """Every model that can run, by ID. Built-ins come first."""
    found: dict[str, ModelPlugin] = {}
    for entry in [*map(_builtin, BUILTIN), *_discovered()]:
        try:
            plugin = entry.load()
        except Exception as exc:
            log.error("Model %s couldn't be loaded, so it's left out: %s: %s", entry.value, type(exc).__name__, exc)
            continue
        problem = _check(plugin)
        if problem:
            log.error("Model %s is left out, because %s", entry.value, problem)
        elif plugin.manifest.id in found:
            log.error("Model %s is left out, because another model already uses the ID %r", entry.value, plugin.manifest.id)
        else:
            found[plugin.manifest.id] = plugin
    return found


def get(model_id: str) -> ModelPlugin | None:
    return installed().get(model_id)


def refresh() -> None:
    """Read the installed models again. Tests use it; a running app is restarted instead."""
    installed.cache_clear()

