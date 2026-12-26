"""Voice-over: Piper neural text-to-speech (local, offline once the voice file is downloaded)."""
import math
import os
import wave

import numpy as np

SR = 44100


def _fake(text, path):
    """Test stand-in (PORTAL_VIDEO_FAKE_VOICE=1): a quiet tone as long as the text would take to say. No model, no network."""
    seconds = max(0.6, len(text.split()) / 2.6)
    n = int(22050 * seconds)
    tone = (np.sin(2 * math.pi * 180 * np.arange(n) / 22050) * 0.2 * 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050); w.writeframes(tone.tobytes())


def ensure_voice(voice, directory):
    model = os.path.join(directory, voice + ".onnx")
    if not os.path.exists(model):
        os.makedirs(directory, exist_ok=True)
        try:
            try:
                from piper_tts.download_voices import download_voice
            except ImportError:
                from piper.download_voices import download_voice
        except ImportError:
            raise SystemExit("Voice-over needs piper-tts: pip install piper-tts")
        from pathlib import Path
        download_voice(voice, Path(directory))
    return model


def speak(text, voice, directory, path):
    if os.environ.get("PORTAL_VIDEO_FAKE_VOICE"):
        return _fake(text, path)
    try:
        try:
            from piper_tts import PiperVoice
        except ImportError:
            from piper import PiperVoice
    except ImportError:
        raise SystemExit("Voice-over needs piper-tts: pip install piper-tts")
    loaded = PiperVoice.load(ensure_voice(voice, directory))
    with wave.open(path, "wb") as w:
        loaded.synthesize_wav(text, w)


def read_mono(path):
    """float32 mono samples at 44.1 kHz."""
    with wave.open(path, "rb") as w:
        rate, raw = w.getframerate(), w.readframes(w.getnframes())
        channels = w.getnchannels()
    data = np.frombuffer(raw, dtype="<i2").astype("f4") / 32768.0
    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    if rate != SR:
        x = np.linspace(0, len(data) - 1, int(len(data) * SR / rate))
        data = np.interp(x, np.arange(len(data)), data).astype("f4")
    return data
