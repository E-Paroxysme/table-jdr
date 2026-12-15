#!/usr/bin/env python3
"""Détection de la grille dessinée sur une ou plusieurs cartes.
Usage : grid.py image1 [image2 ...]  ->  JSON : liste de {size, offX, offY, conf} ou null (pas de grille)
Les valeurs sont en pixels de l'image d'origine."""
import sys, json
import cv2
import numpy as np


def profile(g, vertical):
    if vertical:
        d = np.abs(g - cv2.blur(g, (5, 1))); p = d.mean(axis=0)
    else:
        d = np.abs(g - cv2.blur(g, (1, 5))); p = d.mean(axis=1)
    p = p.astype(np.float32)
    return p - cv2.blur(p.reshape(1, -1), (61, 1)).ravel()


def autocorr(p, lo, hi):
    c = p - p.mean(); n = len(c)
    f = np.fft.rfft(c, 2 * n)
    ac = np.fft.irfft(f * np.conj(f))[:n]
    ac /= ac[0] + 1e-9
    hi = min(hi, n // 3)
    if hi <= lo + 2:
        return lo, 0.0
    lag = lo + int(np.argmax(ac[lo:hi]))
    for div in (2, 3):
        i = int(round(lag / div))
        if i >= lo and ac[i - 1:i + 2].max() > 0.8 * ac[lag]:
            lag = i - 1 + int(np.argmax(ac[i - 1:i + 2]))
            break
    return lag, float(ac[lag])


def folded(p, per, nb=64):
    idx = (((np.arange(len(p)) % per) / per) * nb).astype(int)
    s = np.bincount(idx, weights=p, minlength=nb); c = np.bincount(idx, minlength=nb)
    return s / np.maximum(c, 1)


def refine(p, lag):
    best = (-1e9, lag, 0.0)
    for per in np.arange(lag - 1.5, lag + 1.5, 0.02):
        f = folded(p, per); k = f.max() - np.median(f)
        if k > best[0]:
            best = (k, per, f.argmax() / len(f) * per)
    return best[1], best[2]


def halve(p, per, off):
    while per / 2 >= 12:
        f = folded(p, per); nb = len(f); med = np.median(f)
        i0 = int(off / per * nb) % nb; i1 = (i0 + nb // 2) % nb
        a = max(f[(i0 + d) % nb] for d in (-1, 0, 1)) - med
        b = max(f[(i1 + d) % nb] for d in (-2, -1, 0, 1, 2)) - med
        if b > 0.45 * a:
            per, off = refine(p, per / 2)
        else:
            break
    return per, off


def width_px(p, per):
    f = folded(p, per); med = np.median(f); mx = f.max()
    return (f - med > 0.5 * (mx - med)).sum() / len(f) * per


def detect(path):
    im = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if im is None:
        return None
    k = min(1.0, 1600 / max(im.shape))
    g = cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA).astype(np.float32) if k < 1 else im.astype(np.float32)
    px, py = profile(g, True), profile(g, False)
    lx, sx = autocorr(px, 12, 250); ly, sy = autocorr(py, 12, 250)
    perx, offx = refine(px, lx); pery, offy = refine(py, ly)
    perx, offx = halve(px, perx, offx); pery, offy = halve(py, pery, offy)
    conf = min(sx, sy)
    w = max(width_px(px, perx), width_px(py, pery))
    if not (conf > 0.3 and abs(perx - pery) < 0.03 * perx and w < 7):
        return None
    size = (perx + pery) / 2 / k
    return {'size': round(size, 3), 'offX': round((offx / k) % size, 2), 'offY': round((offy / k) % size, 2), 'conf': round(conf, 3)}


if __name__ == '__main__':
    print(json.dumps([detect(p) for p in sys.argv[1:]]))
