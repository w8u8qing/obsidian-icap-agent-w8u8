import importlib.util
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import patch


path = Path(__file__).resolve().parents[2] / "src/agent/desktop/paraformer_cuda.py"
spec = importlib.util.spec_from_file_location("icap_paraformer", path)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


def module(parameters, buffers=()):
    def tensors(devices):
        return (SimpleNamespace(device=SimpleNamespace(type=d)) for d in devices)
    return SimpleNamespace(parameters=lambda: tensors(parameters), buffers=lambda: tensors(buffers))


class CudaWorkerTests(unittest.TestCase):
    def test_no_cuda_prevents_model_loading(self):
        torch = SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: False))
        with patch.dict(sys.modules, {"torch": torch, "funasr": None}):
            with self.assertRaisesRegex(RuntimeError, "CUDA unavailable"):
                worker.transcribe(Path("unused"))

    def test_config_parameters_and_buffers_must_all_be_cuda(self):
        for component in ("ASR", "VAD", "Punctuation"):
            for device, model in [("cpu", module(["cuda"])), ("cuda", module(["cpu"])),
                                  ("cuda:0", module(["cuda"], ["cpu"])), ("cuda", None)]:
                with self.subTest(component=component, device=device):
                    with self.assertRaisesRegex(RuntimeError, component):
                        worker.require_gpu(component, model, {"device": device})
            worker.require_gpu(component, module(["cuda"], ["cuda"]), {"device": "cuda:0"})

    def test_sentence_timestamps_are_clipped_to_audio(self):
        records = [{"sentence_info": [
            {"start": -5, "end": 1234, "text": "  概率  "},
            {"start": 1500, "end": 4000, "text": "随机变量"},
            {"start": 3500, "end": 4100, "text": "尾部"},
        ]}]
        self.assertEqual(worker.subtitles(records, 3000),
                         "1\n00:00:00,000 --> 00:00:01,234\n概率\n\n"
                         "2\n00:00:01,500 --> 00:00:03,000\n随机变量\n")

    def test_untimed_text_is_not_published(self):
        with self.assertRaisesRegex(RuntimeError, "timestamps"):
            worker.subtitles([{"text": "x"}], 1000)


if __name__ == "__main__":
    unittest.main()
