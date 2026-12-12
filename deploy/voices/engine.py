"""OpenVoice v2 tone-colour converter on CPU (the only module that imports torch/OpenVoice).

Same logic as scripts/voice-harness/openvoice-convert.py `embedding()`: OpenVoice's own
se_extractor needs silero VAD from GitHub or a CUDA-only Whisper, so the audio is cut into 15 s
wav pieces with ffmpeg and those are embedded.

The library adds a WavMark watermark to every conversion (message "default"). It is switched
off here: the converter is built by a ToneColorConverter subclass that skips the watermark model
and add_watermark is a no-op, so wavmark is not installed. The OpenVoice licence (MIT) does not require the watermark.
"""
import os
import sys

from app import split_segments


class OpenVoiceEngine:
    def __init__(self, openvoice_dir, converter_dir, threads=0):
        sys.path.insert(0, openvoice_dir)
        import torch
        from openvoice.api import OpenVoiceBaseClass, ToneColorConverter

        class CpuConverter(ToneColorConverter):
            # Upstream ToneColorConverter.__init__ forwards enable_watermark to
            # OpenVoiceBaseClass.__init__, which rejects it (TypeError), and without it imports
            # wavmark. This mirrors upstream's no-watermark branch without either.
            def __init__(self, config_path, device="cpu"):
                OpenVoiceBaseClass.__init__(self, config_path, device=device)
                self.watermark_model = None
                self.version = getattr(self.hps, "_version_", "v1")

        if threads:
            torch.set_num_threads(threads)
        self._torch = torch
        converter = CpuConverter(os.path.join(converter_dir, "config.json"), device="cpu")
        converter.add_watermark = lambda audio, message: audio
        converter.load_ckpt(os.path.join(converter_dir, "checkpoint.pth"))
        self._converter = converter

    def embed(self, path, workdir):
        return self._converter.extract_se(split_segments(path, workdir))

    def save(self, embedding, path):
        self._torch.save(embedding.cpu(), path)

    def load(self, path):
        return self._torch.load(path, map_location="cpu", weights_only=True)

    def convert(self, source, source_embedding, target_embedding, output):
        self._converter.convert(
            audio_src_path=source,
            src_se=source_embedding,
            tgt_se=target_embedding,
            output_path=output,
            message="",
        )
