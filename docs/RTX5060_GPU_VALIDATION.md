# RTX 5060 GPU Acceleration Validation

## Hardware and software tested

- GPU: NVIDIA GeForce RTX 5060 Laptop GPU, 8,124 MiB reported by PyTorch
- Driver: 621.47 (driver reports CUDA 13.5)
- Python: 3.13.15, 64-bit
- PyTorch: 2.15.0+cu132
- TorchVision: 0.29.2+cu132
- Ultralytics: 8.4.216
- OpenCV video decoding: CPU
- Tracker: existing Ultralytics ByteTrack implementation, CPU association

The project detector checks that CUDA can allocate and synchronize a tensor, then requires YOLO warm-up to succeed before reporting CUDA as active. On CUDA, the default `precision: auto` selects FP16; failed warm-up can fall back to CUDA FP32 and then CPU FP32. If a later CUDA inference fails, the current frame is retried on CPU. The Live Traffic workspace reports the backend's actual device, precision, processing rate, track count, and available VRAM.

The project virtual environment was repaired with the official Windows CUDA 13.2 wheels listed in [requirements-gpu-cu132.txt](../requirements-gpu-cu132.txt). Installation and CUDA availability were verified inside `.venv`; global Python was not changed.

YOLO11s is an optional benchmark weight and is ignored by Git. Ultralytics downloads it automatically when network TLS is configured correctly. On this Windows setup, its Python download failed certificate verification, so the official [Ultralytics YOLO11s release asset](https://github.com/ultralytics/assets/releases/download/v8.4.0/yolo11s.pt) was fetched with `curl.exe` and saved as `yolo11s.pt` in the project root.

## Test method

The benchmark processed the same first 300 decoded frames from each of four local, licensed clips, serially through YOLO and ByteTrack:

| Clip | Native resolution | Source FPS | Source |
| --- | ---: | ---: | --- |
| `Sc10_Traffic_roundabout_static_camera.mp4` | 3840×2160 | 50 | UHD traffic dataset, CC BY 4.0 |
| `Sc4_Road_traffic.mp4` | 3840×2160 | 50 | UHD traffic dataset, CC BY 4.0 |
| `Sc1_Dynamic_road_traffic.mp4` | 3840×2160 | 50 | UHD traffic dataset, CC BY 4.0 |
| `Traffic_on_bridge_at_night_25fps.mp4` | 1920×1080 | 25 | Wikimedia Commons, CC BY 3.0; frame-rate-normalized derivative |

The catalog and attribution details are in [data/real-world-traffic/README.md](../data/real-world-traffic/README.md) and [catalog.json](../data/real-world-traffic/catalog.json). All profiles use the configured vehicle classes, confidence threshold 0.08, IoU threshold 0.65, max detections 500, and the existing ByteTrack settings. The CPU baseline is YOLO11n FP32 at 960px. CUDA profiles cover YOLO11n and YOLO11s at 640, 800, and 960px in FP32 and FP16.

FPS below is the median of the four per-clip **end-to-end decode + YOLO + ByteTrack** rates. Inference latency is the median of each clip's average synchronized YOLO call time. GPU memory is the highest sampled system-wide usage during that profile, not just this process's allocation. The initial YOLO11n 640px and 800px matrix runs contained inconsistent timings, including two unusually slow 800px FP32 clips. Clean isolated repeats of all four clips at 640px and 800px are reported in those rows. The initial matrix and repeat artifacts are both retained locally.

## Results

| Model | Device / precision | Input | Median pipeline FPS | Median YOLO latency | Peak system GPU memory |
| --- | --- | ---: | ---: | ---: | ---: |
| YOLO11n | CPU / FP32 | 960 | 8.45 | 79.65 ms | — |
| YOLO11n | RTX 5060 / FP32 | 640 | 30.12 | 11.63 ms | 1,259 MiB |
| YOLO11n | RTX 5060 / FP16 | 640 | 30.47 | 12.74 ms | 1,237 MiB |
| YOLO11n | RTX 5060 / FP32 | 800 | 29.07 | 13.05 ms | 1,279 MiB |
| YOLO11n | RTX 5060 / FP16 | 800 | 29.02 | 13.93 ms | 1,261 MiB |
| YOLO11n | RTX 5060 / FP32 | 960 | 29.77 | 13.09 ms | 1,295 MiB |
| YOLO11n | RTX 5060 / FP16 | 960 | 27.73 | 14.26 ms | 1,271 MiB |
| YOLO11s | RTX 5060 / FP32 | 640 | 29.64 | 12.58 ms | 1,371 MiB |
| YOLO11s | RTX 5060 / FP16 | 640 | 29.09 | 12.48 ms | 1,267 MiB |
| YOLO11s | RTX 5060 / FP32 | 800 | 27.67 | 13.79 ms | 1,409 MiB |
| YOLO11s | RTX 5060 / FP16 | 800 | 28.56 | 13.53 ms | 1,285 MiB |
| YOLO11s | RTX 5060 / FP32 | 960 | 25.75 | 16.14 ms | 1,483 MiB |
| YOLO11s | RTX 5060 / FP16 | 960 | 27.25 | 14.32 ms | 1,309 MiB |

At the same YOLO11n 960px setting, the median end-to-end rate rose from 8.45 FPS on CPU to 29.77 FPS on CUDA (about 3.5× on these clips). The four 50 FPS daytime sources were still faster than the pipeline on the median CUDA profile; the night clip's source rate is 25 FPS. This local offline measurement does not guarantee real-time operation at every camera's native rate.

FP16 produced broadly similar confidence and detection-count totals to FP32, but it was not consistently faster end to end. The JSON includes frame-by-frame detection-count comparisons for each matching FP16/FP32 pair. Count agreement is not an accuracy metric and does not assess box localization.

## Artifacts

The generated artifacts are local and ignored by Git because they include bulky video-derived measurements:

- Full CPU/CUDA matrix: `data/real-world-traffic/reports/gpu-benchmark/gpu_benchmark.json` and `gpu_benchmark.csv`
- Benchmark log: `data/real-world-traffic/reports/gpu-benchmark/gpu_benchmark.log`
- Four-video YOLO11n 800px repeat: `data/real-world-traffic/reports/gpu-benchmark/n800-repeat-all/`
- Targeted repeat of the two initially anomalous clips: `data/real-world-traffic/reports/gpu-benchmark/n800-rerun/`
- YOLO11n 640px repeat for the configured live size: `data/real-world-traffic/reports/gpu-benchmark/n640-repeat-all/`

The full benchmark also records per-video raw detection totals, mean confidence, ByteTrack ID count, tracker latency, GPU utilization sampled through NVML when available, and separate global/process VRAM measurements. YOLO11s and the repeat profiles use different model/configuration runs, so their raw counts are not directly interpretable as a quality ranking.

## Limitations

- These clips do not have frame-level ground truth. No detection accuracy, recall, precision, missed detections, or false-positive rate is claimed.
- Unique ByteTrack IDs are observed tracker outputs, not ground-truth unique vehicles. ID switches, fragmentation, and duplicate tracks were not scored.
- Decode and ByteTrack remain CPU work. This test does not include the browser, API persistence, database, or WebSocket overhead.
- Results cover four clips and one laptop configuration. Thermals, power mode, concurrent GPU work, and video codec can change throughput.
- Initial YOLO11n 640px and 800px matrix runs were slower and less consistent than isolated repeats. The source of that run-to-run variance was not established; use the retained repeat artifacts for comparison and repeat measurements under the power and thermal conditions of the target machine.
- FP16 runs emit a repeated `'half' is deprecated ... Use 'quantize' instead` message from the installed inference stack. Inference completed successfully, but the emitting component was not isolated in this validation.

## Reproduce

Activate the project virtual environment and run:

```powershell
.\.venv\Scripts\python.exe -m ai.detection.gpu_benchmark --max-frames 300
```

Use `--models yolo11n.pt` or `--models yolo11s.pt`, `--resolutions 640 800 960`, `--videos <paths...>`, and `--skip-cpu` to choose a smaller set. Completed profiles are written to a partial JSON file while the benchmark runs; the final JSON and CSV are written after successful completion.
