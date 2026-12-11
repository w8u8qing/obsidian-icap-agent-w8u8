"""Local FunASR worker bundled as source in main.js. All model inference requires CUDA."""
from itertools import chain
from pathlib import Path
import sys
import wave


def require_gpu(name, model, config):
    tensors = chain(model.parameters(), model.buffers()) if model is not None else iter(())
    first = next(tensors, None)
    if (str(config.get("device", "")).split(":")[0] != "cuda"
            or first is None or any(t.device.type != "cuda" for t in chain([first], tensors))):
        raise RuntimeError(f"{name} did not load on CUDA; transcription stopped.")


def timestamp(ms):
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"


def subtitles(records, duration_ms):
    cues = []
    for record in records:
        for sentence in record.get("sentence_info", []):
            text = sentence["text"].strip()
            start = max(0, round(sentence["start"]))
            end = min(duration_ms, round(sentence["end"]))
            if text and end > start:
                cues.append(f"{len(cues)+1}\n{timestamp(start)} --> {timestamp(end)}\n{text}\n")
    if not cues:
        raise RuntimeError("No speech subtitles with usable timestamps were recognized.")
    return "\n".join(cues)


def transcribe(root):
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable. Check the NVIDIA driver and CUDA-enabled PyTorch.")

    from funasr import AutoModel
    paths = {name: root / name for name in ("asr", "vad", "punc")}
    for folder in paths.values():
        if not (folder / "config.yaml").is_file() or not (folder / "model.pt").is_file():
            raise RuntimeError(f"Missing local FunASR config.yaml or model.pt in {folder}")

    model = AutoModel(model=str(paths["asr"]), vad_model=str(paths["vad"]),
                      punc_model=str(paths["punc"]), device="cuda:0", ngpu=1,
                      vad_kwargs={"device": "cuda:0", "max_single_segment_time": 20000},
                      punc_kwargs={"device": "cuda:0"}, disable_update=True,
                      trust_remote_code=False, disable_pbar=True)
    require_gpu("ASR", model.model, model.kwargs)
    require_gpu("VAD", model.vad_model, model.vad_kwargs)
    require_gpu("Punctuation", model.punc_model, model.punc_kwargs)
    with wave.open("audio.wav", "rb") as audio:
        duration = round(1000 * audio.getnframes() / audio.getframerate())
    with torch.inference_mode():
        records = model.generate(input="audio.wav", batch_size_s=30, sentence_timestamp=True)
    Path("result.srt").write_text(subtitles(records, duration), encoding="utf-8")


if __name__ == "__main__":
    transcribe(Path(sys.argv[1]))
