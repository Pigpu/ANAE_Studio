"""Settings and credential-handling tests P07, P08, P09, P20.

These tests exercise the real store: a temporary settings file on disk and the
real Windows DPAPI protector when it is available. They also prove the negative
case: on a platform without protection the key is session-only and never written
in plaintext.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

import support  # noqa: F401  (path setup)
from support import TEST_KEY, FakeModelServer, temp_store

from anae_agent.credentials import DpapiProtector
from anae_agent.errors import AgentError
from anae_agent.providers import create_provider


class KeyMaskingTest(unittest.TestCase):
    # P07 ---------------------------------------------------------------

    def test_p07_status_never_returns_the_key(self) -> None:
        store, _path = temp_store(protect=False)
        store.save({"kind": "cloud", "baseUrl": "https://api.example.com/v1",
                    "modelId": "model-a", "apiKey": TEST_KEY, "name": "Cloud A"})
        status = store.status()
        serialised = json.dumps(status)
        self.assertNotIn(TEST_KEY, serialised)
        self.assertEqual(status["profiles"][0]["hasApiKey"], True)
        self.assertTrue(status["profiles"][0]["maskedKey"].endswith("cdef"))
        self.assertEqual(status["keyStorage"], "session")
        self.assertIn("本次运行", status["notice"] or "")

    def test_p07b_key_validation(self) -> None:
        store, _path = temp_store(protect=False)
        with self.assertRaises(AgentError) as caught:
            store.save({"kind": "cloud", "baseUrl": "https://api.example.com/v1",
                        "modelId": "model-a", "apiKey": "key with spaces"})
        self.assertEqual(caught.exception.code, "INVALID_REQUEST")


class PersistenceTest(unittest.TestCase):
    # P08 ---------------------------------------------------------------

    def test_p08_settings_save_and_read_back(self) -> None:
        store, path = temp_store(protect=False)
        saved = store.save({"kind": "local", "baseUrl": "http://127.0.0.1:11434/v1",
                            "modelId": "qwen2.5:7b", "name": "Local",
                            "options": {"temperature": 0.3, "maxOutputTokens": 512}})
        self.assertEqual(saved.base_url, "http://127.0.0.1:11434/v1")
        self.assertEqual(saved.options.temperature, 0.3)
        self.assertEqual(saved.options.max_output_tokens, 512)
        document = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(document["version"], 1)
        self.assertEqual(document["profiles"][0]["modelId"], "qwen2.5:7b")
        reloaded = type(store)(path=path, protector=store.protector)
        status = reloaded.status()
        self.assertEqual(len(status["profiles"]), 1)
        self.assertEqual(status["activeProfileId"], saved.id)
        self.assertEqual(status["profiles"][0]["modelId"], "qwen2.5:7b")

    @unittest.skipUnless(sys.platform == "win32", "DPAPI is Windows-only")
    def test_p08b_dpapi_persists_the_key_encrypted(self) -> None:
        store, path = temp_store(protect=True)
        store.save({"kind": "cloud", "baseUrl": "https://api.example.com/v1",
                    "modelId": "model-a", "apiKey": TEST_KEY, "name": "Cloud A"})
        document = path.read_text(encoding="utf-8")
        self.assertNotIn(TEST_KEY, document, "the key must never be stored in plaintext")
        blob = json.loads(document)["profiles"][0]["protectedKey"]
        self.assertTrue(blob.startswith("base64:") is False)
        self.assertGreater(len(blob), 20)
        reloaded = type(store)(path=path, protector=DpapiProtector())
        status = reloaded.status()
        self.assertEqual(status["keyStorage"], "protected")
        self.assertTrue(status["profiles"][0]["hasApiKey"])
        resolved = reloaded.resolve()
        self.assertEqual(resolved.api_key, TEST_KEY)

    def test_p08c_session_only_key_does_not_survive_reload(self) -> None:
        store, path = temp_store(protect=False)
        store.save({"kind": "cloud", "baseUrl": "https://api.example.com/v1",
                    "modelId": "model-a", "apiKey": TEST_KEY, "name": "Cloud A"})
        reloaded = type(store)(path=path, protector=store.protector)
        status = reloaded.status()
        self.assertEqual(status["profiles"][0]["hasApiKey"], False)
        with self.assertRaises(AgentError) as caught:
            reloaded.resolve()
        self.assertEqual(caught.exception.code, "API_KEY_MISSING")

    def test_p08d_missing_or_corrupt_file_is_not_overwritten_on_load(self) -> None:
        store, path = temp_store(protect=False)
        path.write_text("{not json", encoding="utf-8")
        broken = type(store)(path=path, protector=store.protector)
        status = broken.status()
        self.assertTrue(status["loadFailed"])
        self.assertEqual(status["profiles"], [])
        self.assertEqual(path.read_text(encoding="utf-8"), "{not json")


class ProfileLifecycleTest(unittest.TestCase):
    # P09 ---------------------------------------------------------------

    def test_p09_switch_and_delete(self) -> None:
        store, _path = temp_store(protect=False)
        first = store.save({"kind": "local", "baseUrl": "http://127.0.0.1:11434/v1",
                            "modelId": "local-a", "name": "Local A"})
        self.assertEqual(first.id, store.status()["activeProfileId"])
        second = store.save({"kind": "local", "baseUrl": "http://127.0.0.1:1234/v1",
                             "modelId": "local-b", "name": "Local B"})
        self.assertEqual(second.id, store.status()["activeProfileId"],
                         "a newly created profile becomes the current one")
        store.activate(first.id)
        self.assertEqual(first.id, store.status()["activeProfileId"])
        self.assertEqual(store.resolve().config.model_id, "local-a")
        store.delete(second.id)
        status = store.status()
        self.assertEqual([profile["id"] for profile in status["profiles"]], [first.id])
        self.assertEqual(status["activeProfileId"], first.id)
        with self.assertRaises(AgentError) as caught:
            store.delete(second.id)
        self.assertEqual(caught.exception.code, "PROFILE_NOT_FOUND")

    # P20 ---------------------------------------------------------------

    def test_p20_endpoint_change_drops_the_stored_key(self) -> None:
        server_a = FakeModelServer().start()
        server_b = FakeModelServer().start()
        try:
            store, _path = temp_store(protect=False)
            profile = store.save({"kind": "local", "baseUrl": server_a.base_url,
                                  "modelId": "fake-chat", "name": "A",
                                  "apiKey": "test-first-key-0001"})
            self.assertTrue(store.status()["profiles"][0]["hasApiKey"])
            # Typing another endpoint without a key must clear the secret.
            store.save({"baseUrl": server_b.base_url}, profile.id)
            self.assertFalse(store.status()["profiles"][0]["hasApiKey"])
            # A local profile may resolve without a key; it must send none.
            store.activate(profile.id)
            provider = create_provider(store.resolve())
            provider.generate(_request())
            request = server_b.last_request()
            self.assertNotIn("authorization", request["headers"])
            with server_a.lock:
                self.assertEqual(len(server_a.requests), 0,
                                 "the old endpoint must not be contacted after the switch")
            # A new key is accepted and goes only to the new endpoint.
            store.save({"baseUrl": server_b.base_url, "apiKey": "test-second-key-0002"},
                       profile.id)
            provider = create_provider(store.resolve())
            provider.generate(_request())
            self.assertEqual(server_b.last_request()["headers"]["authorization"],
                             "Bearer test-second-key-0002")
        finally:
            server_a.stop()
            server_b.stop()

    def test_p20b_same_endpoint_without_key_keeps_it(self) -> None:
        store, _path = temp_store(protect=False)
        profile = store.save({"kind": "local", "baseUrl": "http://127.0.0.1:11434/v1",
                              "modelId": "m", "apiKey": "test-kept-key-1234"})
        store.save({"name": "Renamed"}, profile.id)
        self.assertTrue(store.status()["profiles"][0]["hasApiKey"])

    def test_model_does_not_require_key_for_local(self) -> None:
        store, _path = temp_store(protect=False)
        store.save({"kind": "local", "baseUrl": "http://127.0.0.1:11434/v1",
                    "modelId": "m"})
        resolved = store.resolve()
        self.assertEqual(resolved.api_key, "")
        self.assertEqual(resolved.config.kind, "local")


class ValidationTest(unittest.TestCase):
    def test_rejects_bad_inputs(self) -> None:
        store, _path = temp_store(protect=False)
        cases = [
            ({"kind": "cloud", "baseUrl": "ftp://x/v1", "modelId": "m"}, "URL_NOT_ALLOWED"),
            ({"kind": "cloud", "baseUrl": "http://example.com/v1", "modelId": "m",
              "apiKey": "test-x-12345678"}, "URL_NOT_ALLOWED"),
            ({"kind": "local", "baseUrl": "https://api.openai.com/v1", "modelId": "m"},
             "URL_NOT_ALLOWED"),
            ({"kind": "local", "baseUrl": "http://127.0.0.1:11434/v1", "modelId": ""},
             "INVALID_REQUEST"),
            ({"kind": "local", "baseUrl": "http://127.0.0.1:11434/v1", "modelId": "m",
              "options": {"temperature": 5}}, "INVALID_REQUEST"),
            ({"kind": "unknown", "baseUrl": "http://127.0.0.1:1/v1", "modelId": "m"},
             "INVALID_REQUEST"),
        ]
        for body, expected in cases:
            with self.assertRaises(AgentError, msg=str(body)) as caught:
                store.save(body)
            self.assertEqual(caught.exception.code, expected, str(body))
        self.assertEqual(store.status()["profiles"], [])

    def test_env_profile_is_read_only(self) -> None:
        from anae_agent.config import SettingsStore
        from anae_agent.credentials import UnavailableProtector
        import tempfile
        directory = Path(tempfile.mkdtemp(prefix="anae-agent-env-"))
        store = SettingsStore(
            path=directory / "profiles.json",
            protector=UnavailableProtector(),
            environment={
                "ANAE_AGENT_BASE_URL": "http://127.0.0.1:11434/v1",
                "ANAE_AGENT_MODEL": "env-model",
                "ANAE_AGENT_API_KEY": "test-env-key-0001",
            },
        )
        status = store.status()
        self.assertEqual(status["activeProfileId"], "env")
        self.assertTrue(status["configured"])
        self.assertTrue(status["profiles"][0]["readOnly"])
        with self.assertRaises(AgentError) as caught:
            store.save({"name": "changed"}, "env")
        self.assertEqual(caught.exception.code, "UNSUPPORTED_CAPABILITY")
        with self.assertRaises(AgentError):
            store.delete("env")
        resolved = store.resolve()
        self.assertEqual(resolved.api_key, "test-env-key-0001")


def _request():
    from anae_agent.contracts import ChatMessage, ModelRequest

    return ModelRequest(model="fake-chat", messages=[ChatMessage("user", "hi")])


if __name__ == "__main__":
    unittest.main(verbosity=2)
