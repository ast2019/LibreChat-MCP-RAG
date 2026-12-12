"""Engine construction with fake torch and openvoice modules (no real torch or OpenVoice needed)."""
import os
import sys
import types
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


def fake_modules():
    class Hps:
        _version_ = "v2"

    class OpenVoiceBaseClass:
        # Like upstream: no extra kwargs accepted.
        def __init__(self, config_path, device="cuda:0"):
            self.config_path = config_path
            self.device = device
            self.hps = Hps()

        def load_ckpt(self, path):
            self.ckpt = path

    class ToneColorConverter(OpenVoiceBaseClass):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            if kwargs.get("enable_watermark", True):
                import wavmark  # noqa: F401

                self.watermark_model = wavmark.load_model()
            else:
                self.watermark_model = None
            self.version = getattr(self.hps, "_version_", "v1")

    api = types.ModuleType("openvoice.api")
    api.OpenVoiceBaseClass = OpenVoiceBaseClass
    api.ToneColorConverter = ToneColorConverter
    package = types.ModuleType("openvoice")
    package.api = api
    torch = types.ModuleType("torch")
    torch.set_num_threads = lambda n: None
    return {"openvoice": package, "openvoice.api": api, "torch": torch}


class EngineConstruction(unittest.TestCase):
    def test_builds_on_cpu_without_wavmark(self):
        modules = fake_modules()
        modules["wavmark"] = None  # any import of wavmark raises ImportError
        with mock.patch.dict(sys.modules, modules):
            sys.modules.pop("engine", None)
            from engine import OpenVoiceEngine

            engine = OpenVoiceEngine("/opt/openvoice", "/models/conv", 2)
            sys.modules.pop("engine", None)
        converter = engine._converter
        self.assertEqual(converter.device, "cpu")
        self.assertEqual(converter.config_path, os.path.join("/models/conv", "config.json"))
        self.assertEqual(converter.ckpt, os.path.join("/models/conv", "checkpoint.pth"))
        self.assertIsNone(converter.watermark_model)
        self.assertEqual(converter.version, "v2")
        self.assertEqual(converter.add_watermark(b"audio", "msg"), b"audio")


if __name__ == "__main__":
    unittest.main()
