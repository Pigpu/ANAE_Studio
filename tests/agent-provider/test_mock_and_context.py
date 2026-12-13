"""Mock provider, event-envelope and context-budget unit tests.

These run in-process (no HTTP service) because they test pure host logic and the
one provider that never touches the network. The protocol tests for the HTTP
adapter live in ``test_provider_protocol.py``.
"""

from __future__ import annotations

import threading
import time
import unittest

import support  # noqa: F401  (path setup)

from anae_agent.contracts import ChatMessage, ModelRequest
from anae_agent.conversations import (
    RESERVED_EVENT_TYPES,
    RUN_EVENT_TYPES,
    ConversationMessage,
    Run,
    _clean_attachments,
    build_context,
)
from anae_agent.errors import AgentError
from anae_agent.providers import MockProvider, preset_catalog
from anae_agent.providers.mock import MOCK_LABEL


class MockProviderTest(unittest.TestCase):
    def test_mock_is_labelled_and_streams(self) -> None:
        provider = MockProvider(chunk_delay_ms=0)
        events = []
        response = provider.stream(
            ModelRequest(model="mock-echo", messages=[ChatMessage("user", "你好")]),
            events.append)
        self.assertIn(MOCK_LABEL, response.content)
        self.assertIn("你好", response.content)
        self.assertEqual([event.type for event in events][0], "start")
        self.assertEqual([event.type for event in events][-1], "end")
        self.assertTrue(any(event.type == "delta" for event in events))
        self.assertIsNotNone(response.usage)
        assert response.usage is not None
        self.assertTrue(response.usage.synthetic,
                        "mock usage is synthetic and must be marked as such")
        self.assertTrue(response.usage.reported)

    def test_mock_cancel(self) -> None:
        provider = MockProvider(chunk_delay_ms=30)
        errors = []

        def run() -> None:
            try:
                provider.stream(ModelRequest(
                    model="mock-echo",
                    messages=[ChatMessage("user", "long " * 80)]),
                    lambda event: None)
            except AgentError as error:
                errors.append(error)

        worker = threading.Thread(target=run, daemon=True)
        worker.start()
        time.sleep(0.05)
        provider.cancel()
        worker.join(timeout=5)
        self.assertTrue(errors)
        self.assertEqual(errors[0].code, "CANCELLED")

    def test_mock_capabilities_do_not_overclaim(self) -> None:
        capabilities = MockProvider().get_capabilities()
        self.assertTrue(capabilities.streaming)
        self.assertFalse(capabilities.tools)
        self.assertFalse(capabilities.model_listing)
        with self.assertRaises(AgentError) as caught:
            MockProvider().list_models()
        self.assertEqual(caught.exception.code, "UNSUPPORTED_CAPABILITY")

    def test_preset_catalog_marks_mock_as_verified_test_mode(self) -> None:
        providers = {item["id"]: item for item in preset_catalog()}
        self.assertEqual(providers["mock"]["kind"], "mock")
        self.assertTrue(providers["mock"]["verified"])
        for identifier in ("openai", "deepseek", "ollama"):
            self.assertFalse(providers[identifier]["verified"],
                             "third-party compatibility must not be claimed as verified")
            self.assertTrue(providers[identifier]["note"])


class EventEnvelopeTest(unittest.TestCase):
    def test_event_envelope_and_terminal_rules(self) -> None:
        from anae_agent.config import SettingsStore
        from anae_agent.credentials import UnavailableProtector

        store = SettingsStore(protector=UnavailableProtector())
        profile = store.candidate({"kind": "mock", "modelId": "mock-echo"})
        run = Run(conversation_id="conv-1", profile=profile)
        run.append("agent.started", {"x": 1})
        run.append("model.delta", {"text": "a"})
        run.append("agent.completed", {"messageId": "m"})
        self.assertTrue(run.terminal)
        run.append("model.delta", {"text": "late"})
        self.assertEqual(len(run.events), 3, "no event may follow a terminal event")
        first, second, last = run.events
        self.assertEqual([event["sequence"] for event in (first, second, last)], [1, 2, 3])
        self.assertEqual(first["eventId"], f"{run.id}:1")
        self.assertEqual(first["runId"], run.id)
        self.assertEqual(first["conversationId"], "conv-1")
        self.assertIn(first["type"], RUN_EVENT_TYPES)
        self.assertIn("timestamp", first)
        self.assertEqual(last["type"], "agent.completed")
        self.assertEqual(run.status, "completed")

    def test_reserved_event_names_are_documented_but_not_emitted(self) -> None:
        self.assertIn("node.visited", RESERVED_EVENT_TYPES)
        self.assertIn("render.completed", RESERVED_EVENT_TYPES)
        self.assertIn("candidate.created", RESERVED_EVENT_TYPES)
        self.assertTrue(set(RESERVED_EVENT_TYPES).isdisjoint(set(RUN_EVENT_TYPES)))


class ContextBudgetTest(unittest.TestCase):
    def message(self, role: str, text: str, status: str = "completed") -> ConversationMessage:
        return ConversationMessage(id=role + str(len(text)), role=role, text=text,
                                   status=status)

    def test_keeps_recent_history_and_counts_trimming(self) -> None:
        messages = [self.message("user", f"question {index} " + "x" * 50)
                    for index in range(40)]
        context, info = build_context(messages, "run-1", max_messages=10, max_chars=100_000)
        self.assertEqual(len(context), 10)
        self.assertEqual(info["trimmedMessages"], 30)
        self.assertEqual(context[-1].role, "user")
        self.assertIn("question 39", context[-1].content)

    def test_character_budget_drops_oldest_first(self) -> None:
        messages = [self.message("user", "y" * 1000) for _ in range(30)]
        context, info = build_context(messages, "run-1", max_messages=30, max_chars=2500)
        self.assertLessEqual(info["characters"], 2500)
        self.assertLessEqual(len(context), 3)
        self.assertGreater(info["trimmedMessages"], 0)

    def test_failed_assistant_turns_are_not_replayed(self) -> None:
        messages = [
            self.message("user", "first"),
            self.message("assistant", "partial", status="failed"),
            self.message("user", "second"),
        ]
        context, _info = build_context(messages, "run-1")
        self.assertEqual([(item.role, item.content) for item in context],
                         [("user", "first"), ("user", "second")])

    def test_declared_limits_are_the_documented_ones(self) -> None:
        from anae_agent.conversations import MAX_HISTORY_CHARS, MAX_HISTORY_MESSAGES

        self.assertEqual(MAX_HISTORY_MESSAGES, 20)
        self.assertEqual(MAX_HISTORY_CHARS, 24000)


class AttachmentCleanupTest(unittest.TestCase):
    def test_only_names_and_kinds_are_kept(self) -> None:
        cleaned = _clean_attachments([
            {"id": "1", "kind": "image", "name": "a.png", "previewUrl": "blob:x"},
            {"id": "2", "kind": "audio", "name": "b.wav", "data": "AAAA"},
            {"kind": "video", "name": "c.mp4"},
            "garbage",
        ])
        self.assertEqual(cleaned, [{"kind": "image", "name": "a.png"},
                                   {"kind": "audio", "name": "b.wav"}])

    def test_attachment_count_is_capped(self) -> None:
        cleaned = _clean_attachments([
            {"kind": "image", "name": f"{index}.png"} for index in range(10)])
        self.assertEqual(len(cleaned), 4)


if __name__ == "__main__":
    unittest.main(verbosity=2)
