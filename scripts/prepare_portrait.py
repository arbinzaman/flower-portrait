"""
Prepare ./her.png (and optional ./her_closed.png) for the Three.js floating petal portrait.

Outputs:
  - public/portrait_petals.json
  - output/debug/her_cutout.png
  - output/debug/importance_map.png
  - output/debug/petal_preview.png
"""

from __future__ import annotations

import json
import math
import os
import sys
import urllib.request
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
HER_PATH = ROOT / "her.png"
HER_CLOSED_PATH = ROOT / "her_closed.png"
MODELS_DIR = ROOT / "scripts" / "models"
DEBUG_DIR = ROOT / "output" / "debug"
OUT_JSON = ROOT / "public" / "portrait_petals.json"

TOTAL_PETALS = 7857
CANVAS_W = 900
CANVAS_H = 1080

MODEL_URLS = [
    (
        "isnet-general-use.onnx",
        "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx",
        1024,
        "isnet",
    ),
    (
        "u2net.onnx",
        "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx",
        320,
        "u2net",
    ),
]


def ensure_model() -> tuple[Path, int, str]:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    for filename, url, input_size, kind in MODEL_URLS:
        path = MODELS_DIR / filename
        if path.exists() and path.stat().st_size > 1_000_000:
            print(f"[model] Using cached {path.name} ({path.stat().st_size / 1e6:.1f} MB)")
            return path, input_size, kind
        try:
            print(f"[model] Downloading {filename} from {url} ...")
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=120) as resp, open(path, "wb") as f:
                total = int(resp.headers.get("Content-Length", 0))
                done = 0
                last_pct = -1
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    f.write(chunk)
                    done += len(chunk)
                    if total > 0:
                        pct = int(done * 100 / total)
                        if pct >= last_pct + 20:
                            print(f"[model]   {pct}% ({done / 1e6:.1f}/{total / 1e6:.1f} MB)")
                            last_pct = pct
            if path.stat().st_size > 1_000_000:
                print(f"[model] Downloaded {path.name} ({path.stat().st_size / 1e6:.1f} MB)")
                return path, input_size, kind
        except Exception as e:
            print(f"[model] Failed {filename}: {e}")
            if path.exists():
                path.unlink()
    raise RuntimeError("Could not download any segmentation ONNX model.")


def predict_alpha(rgb: np.ndarray, model_path: Path, input_size: int, kind: str) -> np.ndarray:
    h, w = rgb.shape[:2]
    sess = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    input_name = sess.get_inputs()[0].name

    resized = cv2.resize(rgb, (input_size, input_size), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    if kind == "isnet":
        norm = (resized - 0.5) / 1.0
    else:
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        norm = (resized - mean) / std

    tensor = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)
    outputs = sess.run(None, {input_name: tensor})
    pred = np.squeeze(outputs[0]).astype(np.float32)

    pmin, pmax = float(pred.min()), float(pred.max())
    if pmax - pmin > 1e-6:
        pred = (pred - pmin) / (pmax - pmin)
    else:
        pred = np.zeros_like(pred)

    alpha = cv2.resize(pred, (w, h), interpolation=cv2.INTER_CUBIC)
    alpha = np.clip(alpha, 0.0, 1.0)
    return alpha


def clean_matte_and_decontaminate(rgb: np.ndarray, alpha: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    # Keep largest connected component to remove stray background blobs
    bin_mask = (alpha > 0.22).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(bin_mask, connectivity=8)
    if num_labels > 1:
        areas = stats[1:, cv2.CC_STAT_AREA]
        keep_label = 1 + int(np.argmax(areas))
        fg_keep = (labels == keep_label).astype(np.uint8)
        # Fill small internal holes inside the subject
        fg_keep = cv2.morphologyEx(fg_keep, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
        fg_soft = cv2.GaussianBlur(fg_keep.astype(np.float32), (11, 11), 3.0)
        alpha = alpha * np.clip(fg_soft * 1.4, 0.0, 1.0)

    # Tighten slightly to remove off-white wall halo along hair edges
    alpha = np.clip((alpha - 0.14) / (0.90 - 0.14), 0.0, 1.0)
    kernel_erode = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    eroded = cv2.erode(alpha, kernel_erode, iterations=1)
    alpha = np.where(alpha < 0.96, 0.65 * eroded + 0.35 * alpha, alpha)
    alpha = np.clip(alpha, 0.0, 1.0)

    # Decontaminate bright white/beige wall spill from semi-transparent edge pixels
    rgb_f = rgb.astype(np.float32)
    sure_fg = (alpha > 0.92).astype(np.uint8)
    # Propagate sure-foreground color outward smoothly via morphological blur weighting
    num_blur = cv2.GaussianBlur(rgb_f * sure_fg[..., None], (25, 25), 9.0)
    den_blur = cv2.GaussianBlur(sure_fg.astype(np.float32), (25, 25), 9.0)[..., None]
    fg_est = np.where(den_blur > 1e-4, num_blur / np.maximum(den_blur, 1e-4), rgb_f)

    # On edge pixels where brightness is suspiciously higher than interior fg (wall halo), pull toward fg_est
    lum_orig = 0.299 * rgb_f[..., 0] + 0.587 * rgb_f[..., 1] + 0.114 * rgb_f[..., 2]
    lum_est = 0.299 * fg_est[..., 0] + 0.587 * fg_est[..., 1] + 0.114 * fg_est[..., 2]
    edge_band = np.clip((0.95 - alpha) / 0.75, 0.0, 1.0) * (alpha > 0.02).astype(np.float32)
    halo_factor = np.clip((lum_orig - lum_est - 8.0) / 55.0, 0.0, 1.0)
    pull = edge_band * halo_factor * 0.92
    clean_rgb = rgb_f * (1.0 - pull[..., None]) + fg_est * pull[..., None]
    clean_rgb = np.clip(clean_rgb, 0.0, 255.0).astype(np.uint8)
    return clean_rgb, alpha


def get_haar_classifier(filename: str) -> cv2.CascadeClassifier | None:
    try:
        cascade_dir = cv2.data.haarcascades
        path = os.path.join(cascade_dir, filename)
        if os.path.exists(path):
            clf = cv2.CascadeClassifier(path)
            if not clf.empty():
                return clf
    except Exception:
        pass
    return None


def rotate_image_and_point(img: np.ndarray, angle_deg: float):
    h, w = img.shape[:2]
    center = (w / 2.0, h / 2.0)
    mat = cv2.getRotationMatrix2D(center, angle_deg, 1.0)
    rot = cv2.warpAffine(img, mat, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    inv_mat = cv2.invertAffineTransform(mat)
    return rot, inv_mat


def detect_face_box(rgb: np.ndarray, alpha: np.ndarray) -> tuple[float, float, float, float, float]:
    """
    Robust face detector returning (cx, cy, w, h, tilt_deg) in original image coordinates.
    Works with or without OpenCV Haar XMLs using YCrCb skin clustering + neck-pinch splitting.
    """
    h, w = rgb.shape[:2]
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    face_clf = get_haar_classifier("haarcascade_frontalface_default.xml")

    if face_clf is not None:
        gray_eq = cv2.equalizeHist(gray)
        best = None
        best_score = -1.0
        for angle in [0.0, -14.0, 14.0, -24.0, 24.0]:
            if abs(angle) < 1e-3:
                g_rot, a_rot, inv_mat = gray_eq, alpha, None
            else:
                g_rot, inv_mat = rotate_image_and_point(gray_eq, angle)
                a_rot, _ = rotate_image_and_point(alpha, angle)
            faces = face_clf.detectMultiScale(
                g_rot, scaleFactor=1.08, minNeighbors=4, minSize=(int(w * 0.10), int(w * 0.10))
            )
            for (fx, fy, fw, fh) in faces:
                fcx, fcy = fx + fw * 0.5, fy + fh * 0.5
                roi_a = a_rot[max(0, fy):fy + fh, max(0, fx):fx + fw]
                if roi_a.size == 0 or float(roi_a.mean()) < 0.72:
                    continue
                pos_bonus = 1.0 - abs((fcy / h) - 0.43)
                angle_bonus = 1.0 - abs(angle) * 0.008
                score = (fw * fh) * (0.6 + 0.4 * max(0.0, pos_bonus)) * angle_bonus
                if score > best_score:
                    best_score = score
                    if inv_mat is not None:
                        orig = inv_mat @ np.array([fcx, fcy, 1.0])
                        best = (float(orig[0]), float(orig[1]), float(fw), float(fh), angle)
                    else:
                        best = (float(fcx), float(fcy), float(fw), float(fh), angle)
        if best is not None:
            print(f"[face] Haar face cx={best[0]:.1f}, cy={best[1]:.1f}, w={best[2]:.1f}, h={best[3]:.1f}, angle={best[4]:.1f}°")
            return best

    # Robust skin-based face detector (handles OpenCV 5 without Haar XMLs + tilted heads + glasses!)
    ys_fg, xs_fg = np.where(alpha > 0.45)
    fg_top = int(ys_fg.min())
    fg_bot = int(ys_fg.max())
    fg_h = max(1, fg_bot - fg_top)

    ycrcb = cv2.cvtColor(rgb, cv2.COLOR_RGB2YCrCb)
    skin = (
        (alpha > 0.65)
        & (ycrcb[..., 1] >= 132) & (ycrcb[..., 1] <= 180)
        & (ycrcb[..., 2] >= 75) & (ycrcb[..., 2] <= 130)
    )
    # Limit search strictly to head/neck region (top 44% of foreground height)
    skin[:fg_top, :] = False
    skin[min(h, fg_top + int(fg_h * 0.44)):, :] = False
    # Clean glasses rim gaps so both cheeks/eyes/forehead connect as one face region
    skin_u8 = cv2.morphologyEx(
        skin.astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))
    )
    num, labels, stats, _ = cv2.connectedComponentsWithStats(skin_u8, connectivity=8)
    if num > 1:
        best_lbl = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        face_skin = (labels == best_lbl)
        # Find vertical bounds of the head+neck skin blob
        sy, sx = np.where(face_skin)
        y_min, y_max = int(sy.min()), int(sy.max())
        blob_h = y_max - y_min
        # Detect chin/neck pinch: row in [y_min+52%..y_min+82%] with minimum horizontal width
        row_widths = face_skin.sum(axis=1)
        smooth_w = np.convolve(row_widths.astype(np.float32), np.ones(15) / 15.0, mode="same")
        search_a = y_min + int(blob_h * 0.56)
        search_b = min(y_max, y_min + int(blob_h * 0.86))
        if search_b > search_a + 10:
            # Cut slightly above neck midpoint to isolate head/face cleanly
            jaw_y = search_a + int(np.argmin(smooth_w[search_a:search_b]))
        else:
            jaw_y = y_min + int(blob_h * 0.72)

        head_mask = face_skin.copy()
        head_mask[jaw_y:, :] = False
        hy, hx = np.where(head_mask)
        if len(hx) > 500:
            # Compute principal axis (head tilt angle) from head skin points
            pts = np.column_stack([hx, hy]).astype(np.float32)
            mean = pts.mean(axis=0)
            cov = np.cov((pts - mean).T)
            eigvals, eigvecs = np.linalg.eigh(cov)
            major = eigvecs[:, int(np.argmax(eigvals))]
            if major[1] < 0:
                major = -major
            tilt_deg = float(np.clip(np.degrees(np.arctan2(major[0], major[1])), -30.0, 30.0))

            # Robust bounding box using percentiles along tilted frame
            rad = math.radians(tilt_deg)
            ca, sa = math.cos(rad), math.sin(rad)
            dx = pts[:, 0] - mean[0]
            dy = pts[:, 1] - mean[1]
            rx = dx * ca - dy * sa
            ry = dx * sa + dy * ca
            fw = float(np.percentile(rx, 98) - np.percentile(rx, 2)) * 1.12
            fh = float(np.percentile(ry, 98) - np.percentile(ry, 2)) * 1.14
            fcx = float(mean[0])
            fcy = float(mean[1])
            print(f"[face] Skin+neck-split face cx={fcx:.1f}, cy={fcy:.1f}, w={fw:.1f}, h={fh:.1f}, tilt={tilt_deg:.1f}°")
            return (fcx, fcy, fw, fh, tilt_deg)

    # Final fallback
    band = (ys_fg >= fg_top + 0.04 * fg_h) & (ys_fg <= fg_top + 0.30 * fg_h)
    fcx = float(np.median(xs_fg[band]))
    fcy = float(fg_top + 0.17 * fg_h)
    fw = float(np.percentile(xs_fg[band], 92) - np.percentile(xs_fg[band], 8)) * 0.65
    fh = fw * 1.15
    print(f"[face] Fallback face cx={fcx:.1f}, cy={fcy:.1f}, w={fw:.1f}, h={fh:.1f}")
    return (fcx, fcy, fw, fh, 0.0)


def build_crop_params(
    rgb: np.ndarray, alpha: np.ndarray, face: tuple[float, float, float, float, float]
) -> dict:
    h, w = rgb.shape[:2]
    fcx, fcy, fw, fh, angle = face

    # Find foreground bounds inside upper head-to-chest zone
    ys, xs = np.where(alpha > 0.45)
    hair_top_y = float(ys.min())
    # Keep head, hair, neck, and upper shoulders — exclude lower arms/hand/watch/waist
    crop_top = max(0.0, hair_top_y - fh * 0.14)
    crop_bottom = min(float(h), fcy + fh * 1.62)

    # Ensure nice shoulders coverage without going down to fingers/elbows
    chest_band = (ys >= fcy + fh * 0.55) & (ys <= crop_bottom)
    if np.any(chest_band):
        body_cx = float(0.5 * (np.percentile(xs[chest_band], 8) + np.percentile(xs[chest_band], 92)))
        body_span_x = float(np.percentile(xs[chest_band], 96) - np.percentile(xs[chest_band], 4))
    else:
        body_cx = fcx
        body_span_x = fw * 2.8

    # Center cleanly around face center with slight balance for flowing hair/shoulders
    crop_cx = fcx * 0.78 + body_cx * 0.22

    crop_h = crop_bottom - crop_top
    target_aspect = CANVAS_W / CANVAS_H  # 0.8333
    min_w_from_body = body_span_x * 1.05
    crop_w = max(crop_h * target_aspect, min_w_from_body)
    crop_h = crop_w / target_aspect
    crop_top = max(0.0, hair_top_y - crop_h * 0.05)
    crop_bottom = crop_top + crop_h

    x0 = crop_cx - crop_w * 0.5
    x1 = crop_cx + crop_w * 0.5
    y0 = crop_top
    y1 = crop_bottom

    return {
        "x0": x0,
        "y0": y0,
        "x1": x1,
        "y1": y1,
        "orig_w": w,
        "orig_h": h,
        "face_cx_orig": fcx,
        "face_cy_orig": fcy,
        "face_w_orig": fw,
        "face_h_orig": fh,
        "face_angle": angle,
    }


def apply_crop_to_canvas(img: np.ndarray, crop: dict, is_alpha: bool = False) -> np.ndarray:
    """Crop preserving aspect ratio strictly (zero stretching/warping), padding outside bounds."""
    x0 = int(round(crop["x0"]))
    y0 = int(round(crop["y0"]))
    x1 = int(round(crop["x1"]))
    y1 = int(round(crop["y1"]))
    cw = max(1, x1 - x0)
    ch = max(1, y1 - y0)

    if is_alpha:
        padded = np.zeros((ch, cw), dtype=img.dtype)
    else:
        padded = np.zeros((ch, cw, img.shape[2]), dtype=img.dtype)

    sx0 = max(0, x0)
    sy0 = max(0, y0)
    sx1 = min(img.shape[1], x1)
    sy1 = min(img.shape[0], y1)

    dx0 = sx0 - x0
    dy0 = sy0 - y0
    dx1 = dx0 + (sx1 - sx0)
    dy1 = dy0 + (sy1 - sy0)

    if sx1 > sx0 and sy1 > sy0:
        padded[dy0:dy1, dx0:dx1] = img[sy0:sy1, sx0:sx1]

    # Uniform scale (preserve exact aspect ratio)
    scale = min(CANVAS_W / cw, CANVAS_H / ch)
    rw = int(round(cw * scale))
    rh = int(round(ch * scale))
    interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC
    resized = cv2.resize(padded, (rw, rh), interpolation=interp)

    if is_alpha:
        canvas = np.zeros((CANVAS_H, CANVAS_W), dtype=img.dtype)
    else:
        canvas = np.zeros((CANVAS_H, CANVAS_W, img.shape[2]), dtype=img.dtype)

    ox = (CANVAS_W - rw) // 2
    oy = (CANVAS_H - rh) // 2
    canvas[oy:oy + rh, ox:ox + rw] = resized
    return canvas


def map_point_to_canvas(px: float, py: float, crop: dict) -> tuple[float, float]:
    cw = max(1.0, crop["x1"] - crop["x0"])
    ch = max(1.0, crop["y1"] - crop["y0"])
    scale = min(CANVAS_W / cw, CANVAS_H / ch)
    rw = cw * scale
    rh = ch * scale
    ox = (CANVAS_W - rw) * 0.5
    oy = (CANVAS_H - rh) * 0.5
    return ox + (px - crop["x0"]) * scale, oy + (py - crop["y0"]) * scale


def apply_organic_bottom_fade(alpha: np.ndarray, seed: int = 42) -> np.ndarray:
    """Dissolve shoulders softly into floating petals at the bottom ~17% of the canvas."""
    h, w = alpha.shape
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xn = (xx / w) * 2.0 - 1.0  # -1..1
    yn = yy / h

    # Slight arch so shoulders curve gently like a floating vignette (dissolves cleanly above fingers!)
    arch = 0.075 * (xn ** 2)
    noise = rng.normal(0.0, 1.0, (h // 12 + 1, w // 12 + 1)).astype(np.float32)
    noise = cv2.resize(noise, (w, h), interpolation=cv2.INTER_CUBIC)
    fade_start = 0.72 - arch + noise * 0.026
    fade_end = 0.90 - arch * 0.85 + noise * 0.024

    t = np.clip((yn - fade_start) / np.maximum(fade_end - fade_start, 1e-4), 0.0, 1.0)
    # Smoothstep fade
    fade = 1.0 - (t * t * (3.0 - 2.0 * t))
    # Also gently soften outer far-left/right edges if anything touches canvas border
    edge_x = np.clip((1.0 - np.abs(xn)) / 0.08, 0.0, 1.0)
    edge_x = edge_x * edge_x * (3.0 - 2.0 * edge_x)
    return alpha * fade * edge_x


def build_feature_masks_and_importance(
    rgb: np.ndarray, alpha: np.ndarray, crop: dict
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Build:
      - importance [0..1]
      - face_mask [0..1]
      - detail_mask [0..1] (eyes, brows, nose, lips, glasses frames)
      - eye_mask [0..1] (for optional closed->open eye morph)
      - glasses_mask [0..1] (thin rims & lens edges)
    """
    h, w = alpha.shape
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    gray_c = clahe.apply(gray.astype(np.uint8)).astype(np.float32)

    # Multi-scale gradients
    gx = cv2.Scharr(gray_c, cv2.CV_32F, 1, 0)
    gy = cv2.Scharr(gray_c, cv2.CV_32F, 0, 1)
    grad = np.sqrt(gx * gx + gy * gy)
    grad = grad / (np.percentile(grad[alpha > 0.3], 97) + 1e-4)
    grad = np.clip(grad, 0.0, 1.5)

    # Fine edges (captures glasses rims, eyelashes, brows, lip line, nostrils)
    edges = cv2.Canny(gray_c.astype(np.uint8), 38, 115).astype(np.float32) / 255.0
    edges_dil = cv2.GaussianBlur(edges, (7, 7), 1.8)

    # Map detected face center/size into canvas coordinates
    fcx, fcy = map_point_to_canvas(crop["face_cx_orig"], crop["face_cy_orig"], crop)
    cw = max(1.0, crop["x1"] - crop["x0"])
    ch = max(1.0, crop["y1"] - crop["y0"])
    scale = min(CANVAS_W / cw, CANVAS_H / ch)
    fw = crop["face_w_orig"] * scale
    fh = crop["face_h_orig"] * scale
    angle_rad = math.radians(crop["face_angle"])

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dx = xx - fcx
    dy = yy - fcy
    # Rotate into head-aligned local frame (u right, v down, normalized by face half-axes)
    cos_a = math.cos(angle_rad)
    sin_a = math.sin(angle_rad)
    rx = dx * cos_a - dy * sin_a
    ry = dx * sin_a + dy * cos_a
    un = rx / max(fw * 0.50, 1.0)
    vn = ry / max(fh * 0.56, 1.0)

    # Soft face ellipse (skin + forehead + chin + ears)
    face_dist = np.sqrt((un / 1.08) ** 2 + (vn / 1.10) ** 2)
    face_mask = np.clip((1.18 - face_dist) / 0.34, 0.0, 1.0)
    face_mask = face_mask * face_mask * (3.0 - 2.0 * face_mask)

    # Tighter inner face mask (features live here)
    inner_face = np.clip((1.05 - face_dist) / 0.25, 0.0, 1.0)

    # Skin/lip chroma helpers inside face
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(np.float32)
    sat = hsv[..., 1] / 255.0
    val = hsv[..., 2] / 255.0

    # Anatomical feature zones in normalized head coordinates
    # Eyes + eyebrows + round glasses frame band
    eye_band = np.exp(-(((vn + 0.14) / 0.28) ** 2)) * np.exp(-(((un) / 0.96) ** 2))
    # Tighter eye region (for optional her_closed.png morph)
    eye_left = np.exp(-(((un + 0.35) / 0.24) ** 2 + ((vn + 0.13) / 0.16) ** 2))
    eye_right = np.exp(-(((un - 0.35) / 0.24) ** 2 + ((vn + 0.13) / 0.16) ** 2))
    eye_mask = np.clip(eye_left + eye_right, 0.0, 1.0)

    # Glasses rim band (slightly wider horizontally & slightly lower than eye pupils for round frames!)
    glasses_zone = np.exp(-(((vn + 0.07) / 0.38) ** 2)) * np.exp(-(((un) / 1.12) ** 2))
    # Detect thin bright or dark rim lines inside glasses zone via top-hat + black-hat
    k_rim = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    tophat = cv2.morphologyEx(gray, cv2.MORPH_TOPHAT, k_rim)
    blackhat = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, k_rim)
    rim_raw = np.maximum(tophat * 1.45, blackhat * 0.95) / 48.0
    glasses_mask = np.clip(rim_raw * glasses_zone, 0.0, 1.0)
    glasses_mask = cv2.GaussianBlur(glasses_mask, (3, 3), 0.7)

    # Nose bridge, tip & nostrils
    nose_zone = np.exp(-(((un) / 0.32) ** 2 + ((vn - 0.20) / 0.30) ** 2))

    # Lips zone (lower center of face) + reddish saturation boost
    lip_zone = np.exp(-(((un) / 0.42) ** 2 + ((vn - 0.56) / 0.22) ** 2))
    r_ch = rgb[..., 0].astype(np.float32)
    g_ch = rgb[..., 1].astype(np.float32)
    b_ch = rgb[..., 2].astype(np.float32)
    redness = np.clip((r_ch - 0.58 * g_ch - 0.42 * b_ch) / 68.0, 0.0, 1.0)
    lip_signal = np.clip(lip_zone * (0.45 + 0.95 * redness + 0.5 * grad), 0.0, 1.0)

    # Dark feature salience (eyebrows, pupils, eyelashes, nostrils, lip crease)
    dark_salience = np.clip((0.56 - val) / 0.40, 0.0, 1.0) * inner_face

    # Combined crisp facial detail mask
    detail_mask = (
        0.55 * eye_band * (0.35 + 0.85 * np.clip(grad, 0, 1) + 0.65 * edges_dil + 0.55 * dark_salience)
        + 0.72 * glasses_mask
        + 0.48 * nose_zone * (0.28 + 0.85 * np.clip(grad, 0, 1) + 0.55 * edges_dil)
        + 0.82 * lip_signal
        + 0.40 * inner_face * edges_dil
    )
    detail_mask = np.clip(detail_mask, 0.0, 1.0)
    # Slight smooth fill so tiny dense petals cover full feature strokes cleanly
    detail_mask = np.maximum(detail_mask, cv2.GaussianBlur(detail_mask, (9, 9), 2.2) * 0.82)

    # Outer foreground silhouette edge (for crisp hair outline against dark navy sky)
    a_gx = cv2.Sobel(alpha, cv2.CV_32F, 1, 0, ksize=3)
    a_gy = cv2.Sobel(alpha, cv2.CV_32F, 0, 1, ksize=3)
    sil_edge = np.clip(np.sqrt(a_gx * a_gx + a_gy * a_gy) * 1.15, 0.0, 1.0)
    sil_edge = cv2.GaussianBlur(sil_edge, (7, 7), 1.8)

    # Final importance map [0..1]
    importance = (
        0.16
        + 0.24 * face_mask
        + 0.14 * np.clip(grad, 0.0, 1.0) * (0.4 + 0.6 * face_mask)
        + 0.12 * sat * (1.0 - face_mask * 0.6)  # saree motifs pop cleanly
        + 0.16 * sil_edge
        + 0.58 * detail_mask
    )
    importance = np.clip(importance, 0.0, 1.0) * (alpha > 0.08).astype(np.float32)

    # Restrict glasses_mask slightly to crisp rims for color enhancement later
    glasses_sharp = np.clip((glasses_mask - 0.18) / 0.55, 0.0, 1.0)
    return importance, face_mask, detail_mask, eye_mask, glasses_sharp


def tint_portrait_colors(
    rgb: np.ndarray,
    alpha: np.ndarray,
    face_mask: np.ndarray,
    detail_mask: np.ndarray,
    glasses_mask: np.ndarray,
) -> np.ndarray:
    """
    Tint toward romantic pink / magenta / gold / violet while keeping original
    light, shadow, and facial structure unmistakably recognizable.
    """
    f = rgb.astype(np.float32) / 255.0
    h, w, _ = f.shape
    lum = 0.299 * f[..., 0] + 0.587 * f[..., 1] + 0.114 * f[..., 2]

    # Spatial color wash for lush pink/gold/violet dreamy hair & shoulders feel
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xn = xx / w
    yn = yy / h

    # Palette anchors (sRGB 0..1) — vivid jewel-like romantic tones!
    hot_pink = np.array([1.00, 0.24, 0.66], dtype=np.float32)
    magenta = np.array([0.88, 0.14, 0.68], dtype=np.float32)
    violet = np.array([0.52, 0.16, 0.86], dtype=np.float32)
    electric_blue = np.array([0.28, 0.42, 0.96], dtype=np.float32)
    rose_gold = np.array([1.00, 0.72, 0.62], dtype=np.float32)
    warm_gold = np.array([1.00, 0.78, 0.24], dtype=np.float32)
    champagne = np.array([1.00, 0.91, 0.82], dtype=np.float32)
    berry_shadow = np.array([0.20, 0.04, 0.16], dtype=np.float32)
    lavender_rim = np.array([0.96, 0.88, 0.95], dtype=np.float32)

    # 1) Skin / face tint (preserves original luminance & shadow faithfully!)
    t_mid = np.clip((lum - 0.15) / 0.50, 0.0, 1.0)[..., None]
    t_hi = np.clip((lum - 0.56) / 0.36, 0.0, 1.0)[..., None]
    skin_mid = rose_gold * 0.66 + hot_pink * 0.34
    skin_ramp = berry_shadow * (1.0 - t_mid) + skin_mid * t_mid
    skin_ramp = skin_ramp * (1.0 - t_hi * 0.66) + champagne * (t_hi * 0.66)

    # Preserve original skin color strongly (62%) + romantic rose/gold tint (38%), crisper on eyes/brows/lips
    detail_keep = np.clip(detail_mask * 0.62, 0.0, 0.62)[..., None]
    skin_tint_strength = 0.38 * (1.0 - detail_keep)
    face_col = f * (1.0 - skin_tint_strength) + skin_ramp * skin_tint_strength

    # Gently enhance luminance contrast on face features (eyes, brows, nostrils, lips) without washing out
    f_lum = 0.299 * face_col[..., 0] + 0.587 * face_col[..., 1] + 0.114 * face_col[..., 2]
    target_face_lum = np.power(np.clip(lum, 0.0, 1.0), 0.90) * 1.04
    dark_feature = np.clip((0.38 - lum) / 0.24, 0.0, 1.0) * detail_mask
    target_face_lum = target_face_lum * (1.0 - dark_feature * 0.34)
    face_col = np.clip(face_col * (target_face_lum / np.maximum(f_lum, 0.03))[..., None], 0.0, 1.0)

    # 2) Hair, blouse & colorful saree drape (outside face)
    # Rich jewel-like hot pink, magenta, violet, blue-plum & glowing warm gold — matches dreamy reference!
    hue_wave = 0.5 + 0.5 * np.sin((xn - 0.15) * 6.0 - yn * 2.8)
    gold_swirl = np.clip((0.48 - xn) * 2.1, 0.0, 1.0) * np.clip((yn - 0.32) * 1.65, 0.0, 1.0)
    right_violet = np.clip((xn - 0.48) * 2.15, 0.0, 1.0)
    right_blue = np.clip((xn - 0.66) * 3.0, 0.0, 1.0) * np.clip((yn - 0.42) * 1.8, 0.0, 1.0)

    # Outer silhouette rim glow (makes dark hair silhouette sparkle pink/magenta against deep navy!)
    a_gx = cv2.Sobel(alpha, cv2.CV_32F, 1, 0, ksize=3)
    a_gy = cv2.Sobel(alpha, cv2.CV_32F, 0, 1, ksize=3)
    rim = np.clip(np.sqrt(a_gx * a_gx + a_gy * a_gy) * 1.45, 0.0, 1.0)
    rim = cv2.GaussianBlur(rim, (15, 15), 4.5)

    w_mag = np.clip(1.0 - right_violet * 0.68 - gold_swirl * 0.55 - right_blue * 0.4, 0.12, 1.0)[..., None]
    w_vio = (right_violet * 0.85)[..., None]
    w_pnk = (0.35 + hue_wave * 0.52)[..., None]
    w_gld = (gold_swirl * 0.78)[..., None]
    w_blu = (right_blue * 0.55)[..., None]

    jewel_mix = magenta * w_mag + violet * w_vio + hot_pink * w_pnk + warm_gold * w_gld + electric_blue * w_blu
    jewel_mix = jewel_mix / np.maximum(w_mag + w_vio + w_pnk + w_gld + w_blu, 1e-4)

    # Lift dark hair luminance strongly into vibrant glowing jewel petals modulated by hair strand sheen
    is_dark = np.clip((0.40 - lum) / 0.30, 0.0, 1.0)
    hair_lifted_lum = 0.34 + 0.92 * np.power(np.clip(lum, 0.0, 1.0), 0.72) + 0.32 * rim
    hair_jewel = np.clip(jewel_mix * np.clip(hair_lifted_lum, 0.28, 1.25)[..., None], 0.0, 1.0)

    # Boost saturation on jewel hair & colorful saree patterns
    hj_lum = (0.299 * hair_jewel[..., 0] + 0.587 * hair_jewel[..., 1] + 0.114 * hair_jewel[..., 2])[..., None]
    hair_jewel = np.clip(hj_lum + (hair_jewel - hj_lum) * 1.24, 0.0, 1.0)

    saree_boost = f * 0.46 + (f * 0.42 + warm_gold * 0.30 + hot_pink * 0.28) * 0.54
    saree_lum = (0.299 * saree_boost[..., 0] + 0.587 * saree_boost[..., 1] + 0.114 * saree_boost[..., 2])[..., None]
    saree_boost = np.clip(saree_lum + (saree_boost - saree_lum) * 1.38, 0.0, 1.0)

    body_col = hair_jewel * is_dark[..., None] + saree_boost * (1.0 - is_dark[..., None])

    # Blend face vs hair/body smoothly
    out = body_col * (1.0 - face_mask[..., None]) + face_col * face_mask[..., None]

    # Enhance bright glasses frames crisply & delicately toward warm champagne-lavender (no thick white clumping!)
    bright_rim = glasses_mask * np.clip((lum - 0.34) / 0.30, 0.0, 1.0)
    out = out * (1.0 - bright_rim[..., None] * 0.46) + lavender_rim * (bright_rim[..., None] * 0.46)

    return np.clip(out, 0.0, 1.0)


def sample_layer_poisson(
    rng: np.random.Generator,
    count: int,
    weight_map: np.ndarray,
    alpha: np.ndarray,
    min_dist_map: np.ndarray,
    existing_pts: list[tuple[float, float]] | None = None,
    existing_min_dist: float = 0.0,
) -> np.ndarray:
    """Fast importance-weighted sampling with grid-accelerated minimum distance enforcement."""
    h, w = weight_map.shape
    flat = weight_map.ravel().astype(np.float64)
    total = flat.sum()
    if total <= 0:
        raise RuntimeError("Empty sampling weight map.")
    cdf = np.cumsum(flat) / total

    cell = max(3.0, float(np.min(min_dist_map[alpha > 0.1])) * 0.9)
    gw = int(math.ceil(w / cell))
    gh = int(math.ceil(h / cell))
    grid: dict[int, list[tuple[float, float, float]]] = {}

    def can_place(x: float, y: float, r: float, check_only_r: float = -1.0) -> bool:
        cr = max(r, check_only_r) if check_only_r > 0 else r
        cx = int(x / cell)
        cy = int(y / cell)
        rad_cells = int(math.ceil(cr / cell))
        for dy in range(-rad_cells, rad_cells + 1):
            ny = cy + dy
            if ny < 0 or ny >= gh:
                continue
            row_off = ny * gw
            for dx in range(-rad_cells, rad_cells + 1):
                nx = cx + dx
                if nx < 0 or nx >= gw:
                    continue
                bucket = grid.get(row_off + nx)
                if not bucket:
                    continue
                for (px, py, pr) in bucket:
                    md = r if check_only_r <= 0 else min(r, pr)
                    ddx = x - px
                    ddy = y - py
                    if ddx * ddx + ddy * ddy < md * md:
                        return False
        return True

    def add_pt(x: float, y: float, r: float):
        cx = int(x / cell)
        cy = int(y / cell)
        key = cy * gw + cx
        if key not in grid:
            grid[key] = [(x, y, r)]
        else:
            grid[key].append((x, y, r))

    if existing_pts:
        for (px, py) in existing_pts:
            add_pt(px, py, existing_min_dist)

    pts = np.empty((count, 2), dtype=np.float32)
    placed = 0
    # Relax distance gradually only if strictly needed so we always reach exact count
    for pass_idx, relax in enumerate([1.0, 0.80, 0.62, 0.42, 0.0]):
        max_attempts = max(count * 12, 12000)
        attempts = 0
        while placed < count and attempts < max_attempts:
            batch = min(4096, max_attempts - attempts)
            u = rng.random(batch)
            idx = np.searchsorted(cdf, u, side="right")
            idx = np.clip(idx, 0, h * w - 1)
            ys = idx // w
            xs = idx % w
            jx = rng.uniform(-0.48, 0.48, batch)
            jy = rng.uniform(-0.48, 0.48, batch)
            for k in range(batch):
                if placed >= count:
                    break
                x = float(np.clip(xs[k] + jx[k], 0.0, w - 1.0))
                y = float(np.clip(ys[k] + jy[k], 0.0, h - 1.0))
                ix = int(x)
                iy = int(y)
                if alpha[iy, ix] < 0.08:
                    continue
                if relax <= 0.0 or can_place(x, y, float(min_dist_map[iy, ix]) * relax):
                    pts[placed, 0] = x
                    pts[placed, 1] = y
                    add_pt(x, y, float(min_dist_map[iy, ix]) * max(relax, 0.1))
                    placed += 1
            attempts += batch
        if placed >= count:
            break
    print(f"[sample] Placed {placed}/{count} petals (relax_pass={pass_idx})")
    return pts


def compute_tangent_angle(gray: np.ndarray) -> np.ndarray:
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=5)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=5)
    # Tangent runs perpendicular to gradient (aligns petals along hair strands, glasses rims, lip contour!)
    ang = np.arctan2(gx, -gy)
    return ang


def render_petal_preview(
    petals: list[dict], out_path: Path, pw: int = 1080, ph: int = 1350
):
    """Render a crisp 2D dark-navy preview of all 7,857 petals so we can inspect likeness immediately."""
    img = np.zeros((ph, pw, 3), dtype=np.float32)
    # Deep navy gradient background matching scene
    yy = np.linspace(0.0, 1.0, ph, dtype=np.float32)[:, None]
    img[..., 0] = 5.0 + yy * 6.0
    img[..., 1] = 6.0 + yy * 8.0
    img[..., 2] = 22.0 + yy * 18.0

    # Subtle stars
    rng = np.random.default_rng(77)
    for _ in range(280):
        sx = int(rng.integers(0, pw))
        sy = int(rng.integers(0, ph))
        sb = float(rng.uniform(110, 230))
        img[sy, sx] = [sb, sb, min(255, sb * 1.1)]

    # Draw petals back-to-front by layer/z
    sorted_p = sorted(petals, key=lambda p: p["z"])
    scale_px = pw * 0.165  # map normalized portrait units [-2.5..2.5] to preview width
    cx = pw * 0.5
    cy = ph * 0.50

    # Render onto PIL/cv2 canvas with alpha ellipses resembling soft teardrop petals
    overlay = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    canvas_arr = img.astype(np.uint8)
    base = Image.fromarray(canvas_arr, mode="RGB").convert("RGBA")

    from PIL import ImageDraw
    draw = ImageDraw.Draw(base, "RGBA")
    for p in sorted_p:
        px = cx + p["x"] * scale_px
        py = cy - p["y"] * scale_px
        rad = p["s"] * scale_px * 0.52
        rx = max(1.3, rad * 1.18)
        ry = max(1.0, rad * 0.72)
        rot = p["rot"]
        c_ang = math.cos(rot)
        s_ang = math.sin(rot)
        # 8-point rotated rounded petal polygon
        pts = []
        for k in range(8):
            th = (k / 8.0) * math.tau
            lx = math.cos(th) * rx
            ly = math.sin(th) * ry * (1.0 - 0.18 * math.cos(th))
            pts.append((px + lx * c_ang - ly * s_ang, py + lx * s_ang + ly * c_ang))
        r = int(np.clip(p["r"] * 255, 0, 255))
        g = int(np.clip(p["g"] * 255, 0, 255))
        b = int(np.clip(p["b"] * 255, 0, 255))
        draw.polygon(pts, fill=(r, g, b, 238))

    base.convert("RGB").save(out_path, quality=95)
    print(f"[debug] Saved petal preview -> {out_path}")


def main():
    if not HER_PATH.exists():
        print(f"ERROR: {HER_PATH} not found!", file=sys.stderr)
        sys.exit(1)

    DEBUG_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)

    rgb_orig = np.array(Image.open(HER_PATH).convert("RGB"))
    print(f"[input] Loaded her.png {rgb_orig.shape[1]}x{rgb_orig.shape[0]}")

    model_path, input_size, kind = ensure_model()
    alpha_raw = predict_alpha(rgb_orig, model_path, input_size, kind)
    rgb_clean, alpha_clean = clean_matte_and_decontaminate(rgb_orig, alpha_raw)

    face = detect_face_box(rgb_orig, alpha_clean)
    crop = build_crop_params(rgb_orig, alpha_clean, face)
    print(f"[crop] x=[{crop['x0']:.0f},{crop['x1']:.0f}] y=[{crop['y0']:.0f},{crop['y1']:.0f}]")

    rgb_c = apply_crop_to_canvas(rgb_clean, crop, is_alpha=False)
    alpha_c = apply_crop_to_canvas(alpha_clean, crop, is_alpha=True)
    alpha_c = apply_organic_bottom_fade(alpha_c)

    # Save cutout debug image
    rgba_cutout = np.dstack([rgb_c, np.clip(alpha_c * 255.0, 0, 255).astype(np.uint8)])
    Image.fromarray(rgba_cutout, mode="RGBA").save(DEBUG_DIR / "her_cutout.png")
    print(f"[debug] Saved cutout -> {DEBUG_DIR / 'her_cutout.png'}")

    importance, face_mask, detail_mask, eye_mask, glasses_mask = build_feature_masks_and_importance(
        rgb_c, alpha_c, crop
    )

    # Save importance map visualization
    imp_u8 = np.clip(importance * 255.0, 0, 255).astype(np.uint8)
    imp_vis = cv2.applyColorMap(imp_u8, cv2.COLORMAP_MAGMA)
    imp_vis = cv2.cvtColor(imp_vis, cv2.COLOR_BGR2RGB)
    Image.fromarray(imp_vis).save(DEBUG_DIR / "importance_map.png")
    print(f"[debug] Saved importance map -> {DEBUG_DIR / 'importance_map.png'}")

    # Tinted color canvas
    tinted = tint_portrait_colors(rgb_c, alpha_c, face_mask, detail_mask, glasses_mask)
    gray_c = cv2.cvtColor(rgb_c, cv2.COLOR_RGB2GRAY).astype(np.float32)
    tangents = compute_tangent_angle(cv2.GaussianBlur(gray_c, (5, 5), 1.2))

    # Optional closed-eyes photo
    has_closed = HER_CLOSED_PATH.exists()
    tinted_closed = None
    if has_closed:
        print(f"[input] Found {HER_CLOSED_PATH.name} — preparing closed-eye petal colors!")
        rgb_closed_orig = np.array(Image.open(HER_CLOSED_PATH).convert("RGB"))
        if rgb_closed_orig.shape[:2] != rgb_orig.shape[:2]:
            rgb_closed_orig = cv2.resize(
                rgb_closed_orig, (rgb_orig.shape[1], rgb_orig.shape[0]), interpolation=cv2.INTER_AREA
            )
        rgb_closed_c = apply_crop_to_canvas(rgb_closed_orig, crop, is_alpha=False)
        tinted_closed = tint_portrait_colors(rgb_closed_c, alpha_c, face_mask, detail_mask, glasses_mask)

    # Sample 3 ordered depth layers totaling EXACTLY 7,857 petals
    rng = np.random.default_rng(20261229)
    alpha_mask = np.clip((alpha_c - 0.08) / 0.25, 0.0, 1.0)

    # Layer 0 (Base fill: hair, shoulders, neck, face underpaint — 2,300 petals)
    n0 = 2300
    w0 = alpha_mask * (0.72 + 0.55 * (1.0 - detail_mask) + 0.25 * face_mask)
    md0 = 10.8 - 2.2 * face_mask
    pts0 = sample_layer_poisson(rng, n0, w0, alpha_c, md0)

    # Layer 1 (Mid-detail modeling: skin contours, hair waves, saree motifs — 2,957 petals)
    n1 = 2957
    w1 = alpha_mask * (0.28 + 1.05 * importance + 0.45 * face_mask)
    md1 = 7.4 - 2.2 * importance
    pts1 = sample_layer_poisson(rng, n1, w1, alpha_c, md1)

    # Layer 2 (Ultra-fine facial features: eyes, brows, glasses frames, nose, lips — 2,600 petals)
    n2 = TOTAL_PETALS - n0 - n1  # 2600
    w2 = alpha_mask * np.power(np.clip(detail_mask * 1.15 + glasses_mask * 0.85 + face_mask * 0.08, 0.0, 1.0), 1.45)
    md2 = 4.5 - 1.8 * np.clip(detail_mask + glasses_mask * 0.4, 0.0, 1.0)
    pts2 = sample_layer_poisson(rng, n2, w2, alpha_c, md2)

    assert len(pts0) + len(pts1) + len(pts2) == TOTAL_PETALS

    # Build normalized portrait JSON (x in ~[-2.4..2.4], y in ~[-2.88..2.88])
    world_h = 5.75
    world_w = world_h * (CANVAS_W / CANVAS_H)

    petals = []
    layers = [
        (pts0, 0, (0.095, 0.140), (-0.08, -0.025), 0.13),
        (pts1, 1, (0.056, 0.096), (-0.02, 0.035), 0.08),
        (pts2, 2, (0.028, 0.052), (0.04, 0.115), 0.015),
    ]

    for pts, layer_idx, (s_min, s_max), (z_min, z_max), color_jit in layers:
        for i in range(len(pts)):
            px = float(pts[i, 0])
            py = float(pts[i, 1])
            ix = int(np.clip(round(px), 0, CANVAS_W - 1))
            iy = int(np.clip(round(py), 0, CANVAS_H - 1))

            imp = float(importance[iy, ix])
            det = float(detail_mask[iy, ix])
            gls = float(glasses_mask[iy, ix])
            fmk = float(face_mask[iy, ix])
            emk = float(eye_mask[iy, ix])

            nx = (px / CANVAS_W - 0.5) * world_w
            ny = (0.5 - py / CANVAS_H) * world_h
            # Subtle 3D relief: face projects softly forward, hair curls slightly back
            relief = 0.24 * fmk + 0.05 * det
            nz = float(rng.uniform(z_min, z_max)) + relief

            # Smaller petals where importance/detail/glasses are high!
            if layer_idx == 2:
                sz = s_max - (s_max - s_min) * np.clip(det * 0.85 + gls * 0.35, 0.0, 1.0)
            elif layer_idx == 1:
                sz = s_max - (s_max - s_min) * np.clip(imp * 0.85, 0.0, 1.0)
            else:
                sz = s_max - (s_max - s_min) * np.clip(fmk * 0.65, 0.0, 1.0)
            sz *= float(rng.uniform(0.88, 1.12))

            # Tangent-aligned rotation with gentle organic variation
            tang = float(tangents[iy, ix])
            rot_jit = float(rng.normal(0.0, 0.28 if layer_idx < 2 else 0.16))
            rot = tang + rot_jit

            # Color sampling with slight 3x3 average for layer 0, crisp point sample for layer 2
            if layer_idx == 0:
                y0_s = max(0, iy - 2)
                y1_s = min(CANVAS_H, iy + 3)
                x0_s = max(0, ix - 2)
                x1_s = min(CANVAS_W, ix + 3)
                col = tinted[y0_s:y1_s, x0_s:x1_s].mean(axis=(0, 1))
            elif layer_idx == 1 or (fmk > 0.65 and det < 0.42):
                y0_s = max(0, iy - 1)
                y1_s = min(CANVAS_H, iy + 2)
                x0_s = max(0, ix - 1)
                x1_s = min(CANVAS_W, ix + 2)
                col = tinted[y0_s:y1_s, x0_s:x1_s].mean(axis=(0, 1))
            else:
                col = tinted[iy, ix]

            # Tiny palette jitter so it feels like real individual flower petals without ruining facial likeness
            jit_scale = color_jit * (1.0 - fmk * 0.35)
            r = float(np.clip(col[0] + rng.normal(0.0, jit_scale), 0.02, 1.0))
            g = float(np.clip(col[1] + rng.normal(0.0, jit_scale * 0.7), 0.01, 1.0))
            b = float(np.clip(col[2] + rng.normal(0.0, jit_scale * 0.8), 0.02, 1.0))

            entry = {
                "x": round(nx, 4),
                "y": round(ny, 4),
                "z": round(nz, 4),
                "s": round(float(sz), 4),
                "rot": round(rot, 3),
                "r": round(r, 3),
                "g": round(g, 3),
                "b": round(b, 3),
                "l": layer_idx,
                "eye": round(emk, 2),
                "gls": round(gls, 2),
            }

            if has_closed and tinted_closed is not None and emk > 0.15:
                ccol = tinted_closed[iy, ix]
                entry["cr"] = round(float(np.clip(ccol[0], 0.02, 1.0)), 3)
                entry["cg"] = round(float(np.clip(ccol[1], 0.01, 1.0)), 3)
                entry["cb"] = round(float(np.clip(ccol[2], 0.02, 1.0)), 3)

            petals.append(entry)

    # Save JSON
    payload = {
        "count": len(petals),
        "worldWidth": round(world_w, 4),
        "worldHeight": round(world_h, 4),
        "hasClosedEyes": bool(has_closed),
        "petals": petals,
    }
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    size_kb = OUT_JSON.stat().st_size / 1024.0
    print(f"[out] Wrote {len(petals)} petals -> {OUT_JSON} ({size_kb:.1f} KB)")

    render_petal_preview(petals, DEBUG_DIR / "petal_preview.png")


if __name__ == "__main__":
    main()
