"""Real-model metal-collision regression (M3-02 repair).

Run only when the operator explicitly provides a model endpoint and key:

    set ANAE_REAL_BASE_URL=https://api.example.com/v1
    set ANAE_REAL_MODEL=qwen3.8-omni-flash
    set ANAE_REAL_API_KEY=...
    .venv\Scripts\python.exe -B -m unittest tests.real-model.test_metal_real_model -v

Without these variables the test is skipped; no private credential is used by
default and simulated-provider runs never count as real-model evidence.
"""
import json
import os
import unittest
from pathlib import Path

from anae_agent.programming import (
    apply_operations, build_prompt, parse_envelope, validate_operations,
)
from anae_sdk import create_sdk
from anae_sdk.module_catalog import load_module_catalog


@unittest.skipUnless(os.environ.get("ANAE_REAL_API_KEY"), "no authorized real-model credential")
class RealMetalTest(unittest.TestCase):
    def test_real_model_builds_valid_metal_program(self) -> None:
        from anae_agent.providers.openai_compatible import OpenAICompatibleProvider
        from anae_agent.contracts import ChatMessage, ModelRequest

        sdk = create_sdk(load_module_catalog())
        session = sdk.create_project("real-metal")["value"]
        provider = OpenAICompatibleProvider(
            base_url=os.environ["ANAE_REAL_BASE_URL"],
            api_key=os.environ["ANAE_REAL_API_KEY"],
            kind="cloud",
            model=os.environ.get("ANAE_REAL_MODEL", "qwen3.8-omni-flash"),
            timeout_ms=120_000,
        )
        catalog = session.modules()
        messages = build_prompt(
            "帮我制作一声清脆的金属碰撞音效，具有明显的瞬态和逐渐衰减的金属共鸣。",
            catalog, session.read_graph())
        system = messages[0]["content"]
        chat = [ChatMessage(item["role"], item["content"]) for item in messages[1:]]
        response = provider.generate(ModelRequest(
            model=provider.model, messages=chat, system=system, max_tokens=2400,
            temperature=0.2, stream=False, timeout_ms=120_000))
        summary, operations = parse_envelope(response.content)
        diagnostics = validate_operations(session, catalog, session.read_graph(), operations)
        self.assertEqual(diagnostics, [], json.dumps(diagnostics, ensure_ascii=False))
        built = apply_operations(sdk, session.read_document(), operations)
        self.assertTrue(built["graph"]["nodes"])
        rendered = session.render(duration_seconds=1.0, sample_rate=48000, channels=1)
        wav = rendered["value"]["wav"]
        Path("work/m3-02/real-metal.wav").parent.mkdir(parents=True, exist_ok=True)
        Path("work/m3-02/real-metal.wav").write_bytes(wav)
        self.assertGreater(len(wav), 1000)


if __name__ == "__main__":
    unittest.main()
