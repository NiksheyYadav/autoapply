#!/usr/bin/env python3
"""
Sound for the Atlas launch video: the score plus sound design synced to the on-screen events.

  python3 audio/build_audio.py            ->  out/launch-audio.wav  (48 kHz stereo, -14 LUFS, 52.4 s)

The score (audio/atlas-score.mp3) is an instrumental track generated for this video: 136 BPM, G# major.
It is digital silence until 5.27 s and then drops, which is the moment "Meet Atlas" lands on screen. This
script writes everything around it, from scratch with numpy (no samples, no extra dependencies):

  * 0 to 5.2 s    the tension intro: sub drone, a pulse that speeds up into the drop, a riser, a tick per tab
  * 5.27 s        the impact under the drop
  * every scene   a soft whoosh on each blur-out, a pop or ping on each UI event (chips, checks, clicks,
                  route stops), key clicks while the draft message types, stamps on the three rules
  * 45 to 52 s    the closing riser, the "Get in line" hit, the queue dots, the final chime

Every time below is an absolute second in timeline.js, so if the timeline changes, change it here too.
All pitched sounds are tuned to the score's key (Ab major) so they sit with the music instead of fighting it.
"""
import subprocess
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / 'out'
OUT.mkdir(exist_ok=True)

SR = 48000
DUR = 52.4
N = int(SR * DUR)
DROP = 5.274          # first audible sample of the score
BEAT = 60 / 136       # the score's tempo

rng = np.random.default_rng(1905)  # fixed seed: the same sounds on every run

# Ab major, in Hz
AB1, AB2, EB3 = 51.913, 103.826, 155.563
AB4, C5, EB5, AB5 = 415.305, 523.251, 622.254, 830.609
BB5, C6, EB6, F6, AB6 = 932.328, 1046.502, 1244.508, 1396.913, 1661.219
SCALE = [AB5, BB5, C6, EB6, F6, AB6]

buf = np.zeros((2, N))


# ------------------------------------------------------------------ helpers
def t_(dur):
    return np.arange(int(dur * SR)) / SR


def place(t, sig, gain=1.0, pan=0.0):
    """Add a mono (n,) or stereo (2, n) sound at time t. pan: -1 left .. 1 right (constant power)."""
    i = int(round(t * SR))
    if sig.ndim == 1:
        a = (pan + 1) * np.pi / 4
        sig = np.vstack([sig * np.cos(a), sig * np.sin(a)])
    if i >= N or i + sig.shape[1] <= 0:
        return
    n = min(sig.shape[1], N - i)
    buf[:, i:i + n] += gain * sig[:, :n]


def env(dur, tau, atk=0.003):
    t = t_(dur)
    return np.exp(-t / tau) * np.minimum(1.0, t / atk)


def band(x, lo, hi):
    """Smooth zero-phase band-pass (4th-order-ish magnitude) done in the frequency domain."""
    X = np.fft.rfft(x)
    f = np.maximum(np.fft.rfftfreq(len(x), 1 / SR), 1e-3)
    H = 1 / (1 + (lo / f) ** 4) / (1 + (f / hi) ** 4)
    return np.fft.irfft(X * H, len(x))


def thud(dur=0.5, f0=95.0, f1=AB1, tau=0.16):
    t = t_(dur)
    f = f1 + (f0 - f1) * np.exp(-t / 0.07)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(dur, tau)


def tick(dur=0.02, lo=1500, hi=9000):
    x = band(rng.standard_normal(int(dur * SR)), lo, hi)
    return x / (np.abs(x).max() + 1e-9) * env(dur, dur / 4, 0.0004)


def pop(freq, dur=0.16, tau=0.045):
    t = t_(dur)
    f = freq * (1 + 0.04 * np.exp(-t / 0.02))
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) + 0.25 * np.sin(2 * ph)) * env(dur, tau, 0.002) / 1.25


def chime(freqs, dur=1.6):
    """Bell-ish: each pitch gets inharmonic partials that die away at different speeds."""
    out = np.zeros(int(dur * SR))
    t = t_(dur)
    for k, f in enumerate(freqs):
        for mult, amp, tau in ((1.0, 1.0, 0.55), (2.01, 0.38, 0.28), (2.76, 0.22, 0.16), (5.4, 0.08, 0.08)):
            out += amp * np.sin(2 * np.pi * f * mult * t + k) * np.exp(-t / tau)
    out *= np.minimum(1.0, t / 0.003)
    return out / (np.abs(out).max() + 1e-9)


def swept_noise(dur, f0, f1, q=1.4):
    """Band of noise whose centre glides f0 -> f1 (octave-wide gaussian), decorrelated left/right."""
    n = int(dur * SR)
    blk, hop = 2048, 1024
    win = np.sqrt(np.hanning(blk))
    fr = np.fft.rfftfreq(blk, 1 / SR)
    out = np.zeros((2, n + blk))
    for ch in range(2):
        nz = rng.standard_normal(n + blk)
        for s in range(0, n, hop):
            fc = f0 * (f1 / f0) ** min(1.0, s / max(1, n))
            H = np.exp(-0.5 * (np.log2(np.maximum(fr, 1.0) / fc) * q) ** 2)
            out[ch, s:s + blk] += np.fft.irfft(np.fft.rfft(nz[s:s + blk] * win) * H, blk) * win
    out = out[:, :n]
    return out / (np.abs(out).max() + 1e-9)


def whoosh(dur=0.6, f0=500, f1=3500, gain=1.0):
    n = int(dur * SR)
    return swept_noise(dur, f0, f1) * (np.sin(np.pi * np.arange(n) / n) ** 2) * gain


def glide(dur, f0, f1, curve=1.0):
    t = np.arange(int(dur * SR)) / (dur * SR)
    f = f0 * (f1 / f0) ** (t ** curve)
    return np.sin(2 * np.pi * np.cumsum(f) / SR)


def boom(dur=2.0):
    """Impact: a sub thump, a low rumble and a short bright crash."""
    sub = thud(dur, 70, AB1, tau=0.45) * 1.0
    rumble = band(rng.standard_normal(int(dur * SR)), 25, 140) * env(dur, 0.5, 0.004)
    rumble /= np.abs(rumble).max() + 1e-9
    crash = band(rng.standard_normal(int(dur * SR)), 2500, 14000) * env(dur, 0.32, 0.001)
    crash /= np.abs(crash).max() + 1e-9
    out = sub * 0.85 + rumble * 0.4 + crash * 0.35
    return out / (np.abs(out).max() + 1e-9)


# ------------------------------------------------------------------ 0 to 5.27: the tension intro
t0, t1 = 0.0, DROP - 0.13            # a hush before the drop
n = int((t1 - t0) * SR)
tt = np.arange(n) / SR
swell = (tt / (t1 - t0)) ** 1.6
drone = (np.sin(2 * np.pi * AB1 * tt) + 0.5 * np.sin(2 * np.pi * AB2 * tt + 0.7) + 0.22 * np.sin(2 * np.pi * EB3 * tt)) * swell
drone *= np.minimum(1.0, (t1 - t0 - tt) / 0.08)       # clean cut into the hush
place(t0, drone / np.abs(drone).max(), 0.2)

# the pulse: a sub heartbeat on the score's beat grid that gets louder and doubles up into the drop
for k in range(1, 9):
    tb = DROP - k * BEAT
    if tb > 2.2:
        place(tb, thud(0.32, 90, AB1, 0.1), 0.07 + 0.03 * (9 - k))
for k in range(1, 5):
    tb = DROP - BEAT / 2 - (k - 1) * BEAT
    if tb > 3.3:
        place(tb, thud(0.2, 80, AB1, 0.07), 0.1)

# the riser into the drop
place(2.9, swept_noise(DROP - 0.13 - 2.9, 260, 7500, q=1.1) * (t_(DROP - 0.13 - 2.9) / (DROP - 0.13 - 2.9)) ** 2.4, 0.3)
place(3.4, glide(DROP - 0.13 - 3.4, 207.65, 1661.2, 1.5) * (t_(DROP - 0.13 - 3.4) / (DROP - 0.13 - 3.4)) ** 2, 0.07)

# 24 browser tabs pop in (0.15 + i*0.075 in timeline.js)
for i in range(24):
    place(0.15 + i * 0.075 + 0.1, pop(SCALE[(i * 5) % len(SCALE)] * (0.5 if i % 4 == 0 else 1.0), 0.13, 0.035),
          0.05 + 0.002 * i, pan=float(np.sin(i * 2.399)) * 0.75)
# "200 tabs open." / "14 spreadsheets." / "No idea where you stand."
place(0.45 + 0.08, thud(0.55, 100, AB1, 0.2), 0.3)
place(1.45 + 0.08, thud(0.55, 100, AB1, 0.2), 0.33)
place(2.85 + 0.1, thud(0.8, 110, AB1, 0.3), 0.42)
place(2.85 + 0.1, band(rng.standard_normal(int(0.9 * SR)), 60, 600) * env(0.9, 0.3), 0.05)

# the drop
place(DROP, boom(2.2), 0.95)
place(DROP + 0.03, whoosh(0.9, 6000, 700), 0.25)           # air rushing out
for k in range(3):                                          # the route's mark draws (4.6 to 5.8): a glint
    place(DROP + 0.05 + 0.18 * k, pop([AB5, EB6, AB6][k], 0.4, 0.12), 0.07)

# ------------------------------------------------------------------ transitions and HUD
for tout in (8.6, 16.15, 25.75, 33.95, 40.15, 45.35):       # each scene's blur-out
    place(tout - 0.05, whoosh(0.75, 450, 4200), 0.2)
route_stops = [(9.2, AB5), (16.7, C6), (26.2, EB6), (34.2, AB6)]   # HUD dots light up: Resume, Match, Apply, Reach out
for ts, f in route_stops:
    place(ts, pop(f, 0.5, 0.14), 0.12)
    place(ts, chime([f], 1.1), 0.05)
place(6.2, glide(1.0, 330, 1320, 1.0) * np.sin(np.pi * t_(1.0) / 1.0) ** 2, 0.045)   # route track draws
for a, b in ((15.2, 16.9), (24.8, 26.4), (32.8, 34.4)):                           # route fill between stops
    place(a, swept_noise(b - a, 700, 2400) * np.sin(np.pi * np.arange(int((b - a) * SR)) / int((b - a) * SR)) ** 2, 0.06)
for th in (9.35, 16.55, 25.95, 34.15):                                            # headings land
    place(th + 0.05, thud(0.45, 140, 70, 0.12), 0.22)
    place(th + 0.05, tick(0.03, 800, 6000), 0.06)

# ------------------------------------------------------------------ S3: resume
place(9.6, whoosh(0.7, 500, 2200), 0.1)
place(10.6, glide(1.9, AB4, AB5, 1.0) * np.sin(np.pi * t_(1.9) / 1.9) ** 2, 0.045)
place(10.6, swept_noise(1.9, 1100, 3600) * np.sin(np.pi * t_(1.9) / 1.9) ** 2, 0.07)
for ts, f in ((11.4, EB6), (11.6, AB6), (11.95, EB6)):                             # lines highlighted by the scan
    place(ts, pop(f, 0.3, 0.08), 0.09)
place(11.1, whoosh(0.5, 700, 2600), 0.09)
for i in range(6):                                                                  # skill chips
    place(11.7 + i * 0.2 + 0.05, pop(SCALE[i], 0.2, 0.06), 0.1, pan=-0.3 + 0.12 * i)
place(13.5, glide(1.3, 523.25, 1046.5, 1.2), 0.05)                                  # the ATS ring fills
place(14.8, chime([AB5, EB6], 1.8), 0.17)

# ------------------------------------------------------------------ S4: matches
for i in range(4):
    t0c = 17.0 + i * 0.42
    place(t0c, whoosh(0.4, 900, 3200), 0.1)
    place(t0c + 0.35 + 1.3, pop([C6, EB6, F6, AB6][i], 0.25, 0.07), 0.08, pan=0.15)
    for k in range(2):                                                              # the two reason pills
        place(t0c + 0.9 + k * 0.18 + 0.05, tick(0.02, 2000, 8000), 0.07)
place(17.0 + 0.35 + 1.3, chime([AB5, C6, EB6], 2.0), 0.2)                           # 92: the top match
place(22.0, glide(0.7, 880, 440, 1.0) * np.sin(np.pi * t_(0.7) / 0.7) ** 2, 0.045)   # the others dim

# ------------------------------------------------------------------ S5: apply
place(26.2, whoosh(0.6, 600, 2600), 0.1)
for ts, f in ((27.1, AB5), (27.5, C6), (27.9, EB6)):                                # three checks
    place(ts + 0.05, pop(f, 0.25, 0.07), 0.1)
place(28.4 + 0.1, pop(AB5 / 2, 0.3, 0.09), 0.1)                                     # the button appears
place(29.0, swept_noise(1.5, 1800, 900) * np.sin(np.pi * t_(1.5) / 1.5) ** 2, 0.03)   # cursor glides
place(30.6, tick(0.025, 1200, 7000), 0.5)                                           # the click
place(30.6, thud(0.18, 150, 80, 0.04), 0.3)
place(30.62, pop(EB6, 0.5, 0.15), 0.1)
for i, (ts, f) in enumerate(((30.9, C6), (31.85, EB6), (32.8, AB6))):               # status steps
    place(ts, pop(f, 0.4, 0.12), 0.13)
place(32.8, chime([AB5, EB6, AB6], 2.0), 0.2)

# ------------------------------------------------------------------ S6: reach out
place(34.4, whoosh(0.5, 700, 2600), 0.09)
place(34.9, whoosh(0.5, 600, 2400), 0.09)
chars = 165                                                                         # the draft types 35.5 to 38.8
tk = 35.5
while tk < 38.8:
    place(tk, tick(0.014, 1800 + 1500 * float(rng.random()), 9000), 0.05 + 0.04 * float(rng.random()), pan=float(rng.random() - 0.5) * 0.4)
    tk += 0.03 + 0.03 * float(rng.random())
place(38.85, pop(EB6, 0.3, 0.08), 0.07)
for i in range(4):                                                                  # Copy / Open in mail / I sent this / "Atlas sends nothing"
    place(39.0 + i * 0.12 + 0.05, pop(SCALE[i], 0.2, 0.06), 0.09)

# ------------------------------------------------------------------ S7: the rules
place(40.4 + 0.05, pop(AB5, 0.25, 0.07), 0.07)
for ts, f in ((40.8, AB5), (41.9, C6), (43.0, EB6)):                                # a stamp for each promise
    place(ts + 0.1, thud(0.5, 120, 58, 0.14), 0.4)
    place(ts + 0.1, tick(0.03, 900, 7000), 0.18)
    place(ts + 0.12, chime([f], 1.3), 0.13)

# ------------------------------------------------------------------ S8: get in line
place(44.4, swept_noise(1.65, 300, 6500, q=1.1) * (t_(1.65) / 1.65) ** 2.2, 0.38)   # the closing riser
place(45.5, pop(AB5, 0.3, 0.09), 0.08)
place(46.1 + 0.05, boom(2.4), 0.8)                                                  # "Get in line."
place(46.1 + 0.05, whoosh(0.9, 5500, 800), 0.2)
place(47.0 + 0.1, pop(EB6, 0.25, 0.07), 0.08)
place(47.7 + 0.15, chime([C6, EB6], 1.6), 0.16)                                     # the button pops in
place(47.7 + 0.15, thud(0.3, 120, 70, 0.08), 0.2)
for i in range(13):                                                                 # the queue dots slide in
    place(48.7 + i * 0.07 + 0.05, pop(AB5 * 2 ** (i * 2 / 12 / 1.0) if i < 7 else EB6 * 2 ** ((i - 7) * 2 / 12), 0.14, 0.04), 0.07, pan=-0.5 + i * 0.08)
place(50.0, thud(1.2, 90, AB1, 0.4), 0.55)                                          # your dot pulses: the last hit
place(50.0, chime([AB4, EB5, AB5, C6], 3.2), 0.28)
place(50.0, whoosh(1.4, 6500, 900), 0.15)

# ------------------------------------------------------------------ write the SFX stem, then mix with the score
sfx = buf / max(1.0, np.abs(buf).max() / 0.95)
sfx_path = OUT / 'sfx-stem.wav'
with wave.open(str(sfx_path), 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((sfx.T * 32767).astype('<i2').tobytes())

score = HERE / 'atlas-score.mp3'
final = OUT / 'launch-audio.wav'
raw_mix = OUT / '_mix-raw.wav'
TARGET_LUFS = -14.0   # YouTube and LinkedIn both normalise to about this

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit('ffmpeg failed:\n' + r.stderr[-800:])
    return r.stderr

# 1) mix score and sound design, no dynamics processing (the intro must stay quieter than the drop)
run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(score), '-i', str(sfx_path), '-filter_complex',
     f"[0:a]aresample={SR},atrim=0:{DUR},volume=0.82[m];[1:a]aresample={SR}[s];[m][s]amix=inputs=2:normalize=0:duration=longest,atrim=0:{DUR}",
     '-ar', str(SR), '-ac', '2', '-c:a', 'pcm_f32le', str(raw_mix)])

# 2) one fixed gain so the whole piece lands on the target loudness, then a safety limiter and the fades
meas = run(['ffmpeg', '-nostats', '-hide_banner', '-i', str(raw_mix), '-af', 'ebur128=peak=true', '-f', 'null', '-'])
integrated = float(meas.rsplit('I:', 1)[1].split('LUFS')[0])
gain_db = TARGET_LUFS - integrated
run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(raw_mix), '-af',
     f"volume={gain_db:.2f}dB,alimiter=limit=0.85:attack=2:release=60:level=disabled,afade=t=in:st=0:d=0.04,afade=t=out:st={DUR - 1.3}:d=1.3",
     '-ar', str(SR), '-ac', '2', '-c:a', 'pcm_s16le', str(final)])
raw_mix.unlink()
print(f'wrote {final}  (mix was {integrated:.1f} LUFS, gain {gain_db:+.1f} dB)')
