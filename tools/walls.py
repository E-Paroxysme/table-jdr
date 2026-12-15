#!/usr/bin/env python3
"""Détection des murs et portes sur une carte de donjon.
Usage : walls.py image.png taille_case offX offY  ->  JSON sur la sortie standard
  { "style": "roche"|"murs noirs", "walls": [[x1,y1,x2,y2],...], "doors": [[x1,y1,x2,y2],...] }
Coordonnées en pixels de l'image (= coordonnées carte de l'application)."""
import sys, json
import cv2
import numpy as np


def K(k):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))


def grid_mask(shape, per, ox, oy, w=2):
    h, wd = shape
    m = np.zeros(shape, bool)
    x = ox % per
    while x < wd:
        m[:, max(0, int(x) - w // 2):int(x) + w // 2 + 1] = True
        x += per
    y = oy % per
    while y < h:
        m[max(0, int(y) - w // 2):int(y) + w // 2 + 1, :] = True
        y += per
    return m


def remove_small(mask, min_area):
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask)
    keep = st[:, cv2.CC_STAT_AREA] >= min_area
    keep[0] = False
    return (keep[lab] * 255).astype(np.uint8)


def analyse(path, cell, ox, oy):
    im = cv2.imread(path)
    if im is None:
        raise SystemExit('image illisible')
    hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV)
    V = cv2.GaussianBlur(hsv[:, :, 2], (5, 5), 0).astype(np.int32)
    S = hsv[:, :, 1].astype(np.int32)
    g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32)
    k = max(3, int(cell * 0.15)) | 1
    style = 'roche' if ((V < 125) & (S < 90)).mean() > 0.30 else 'murs noirs'

    if style == 'murs noirs':
        block = ((V < 45) * 255).astype(np.uint8)
        block = cv2.morphologyEx(block, cv2.MORPH_OPEN, K(max(3, int(cell * 0.12)) | 1))
        n, lab, st, _ = cv2.connectedComponentsWithStats(block)
        longest = np.maximum(st[:, cv2.CC_STAT_WIDTH], st[:, cv2.CC_STAT_HEIGHT])
        area = st[:, cv2.CC_STAT_AREA]
        fill = area / np.maximum(st[:, cv2.CC_STAT_WIDTH] * st[:, cv2.CC_STAT_HEIGHT], 1)
        shortest = np.minimum(st[:, cv2.CC_STAT_WIDTH], st[:, cv2.CC_STAT_HEIGHT])
        walls_like = (longest > 0.9 * cell) & (area > 0.2 * cell * cell)
        pillars = (fill > 0.85) & (shortest > 0.35 * cell) & (longest < 1.5 * cell)  # piliers carrés (pas les trous ronds)
        keep = walls_like | pillars
        keep[0] = False
        block = (keep[lab] * 255).astype(np.uint8)
        # écarte les formes « déchiquetées » (ombres d'arbres, rochers) : un mur a des bords droits
        cnts, _ = cv2.findContours(block, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        for c in cnts:
            p = cv2.approxPolyDP(c, cell * 0.04, True).reshape(-1, 2).astype(np.float32)
            d = np.roll(p, -1, axis=0) - p
            L = np.hypot(d[:, 0], d[:, 1])
            ang = np.degrees(np.arctan2(np.abs(d[:, 1]), np.abs(d[:, 0])))
            straight = L[(ang < 12) | (ang > 78)].sum() / max(L.sum(), 1)
            if straight < 0.55:
                cv2.drawContours(block, [c], -1, 0, -1)
    else:
        rock = ((((V < 125) & (S < 90)) | (V < 95)) * 255).astype(np.uint8)
        block = cv2.morphologyEx(rock, cv2.MORPH_OPEN, K(k))
        block = cv2.morphologyEx(block, cv2.MORPH_CLOSE, K(k))
        # zones claires sans quadrillage (taches dans la roche) -> roche
        line = np.abs(g - cv2.blur(g, (5, 5)))
        gm = grid_mask(g.shape, cell, ox, oy)
        free = (255 - block)
        n, lab, st, _ = cv2.connectedComponentsWithStats(free)
        on_s = np.bincount(lab[gm], weights=line[gm], minlength=n)
        on_c = np.bincount(lab[gm], minlength=n)
        off_s = np.bincount(lab[~gm], weights=line[~gm], minlength=n)
        off_c = np.bincount(lab[~gm], minlength=n)
        on = on_s / np.maximum(on_c, 1)
        off = off_s / np.maximum(off_c, 1)
        fake = (st[:, cv2.CC_STAT_AREA] < 40 * cell * cell) & (on < 1.4 * off)
        fake[0] = False
        block[fake[lab]] = 255
        # petits éléments sombres isolés (meubles, gravats) -> libres
        block = remove_small(block, 2 * cell * cell)

    walls = []
    cnts, _ = cv2.findContours(block, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    for c in cnts:
        if cv2.contourArea(c) < 0.3 * cell * cell:
            continue
        # murs noirs fins : simplification plus douce, sinon les contours se referment en triangles
        eps = cell * (0.04 if style == 'murs noirs' else 0.12)
        p = cv2.approxPolyDP(c, eps, True).reshape(-1, 2)
        for i in range(len(p)):
            a, b = p[i], p[(i + 1) % len(p)]
            walls.append([int(a[0]), int(a[1]), int(b[0]), int(b[1])])

    # portes : rectangles blancs allongés qui ferment un passage
    white = (((hsv[:, :, 2] > 232) & (S < 40)) * 255).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(white)
    H, W = block.shape
    doors = []
    for i in range(1, n):
        x, y, w, h, a = st[i]
        L, Wd = max(w, h), min(w, h)
        if not (0.25 * cell < L < 1.2 * cell and Wd < 0.45 * cell and L > 1.8 * Wd and a > 0.6 * w * h):
            continue
        cx, cy = x + w / 2, y + h / 2
        c = int(cell)
        win = S[max(0, int(cy) - c):int(cy) + c, max(0, int(cx) - c):int(cx) + c]
        if win.size and win.mean() > 55:
            continue  # reflet dans une zone colorée (lave, eau…)
        horiz = w > h

        def hit(sign):
            for d in range(int(L / 2), int(L / 2 + cell * 1.1)):
                px = int(cx + sign * d) if horiz else int(cx)
                py = int(cy) if horiz else int(cy + sign * d)
                if not (0 <= px < W and 0 <= py < H):
                    return False
                if block[py, px] or (white[py, px] and d > L / 2 + 2):
                    return True
            return False

        if hit(1) and hit(-1):
            if horiz:
                doors.append([int(x), int(cy), int(x + w), int(cy)])
            else:
                doors.append([int(cx), int(y), int(cx), int(y + h)])
    return {'style': style, 'walls': walls, 'doors': doors}


if __name__ == '__main__':
    path, cell, ox, oy = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
    print(json.dumps(analyse(path, cell, ox, oy)))
