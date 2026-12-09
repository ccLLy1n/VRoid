from __future__ import annotations

import logging
from typing import Any

from app.config import settings

logger = logging.getLogger("vfinal.vision")


def maybe_inject_live_vision(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Extension hook for attaching a live webcam or screen-capture frame
    to the latest user message when VISION_MODE is enabled in the future.

    Currently VISION_MODE='none' (text-only mode), so messages pass through unchanged.
    Existing multimodal `image_url` parts sent directly by AIRI are preserved as-is.
    """
    if settings.vision_mode in {"", "none", "off", "disabled"}:
        return messages

    logger.info(
        "VISION_MODE='%s' is configured, but live capture adapter is not enabled yet.",
        settings.vision_mode,
    )
    return messages
