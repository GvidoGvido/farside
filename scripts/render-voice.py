"""Render the narration script to calm, natural speech with Kokoro-82M (Apache-2.0), fully offline.

  1. dump the script from the running app:  __px.narrationScript()  ->  script.json
  2. python scripts/render-voice.py script.json public/voice  (needs kokoro-onnx, soundfile,
     and kokoro-v1.0.onnx + voices-v1.0.bin from github.com/thewh1teagle/kokoro-onnx releases in KOKORO_DIR)
"""
import json, os, re, sys, unicodedata
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro

VOICE = os.environ.get("VOICE", "af_heart"); SPEED = float(os.environ.get("SPEED", "0.9"))
src, out = sys.argv[1], sys.argv[2]
d = os.environ.get("KOKORO_DIR", ".")
k = Kokoro(os.path.join(d, "kokoro-v1.0.onnx"), os.path.join(d, "voices-v1.0.bin"))
os.makedirs(out, exist_ok=True)
slug = lambda s: re.sub(r"^-|-$", "", re.sub(r"[^a-z0-9]+", "-", unicodedata.normalize("NFKD", s.lower())))
manifest = {}
cache_path = os.path.join(out, ".texts.json")
cache = json.load(open(cache_path)) if os.path.exists(cache_path) else {}
# how things should be SAID (the text on screen stays as it is): heteronyms the voice gets wrong, and symbols
SAY = [
    (r"\bpeople live aboard\b", "people liv aboard"), (r"\blive aboard\b", "liv aboard"),   # live (verb) = /lɪv/, not /laɪv/
    (r"\bA\*", "A-star"), (r"\*", ""),                                                      # Sagittarius A*
    (r"\bmelts lead\b", "melts led"),                                                         # the metal
    (r"\bclose neighbours\b", "near neighbours"), (r"\bvery close to a twin\b", "very nearly a twin"),
    (r"\b([CP])/(\d{4})", r"\1 \2"), (r"(\d+P)/", r"\1 "),                                  # comet designations: no "slash"
    (r"Méliès", "May-lee-ess"), (r"\bBowie\b", "Bo-ee"), (r"\bVerne\b", "Vurn"),                                    # names
    (r"~\s*(\d)", r"about \1"), (r"(\d)\+", r"\1 plus"), (r" & ", " and "), (r"(\d)%", r"\1 percent"),
]
def say(t):
    for a, b in SAY: t = re.sub(a, b, t, flags=re.I)
    return t
for i, item in enumerate(json.load(open(src))):
    name = slug(item["id"]) + ".mp3"
    spoken = say(item["text"])
    if cache.get(name) == spoken and os.path.exists(os.path.join(out, name)):
        manifest[slug(item["id"])] = name; continue  # unchanged: keep the existing recording
    text = spoken.replace("—", ",").replace("–", ",").replace(";", ",")
    # sentence by sentence with a breath between: slower, calmer delivery
    parts = [p for p in re.split(r"(?<=[.!?:])\s+", text) if p.strip()]
    chunks = []
    for p in parts:
        a, sr = k.create(p, voice=VOICE, speed=SPEED, lang="en-us" if VOICE[0] == "a" else "en-gb")
        chunks += [a, np.zeros(int(sr * 0.38), dtype=a.dtype)]
    audio = np.concatenate([np.zeros(int(sr * 0.15), dtype=chunks[0].dtype)] + chunks)
    fade = int(sr * 0.04); audio[-fade:] *= np.linspace(1, 0, fade)
    sf.write(os.path.join(out, name), audio * 0.9, sr, format="MP3", compression_level=0.7)
    cache[name] = spoken
    if i % 25 == 0: json.dump(cache, open(cache_path, "w"))
    manifest[slug(item["id"])] = name
    print(f"{i+1:4d}  {item['id']}", flush=True)
json.dump(cache, open(cache_path, "w"))
json.dump(manifest, open(os.path.join(out, "manifest.json"), "w"))
