# Real-world traffic video test data

This folder is reserved for genuine traffic recordings used to exercise the existing YOLO + ByteTrack pipeline. It is separate from the illustrative clips in `frontend/public/demo/` and from simulation or demo-violation data.

## Catalog videos

`catalog.json` records the source, creator, license, and attribution for each external clip. It includes three daylight views from the **UHD database focus on smart cities and smart transport** by Lukas Sevcik (University of Zilina), published on Zenodo under **CC BY 4.0**: a static roundabout, road traffic, and dynamic road traffic. See the [Zenodo record](https://doi.org/10.5281/zenodo.10663664) and [CC BY 4.0 license](https://creativecommons.org/licenses/by/4.0/).

The catalog also includes **Traffic on bridge at night**, genuine night footage by Editor (YouTube channel), sourced from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Traffic_on_bridge_at_night.webm), licensed **CC BY 3.0 Unported**. Attribution: Editor, *Traffic on bridge at night* (2011), [YouTube channel](https://www.youtube.com/user/Editor), via Wikimedia Commons; [CC BY 3.0 license](https://creativecommons.org/licenses/by/3.0/). The original [YouTube video](https://www.youtube.com/watch?v=sSfgai4YLIs) is linked in `catalog.json`. Its source WebM reports an unusual 1,000 FPS; the listed 25 FPS H.264 test copy is a frame-rate-normalized derivative, with the original retained locally. The footage includes light trails, which limits per-vehicle detection.

Download the three Zenodo MP4 files from the record and save them under `videos/` using the exact filenames in `catalog.json`. These source MP4s are ignored by Git because each is about 140 MB; the catalog and attribution stay in source control. The night clip and its normalized test copy are also local and Git-ignored. Users may instead place their own MP4 in the Live Traffic workspace and attest that they have permission to process it.

When adding a video, add its source page, license URL, creator/required attribution, and a short camera-view note to `catalog.json`. Do not add the project's illustrative demo clips or generated/simulated footage to this catalog.

## Acceptance runner

Run up to 300 frames per input (use `--max-frames 0` to process each whole clip):

```powershell
python -m ai.detection.real_world_validation --videos data/real-world-traffic/videos/Sc10_Traffic_roundabout_static_camera.mp4 data/real-world-traffic/videos/Sc4_Road_traffic.mp4 data/real-world-traffic/videos/Sc1_Dynamic_road_traffic.mp4 data/real-world-traffic/videos/Traffic_on_bridge_at_night_25fps.mp4
```

The runner saves original frame samples, YOLO-only and ByteTrack annotated MP4s, per-frame CSV metrics, and a JSON performance report under `reports/<video-name>/`. Counts and model outputs come from inference on decoded source frames. Accuracy, ID switches, fragmentation, false detections, and misses remain unmeasured unless the selected clip has frame-level ground truth. Without camera calibration, speed is reported only as relative image motion; density, congestion, and flow are uncalibrated proxies unless the source has a calibrated ROI, capacity, and virtual line.
