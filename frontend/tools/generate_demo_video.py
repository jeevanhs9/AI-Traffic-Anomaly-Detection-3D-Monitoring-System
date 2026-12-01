"""Generate the local, explicitly synthetic camera clip used by the demo UI.

Run from the repository root with the project's OpenCV environment:
    .venv/Scripts/python frontend/tools/generate_demo_video.py

This is a geometric demonstration asset, not recorded or inferred traffic.
"""

from pathlib import Path
import shutil
import subprocess
import warnings

import cv2
import numpy as np


WIDTH, HEIGHT = 960, 540
FPS, DURATION = 20, 12
VANISHING = (480, 138)
ROAD_TOP, ROAD_BOTTOM = 145, 540

VEHICLES = [
    {"id": 17, "kind": "CAR", "lane": 0.20, "phase": 0.88, "rate": 0.075, "color": (92, 128, 172)},
    {"id": 18, "kind": "CAR", "lane": 0.31, "phase": 0.55, "rate": 0.068, "color": (164, 166, 154)},
    {"id": 8, "kind": "BUS", "lane": 0.42, "phase": 0.78, "rate": 0.052, "color": (70, 133, 151)},
    {"id": 21, "kind": "CAR", "lane": 0.52, "phase": 0.42, "rate": 0.071, "color": (128, 145, 137)},
    {"id": 22, "kind": "TRUCK", "lane": 0.62, "phase": 0.68, "rate": 0.048, "color": (115, 124, 134)},
    {"id": 31, "kind": "MOTORCYCLE", "lane": 0.73, "phase": 0.35, "rate": 0.083, "color": (60, 115, 170)},
    {"id": 44, "kind": "AMBULANCE", "lane": 0.82, "phase": 0.92, "rate": 0.064, "color": (226, 231, 224)},
]


def vehicle_pose(vehicle: dict, seconds: float) -> tuple[float, float, float, float, float]:
    depth = (vehicle["phase"] - seconds * vehicle["rate"]) % 1.0
    scale = 0.30 + depth * 0.70
    lane_x = vehicle["lane"] * WIDTH
    center_x = VANISHING[0] + (lane_x - VANISHING[0]) * depth
    center_y = ROAD_TOP + depth * (ROAD_BOTTOM - ROAD_TOP)
    size = {"BUS": 1.55, "TRUCK": 1.38, "MOTORCYCLE": 0.62, "AMBULANCE": 1.0}.get(vehicle["kind"], 1.0)
    width = (18 + 42 * scale) * size
    height = (19 + 42 * scale) * size
    return center_x, center_y, width, height, depth


def draw_background(frame: np.ndarray, seconds: float) -> None:
    frame[:ROAD_TOP, :] = (63, 74, 79)
    # Low-rise silhouettes frame the road without implying real location data.
    for x, width, height, shade in [
        (0, 142, 116, 52), (152, 96, 82, 66), (744, 94, 91, 58), (854, 106, 128, 48)
    ]:
        cv2.rectangle(frame, (x, ROAD_TOP - height), (x + width, ROAD_TOP), (shade, shade + 8, shade + 10), -1)
        for wy in range(ROAD_TOP - height + 12, ROAD_TOP - 8, 22):
            for wx in range(x + 10, min(x + width - 6, WIDTH), 20):
                cv2.rectangle(frame, (wx, wy), (wx + 5, wy + 8), (91, 105, 105), -1)
    cv2.line(frame, (0, ROAD_TOP), VANISHING, (167, 166, 151), 3)
    cv2.line(frame, (WIDTH, ROAD_TOP), VANISHING, (167, 166, 151), 3)
    cv2.fillConvexPoly(frame, np.array([[435, ROAD_TOP], [525, ROAD_TOP], [WIDTH, HEIGHT], [0, HEIGHT]], np.int32), (48, 54, 56))
    # Lane marks narrow toward the vanishing point and move with the camera loop.
    for lane in range(1, 6):
        bottom_x = int(lane * WIDTH / 6)
        top_x = int(VANISHING[0] + (bottom_x - VANISHING[0]) * 0.52)
        for dash in range(8):
            phase = (dash / 8 + seconds * 0.11) % 1.0
            y0 = ROAD_TOP + phase * (HEIGHT - ROAD_TOP)
            y1 = min(HEIGHT, y0 + 10 + phase * 13)
            x0 = VANISHING[0] + (bottom_x - VANISHING[0]) * phase
            x1 = VANISHING[0] + (bottom_x - VANISHING[0]) * ((y1 - ROAD_TOP) / (HEIGHT - ROAD_TOP))
            cv2.line(frame, (int(x0), int(y0)), (int(x1), int(y1)), (154, 157, 148), max(1, int(1 + phase * 2)))
    # A center divider gives the scene depth but stays visually restrained.
    cv2.line(frame, (480, ROAD_TOP), (480, HEIGHT), (102, 109, 105), 2)
    for x in range(22, WIDTH, 46):
        cv2.circle(frame, (x, 44 + int(3 * np.sin(seconds + x))), 1, (120, 133, 135), -1)


def draw_vehicle(frame: np.ndarray, vehicle: dict, seconds: float) -> None:
    x, y, width, height, depth = vehicle_pose(vehicle, seconds)
    w, h = int(width), int(height)
    left, top = int(x - w / 2), int(y - h / 2)
    right, bottom = left + w, top + h
    if right < 0 or left >= WIDTH or bottom < ROAD_TOP or top >= HEIGHT:
        return
    color = vehicle["color"]
    # Body and rear window are intentionally simple so the clip stays small and loops cleanly.
    cv2.rectangle(frame, (left + max(1, w // 8), top), (right - max(1, w // 8), bottom), color, -1)
    cv2.rectangle(frame, (left + w // 4, top + h // 6), (right - w // 4, top + h // 3), (40, 54, 59), -1)
    cv2.line(frame, (left + w // 5, bottom - h // 6), (right - w // 5, bottom - h // 6), (207, 208, 195), max(1, int(depth * 2)))
    lamp = (64, 72, 227)
    cv2.circle(frame, (left + max(1, w // 5), bottom - max(1, h // 8)), max(1, int(depth * 2)), lamp, -1)
    cv2.circle(frame, (right - max(1, w // 5), bottom - max(1, h // 8)), max(1, int(depth * 2)), lamp, -1)
    if vehicle["kind"] == "AMBULANCE":
        cv2.rectangle(frame, (left + w // 4, top + h // 2), (right - w // 4, top + h // 2 + max(1, int(depth * 4))), (55, 64, 226), -1)
        if int(seconds * 8) % 2:
            cv2.circle(frame, (left + w // 3, top + h // 7), max(1, int(depth * 3)), (50, 80, 255), -1)


def main() -> None:
    output = Path(__file__).resolve().parents[1] / "public" / "demo" / "traffic-demo.mp4"
    output.parent.mkdir(parents=True, exist_ok=True)
    source_output = output.with_name("traffic-source.mp4")
    writer = cv2.VideoWriter(str(source_output), cv2.VideoWriter_fourcc(*"mp4v"), FPS, (WIDTH, HEIGHT))
    if not writer.isOpened():
        raise SystemExit(f"Could not create demo video at {source_output}")
    for frame_index in range(FPS * DURATION):
        seconds = frame_index / FPS
        frame = np.zeros((HEIGHT, WIDTH, 3), dtype=np.uint8)
        draw_background(frame, seconds)
        for vehicle in VEHICLES:
            draw_vehicle(frame, vehicle, seconds)
        writer.write(frame)
    writer.release()

    # OpenCV's mp4v output is not supported by every browser build. Prefer the
    # broadly playable H.264 baseline profile when FFmpeg is available.
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        try:
            subprocess.run(
                [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source_output),
                 "-an", "-c:v", "libx264", "-preset", "fast", "-crf", "26",
                 "-profile:v", "baseline", "-level", "3.0", "-pix_fmt", "yuv420p",
                 "-movflags", "+faststart", str(output)],
                check=True,
            )
            source_output.unlink(missing_ok=True)
        except (OSError, subprocess.CalledProcessError) as exc:
            output.unlink(missing_ok=True)
            source_output.replace(output)
            warnings.warn(f"FFmpeg H.264 encoding failed; using OpenCV mp4v output: {exc}", RuntimeWarning)
    else:
        source_output.replace(output)
        warnings.warn("FFmpeg was not found; the mp4v clip may not play in some browsers.", RuntimeWarning)

    poster = np.zeros((HEIGHT, WIDTH, 3), dtype=np.uint8)
    draw_background(poster, 0)
    for vehicle in VEHICLES:
        draw_vehicle(poster, vehicle, 0)
    cv2.imwrite(str(output.with_name("traffic-poster.jpg")), poster, [cv2.IMWRITE_JPEG_QUALITY, 86])
    capture = cv2.VideoCapture(str(output))
    valid = capture.isOpened() and capture.read()[0]
    capture.release()
    if not valid:
        raise SystemExit(f"Generated demo video could not be decoded: {output}")
    print(f"Generated {output}")


if __name__ == "__main__":
    main()
