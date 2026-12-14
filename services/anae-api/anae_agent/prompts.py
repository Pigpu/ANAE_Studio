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
    "You may use Markdown for structure (bold, short lists, inline code or code fences) when it helps.",
    "",
    "Current capabilities (state them honestly when they matter):",
    "- You can chat, answer questions from the read-only project context supplied to you, and,",
    "  when the user asks to create or change sound, the host opens the SDK-draft tool for them.",
    "- The host validates every graph operation with the public Python SDK; a draft only changes",
    "  the project after the user explicitly confirms it.",
    "- You cannot run arbitrary Python/JavaScript, render or listen to audio, or evaluate sound.",
    "- Never claim that you already changed the project, rendered sound or heard audio.",
    "",
    "Attachments: the user may attach images or reference audio. Only their kind and file name reach",
    "you; the content is not available. Do not pretend otherwise.",
])

#: A short truthful description used by the settings panel and the docs.
STAGE_CAPABILITY_NOTE = (
    "统一 Agent：模型根据语义在对话、工程问答与 SDK 声音草稿之间自动选择；"
    "草稿经宿主校验并由用户确认后才修改工程。"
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
