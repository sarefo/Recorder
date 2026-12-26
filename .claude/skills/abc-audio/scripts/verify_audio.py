#!/usr/bin/env python3
"""Closed-loop ABC-to-audio verification: MIDI gap audit, WAV synth, chroma diff.

1. Exports an ABC file to MIDI via abc-new-tune's abc_to_midi.mjs (or reads an
   existing --midi), honoring Track 0's 0xFF 0x51 tempo meta events accurately.
2. Audits Track 1 (melody) for unintended gaps and Track 2 (chords) for silent
   abcjs volta/barline chord dropouts.
3. Synthesizes a clean mono WAV (bright melody + balanced chord pad) you can
   listen to directly with read_file.
4. Optionally compares section-by-section chroma cosine similarity against the
   original recording WAV (at its calibrated A4), flagging low-scoring bars.

Usage:
  py verify_audio.py abc/film/poledouris/flesh and blood.abc ^
      --wav out_synth.wav --max-chord-gap 0.85 ^
      --orig part1_mono.wav --a4 441.53 ^
      --section "Prelude:7.0:0.0:25.0" ^
      --section "Allegro A:34.72:26.05:12.5"
"""

import argparse
import os
import struct
import subprocess
import tempfile
import wave
from pathlib import Path
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[4]
ABC_TO_MIDI = REPO_ROOT / ".claude" / "skills" / "abc-new-tune" / "scripts" / "abc_to_midi.mjs"


def parse_midi(path):
    """Minimal SMF parser returning (track_idx, t_on, t_off, midi_pitch, vel)."""
    data = Path(path).read_bytes()
    if data[:4] != b'MThd':
        raise ValueError(f"Not a Standard MIDI file: {path}")
    hlen = struct.unpack('>I', data[4:8])[0]
    _fmt, ntracks, div = struct.unpack('>HHH', data[8:14])
    pos = 8 + hlen
    tempos = []  # (tick, us_per_quarter) — do NOT seed (0, 500000) before parsing!
    tracks_events = []

    for _ in range(ntracks):
        if data[pos:pos + 4] != b'MTrk':
            raise ValueError("Corrupt MIDI track header")
        tlen = struct.unpack('>I', data[pos + 4:pos + 8])[0]
        end = pos + 8 + tlen
        p = pos + 8
        tick = 0
        running = None
        evs = []
        while p < end:
            v = 0
            while True:
                b = data[p]; p += 1
                v = (v << 7) | (b & 0x7F)
                if not (b & 0x80):
                    break
            tick += v
            b = data[p]
            if b & 0x80:
                status = b; p += 1
                if status < 0xF0:
                    running = status
            else:
                status = running
            if status == 0xFF:
                mtype = data[p]; p += 1
                mlen = 0
                while True:
                    b = data[p]; p += 1
                    mlen = (mlen << 7) | (b & 0x7F)
                    if not (b & 0x80):
                        break
                mdata = data[p:p + mlen]; p += mlen
                if mtype == 0x51 and mlen == 3:
                    us = (mdata[0] << 16) | (mdata[1] << 8) | mdata[2]
                    tempos.append((tick, us))
            elif status in (0xF0, 0xF7):
                mlen = 0
                while True:
                    b = data[p]; p += 1
                    mlen = (mlen << 7) | (b & 0x7F)
                    if not (b & 0x80):
                        break
                p += mlen
            else:
                hi = status & 0xF0
                if hi in (0xC0, 0xD0):
                    p += 1
                else:
                    d1, d2 = data[p], data[p + 1]; p += 2
                    if hi == 0x90 and d2 > 0:
                        evs.append((tick, 'on', d1, d2))
                    elif hi == 0x80 or (hi == 0x90 and d2 == 0):
                        evs.append((tick, 'off', d1, 0))
        tracks_events.append(evs)
        pos = end

    tempos.sort(key=lambda x: x[0])
    if not tempos or tempos[0][0] > 0:
        tempos.insert(0, (0, 500000))

    def tick_to_sec(tk):
        sec = 0.0
        last_t = 0
        last_us = tempos[0][1]
        for tt, us in tempos:
            if tt > tk:
                break
            sec += (tt - last_t) * (last_us / 1e6) / div
            last_t, last_us = tt, us
        sec += (tk - last_t) * (last_us / 1e6) / div
        return sec

    notes = []
    for ti, evs in enumerate(tracks_events):
        active = {}
        for tk, kind, pitch, vel in evs:
            t = tick_to_sec(tk)
            if kind == 'on':
                active[pitch] = (t, vel)
            elif kind == 'off' and pitch in active:
                t0, v0 = active.pop(pitch)
                if t > t0:
                    notes.append((ti, t0, t, pitch, v0))
    return notes, tempos


def audit_gaps(notes, max_mel_gap=0.05, max_chord_gap=0.85, chord_after=0.0):
    mel = sorted([(t0, t1, p) for ti, t0, t1, p, _ in notes if ti == 1])
    chd = sorted([(t0, t1, p) for ti, t0, t1, p, _ in notes if ti >= 2])

    mel_gaps = []
    for i in range(1, len(mel)):
        g = mel[i][0] - mel[i - 1][1]
        if g > max_mel_gap:
            mel_gaps.append((mel[i - 1][1], mel[i][0], g))

    ch_starts = sorted(set(round(t0, 3) for t0, _, _ in chd if t0 >= chord_after))
    chd_gaps = []
    for i in range(1, len(ch_starts)):
        dt = ch_starts[i] - ch_starts[i - 1]
        if dt > max_chord_gap:
            chd_gaps.append((ch_starts[i - 1], ch_starts[i], dt))

    return mel, chd, mel_gaps, chd_gaps


def synthesize_wav(notes, wav_out, sr=22050):
    dur = max(t1 for _, _, t1, _, _ in notes) + 0.4
    y = np.zeros(int(dur * sr), dtype=np.float64)
    for ti, t0, t1, pitch, _vel in notes:
        i0 = int(t0 * sr)
        i1 = min(len(y), int(t1 * sr))
        if i1 <= i0:
            continue
        t = np.arange(i1 - i0) / sr
        f = 440.0 * (2.0 ** ((pitch - 69) / 12.0))
        if ti == 1:
            sig = 0.65 * np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t) + 0.12 * np.sin(6 * np.pi * f * t)
            amp = 0.30
        else:
            sig = 0.75 * np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t)
            amp = 0.16
        env = np.ones_like(t)
        att = min(int(0.012 * sr), max(1, len(t) // 3))
        rel = min(int(0.035 * sr), max(1, len(t) // 3))
        env[:att] = np.linspace(0.0, 1.0, att)
        env[-rel:] = np.linspace(1.0, 0.0, rel)
        y[i0:i1] += amp * env * sig
    y /= (np.max(np.abs(y)) + 1e-9)
    with wave.open(wav_out, 'wb') as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes((y * 28000).astype(np.int16).tobytes())
    return sr, y


def load_mono_wav(path):
    with wave.open(path, 'rb') as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        raw = wf.readframes(wf.getnframes())
    x = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return sr, x


def chroma_seq(x, sr, a4=440.0, hop_s=0.10):
    n_fft = 1 << (int(sr * 0.20) - 1).bit_length()
    hop = max(1, int(sr * hop_s))
    win = np.hanning(n_fft)
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    bins = [[] for _ in range(12)]
    for m in range(48, 88):
        f0 = a4 * (2.0 ** ((m - 69) / 12.0))
        fl = f0 * (2.0 ** (-0.4 / 12.0))
        fh = f0 * (2.0 ** (0.4 / 12.0))
        bins[m % 12].extend(np.where((freqs >= fl) & (freqs <= fh))[0].tolist())
    bins = [np.array(sorted(set(b)), dtype=int) for b in bins]
    out = []
    for pos in range(0, len(x) - n_fft, hop):
        mag = np.abs(np.fft.rfft(x[pos:pos + n_fft] * win))
        c = np.array([np.sqrt(np.sum(mag[b] ** 2)) if len(b) else 0.0 for b in bins])
        n = np.linalg.norm(c)
        if n > 1e-9:
            c /= n
        out.append(c)
    return np.array(out)


def compare_sections(orig_wav, a4_orig, synth_sr, synth_y, sections, bar_sec=1.58):
    sr1, x1 = load_mono_wav(orig_wav)
    c1 = chroma_seq(x1, sr1, a4=a4_orig, hop_s=0.10)
    c2 = chroma_seq(synth_y, synth_sr, a4=440.0, hop_s=0.10)
    bar_frames = max(4, int(round(bar_sec * 10)))

    print("\n=== Chroma Cosine Similarity (Original vs. Synthesized ABC) ===")
    for spec in sections:
        name, o_t0, s_t0, dur = spec.split(':')
        o_t0, s_t0, dur = float(o_t0), float(s_t0), float(dur)
        si = int(round(s_t0 * 10))
        L = min(int(round(dur * 10)), len(c2) - si)
        if L <= 2:
            print(f"  {name:24s} | skipped (outside synth length)")
            continue
        best_corr, best_dt = -1.0, 0.0
        for dt in np.linspace(-1.5, 1.5, 31):
            oi = int(round((o_t0 + dt) * 10))
            if oi < 0 or oi + L > len(c1):
                continue
            m = float(np.mean(np.sum(c1[oi:oi + L] * c2[si:si + L], axis=1)))
            if m > best_corr:
                best_corr, best_dt = m, float(dt)
        oi = int(round((o_t0 + best_dt) * 10))
        sims = np.sum(c1[oi:oi + L] * c2[si:si + L], axis=1)
        bar_sims = [float(np.mean(sims[k:k + bar_frames]))
                    for k in range(0, max(1, len(sims) - bar_frames // 2), bar_frames)]
        lows = [(k + 1, f"{v:.2f}") for k, v in enumerate(bar_sims) if v < 0.65]
        print(f"  {name:24s} | mean_cos={best_corr:.3f} (dt={best_dt:+.1f}s) | low bars(<0.65): {lows}")


def main():
    ap = argparse.ArgumentParser(description="Verify ABC transcription via MIDI gap audit, WAV synthesis, and chroma diff.")
    ap.add_argument("abc", nargs="?", help="Path to ABC file (exported to MIDI via abc_to_midi.mjs)")
    ap.add_argument("--midi", default=None, help="Existing MIDI file (skips abc_to_midi.mjs)")
    ap.add_argument("--wav", default=None, help="Output path for synthesized WAV (optional)")
    ap.add_argument("--max-mel-gap", type=float, default=0.05, help="Flag melody gaps longer than N sec (default 0.05)")
    ap.add_argument("--max-chord-gap", type=float, default=0.85, help="Flag chord onset gaps longer than N sec (default 0.85)")
    ap.add_argument("--chord-after", type=float, default=0.0, help="Only check chord gaps starting at or after N sec")
    ap.add_argument("--orig", default=None, help="Original recording WAV for chroma comparison")
    ap.add_argument("--a4", type=float, default=440.0, help="Original recording A4 frequency in Hz")
    ap.add_argument("--bar", type=float, default=1.58, help="Bar duration in seconds for per-bar chroma reporting")
    ap.add_argument("--section", action="append", default=[],
                    help="Section comparison 'Name:orig_t0:synth_t0:dur' (repeatable)")
    args = ap.parse_args()

    if not args.midi and not args.abc:
        ap.error("Provide either an ABC path or --midi")

    tmp_mid = None
    mid_path = args.midi
    if not mid_path:
        fd, tmp_mid = tempfile.mkstemp(suffix=".mid")
        os.close(fd)
        subprocess.run(["node", str(ABC_TO_MIDI), args.abc, tmp_mid], check=True)
        mid_path = tmp_mid

    try:
        notes, tempos = parse_midi(mid_path)
        bpm0 = 60e6 / tempos[0][1]
        dur = max(t1 for _, _, t1, _, _ in notes)
        mel, chd, mel_gaps, chd_gaps = audit_gaps(
            notes, args.max_mel_gap, args.max_chord_gap, args.chord_after
        )
        print(f"MIDI: mel_notes={len(mel)}, chord_notes={len(chd)}, dur={dur:.2f}s, init_BPM={bpm0:.1f}")
        print(f"Melody gaps > {args.max_mel_gap:.2f}s: {len(mel_gaps)}")
        for a, b, g in mel_gaps[:12]:
            print(f"  MEL GAP:   {a:6.2f}s .. {b:6.2f}s  (gap={g:.2f}s)")
        print(f"Chord onset gaps > {args.max_chord_gap:.2f}s (t >= {args.chord_after:.1f}s): {len(chd_gaps)}")
        for a, b, g in chd_gaps[:12]:
            print(f"  CHORD GAP: {a:6.2f}s .. {b:6.2f}s  (dt={g:.2f}s)")

        if args.wav or args.orig:
            wav_path = args.wav
            tmp_wav = None
            if not wav_path:
                fd, tmp_wav = tempfile.mkstemp(suffix=".wav")
                os.close(fd)
                wav_path = tmp_wav
            try:
                sr, y = synthesize_wav(notes, wav_path)
                if args.wav:
                    print(f"Wrote synthesized WAV: {args.wav}")
                if args.orig and args.section:
                    compare_sections(args.orig, args.a4, sr, y, args.section, args.bar)
            finally:
                if tmp_wav and os.path.exists(tmp_wav):
                    os.remove(tmp_wav)
    finally:
        if tmp_mid and os.path.exists(tmp_mid):
            os.remove(tmp_mid)


if __name__ == "__main__":
    main()
