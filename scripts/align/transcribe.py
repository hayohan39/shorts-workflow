#!/usr/bin/env python3
"""하박 가사 맞추기 1단계(GitHub Actions 의 align 단계에서 실행).

음원 → Demucs(htdemucs)로 보컬만 분리 → faster-whisper 로 받아쓰기(단어마다 시각) → JSON 파일.
붙여 넣은 가사와 줄을 맞추는 일은 TypeScript(src/pipeline/music/align.ts)가 한다. 여기서는 소리만 다룬다.

  python scripts/align/transcribe.py --audio song.mp3 --lyrics lyrics.txt --out words.json

모델은 처음 실행 때 내려받는다(Hugging Face, Demucs 가중치). Actions 는 캐시해 둔다.
"""
import argparse
import json
import subprocess
import sys
import time

import numpy as np

WHISPER_SR = 16000


def decode(path: str, rate: int, channels: int) -> np.ndarray:
    """ffmpeg 로 float32 PCM 을 읽는다. channels > 1 이면 (channels, samples)."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", str(channels), "-ar", str(rate), "-"],
        check=True,
        capture_output=True,
    ).stdout
    audio = np.frombuffer(raw, dtype=np.float32)
    return audio.reshape(-1, channels).T.copy() if channels > 1 else audio.copy()


def resample(audio: np.ndarray, rate: int, target: int) -> np.ndarray:
    """모노 float32 를 ffmpeg 로 target Hz 로 바꾼다."""
    out = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-", "-f", "f32le", "-ar", str(target), "-"],
        input=audio.astype(np.float32).tobytes(),
        check=True,
        capture_output=True,
    ).stdout
    return np.frombuffer(out, dtype=np.float32).copy()


def separate_vocals(path: str) -> np.ndarray:
    """Demucs 로 보컬 트랙만 남긴다(16kHz 모노). 반주가 섞이면 받아쓰기가 크게 흔들린다."""
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    model = get_model("htdemucs")
    model.eval()
    wav = torch.from_numpy(decode(path, model.samplerate, model.audio_channels))
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    with torch.no_grad():
        sources = apply_model(model, ((wav - mean) / std)[None], device="cpu", split=True, overlap=0.25, progress=False)[0]
    vocals = (sources[model.sources.index("vocals")] * std + mean).mean(0).numpy()
    return resample(vocals, model.samplerate, WHISPER_SR)


def vocal_onsets(audio: np.ndarray, min_silence: float = 0.2) -> list[float]:
    """보컬이 쉬었다가 다시 나오는 시각들. 받아쓰기의 단어 시작은 앞의 쉼을 삼켜 일찍 잡히는 일이 많아,
    줄 시작을 이 시각에 맞춘다(align.ts). 10ms 간격 RMS 가 기준(상위 5% 음량의 1/10)을 넘는 순간."""
    hop, win = WHISPER_SR // 100, WHISPER_SR // 50
    if len(audio) < win:
        return []
    frames = np.lib.stride_tricks.sliding_window_view(audio, win)[::hop]
    rms = np.sqrt((frames.astype(np.float64) ** 2).mean(axis=1))
    loud = np.percentile(rms, 95)
    if loud <= 0:
        return []
    voiced = rms >= loud * 0.1
    gap = int(min_silence * 100)
    onsets, quiet = [], gap
    for i, on in enumerate(voiced):
        if on and quiet >= gap:
            onsets.append(round(i / 100, 2))
        quiet = 0 if on else quiet + 1
    return onsets


def lyrics_prompt(text: str, limit: int = 200) -> str:
    """받아쓰기 힌트: 가사의 앞부분([Chorus] 같은 표시는 뺀다). 너무 길면 모델이 무시한다."""
    lines = [line.strip() for line in text.splitlines()]
    words = " ".join(line for line in lines if line and not (line.startswith("[") and line.endswith("]")))
    return words[:limit]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True)
    parser.add_argument("--lyrics", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--model", default="large-v3-turbo")
    parser.add_argument("--no-separate", action="store_true", help="보컬 분리를 건너뛴다(시험용)")
    args = parser.parse_args()

    from faster_whisper import WhisperModel

    started = time.time()
    with open(args.lyrics, encoding="utf-8") as f:
        lyrics = f.read()
    audio = decode(args.audio, WHISPER_SR, 1) if args.no_separate else separate_vocals(args.audio)
    onsets = vocal_onsets(audio)
    separated_at = time.time()
    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        audio,
        language="ko",
        word_timestamps=True,
        initial_prompt=lyrics_prompt(lyrics),
        condition_on_previous_text=False,
        vad_filter=True,
        beam_size=5,
    )
    words = [
        {"text": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3), "p": round(w.probability, 3)}
        for segment in segments
        for w in (segment.words or [])
        if w.word.strip()
    ]
    result = {
        "model": args.model,
        "separated": not args.no_separate,
        "duration": round(len(audio) / WHISPER_SR, 3),
        "seconds": {"separate": round(separated_at - started, 1), "transcribe": round(time.time() - separated_at, 1)},
        "words": words,
        "onsets": onsets,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)
    print(f"words={len(words)} onsets={len(onsets)} separate={result['seconds']['separate']}s transcribe={result['seconds']['transcribe']}s", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
