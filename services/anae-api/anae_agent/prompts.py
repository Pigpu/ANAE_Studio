"""System instruction for the M3-01 chat stage.

M3-01 connects a real model to the existing Studio chat. It does not give the
model tools, graph access or audio evaluation. The prompt therefore states the
current limits so the model cannot present imagination as completed work
(requirement 7.1 of the M3-01 task card).
"""

from __future__ import annotations

from typing import Iterable, Mapping, Optional, Sequence

STAGE_SYSTEM_PROMPT = "\n".join([
    "You are the assistant inside ANAE Studio, an editor for programmatic sound design.",
    "Reply in the user's language and keep answers concise and practical.",
    "",
    "Current stage limits (state them honestly when they matter):",
    "- You can only chat with the user. No tools are available in this stage.",
    "- You cannot read or modify the SoundGraph, cannot create nodes, connections or parameters,",
    "  cannot render, export or play audio, and cannot hear or see attached media files.",
    "- Never claim that you changed the project, rendered sound, listened to audio or evaluated a sound.",
    "- If a request needs an actual sound edit, explain that this stage is conversation-only and that",
    "  the capability arrives in a later ANAE milestone.",
    "",
    "Attachments: the user may attach images or reference audio. Only their kind and file name reach",
    "you; the content is not available. Do not pretend otherwise.",
])

#: A short truthful description used by the settings panel and the docs.
STAGE_CAPABILITY_NOTE = (
    "本轮只接入真实模型的流式对话。模型不能修改 SoundGraph、不能渲染音频，"
    "附件只有文件名可见。"
)


def build_system_prompt(extra: Optional[str] = None) -> str:
    if not extra:
        return STAGE_SYSTEM_PROMPT
    return STAGE_SYSTEM_PROMPT + "\n\n" + extra.strip()


def describe_attachments(attachments: Iterable[Mapping[str, object]]) -> str:
    """A truthful one-line list of attached file names (no content)."""

    names = []
    for item in attachments:
        kind = item.get("kind")
        name = item.get("name")
        if isinstance(name, str) and name.strip():
            label = "image" if kind == "image" else "audio"
            names.append(f"{label}: {name.strip()[:120]}")
    if not names:
        return ""
    return ("The user attached files (content not available to you): "
            + "; ".join(names) + ".")


def user_text_with_attachments(text: str,
                               attachments: Sequence[Mapping[str, object]]) -> str:
    note = describe_attachments(attachments)
    return f"{text}\n\n{note}" if note else text
