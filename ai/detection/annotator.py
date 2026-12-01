"""Draw structured detections and traffic counts on video frames."""

from __future__ import annotations

import logging
from typing import Any

from .config import AnnotationSettings, DetectionSettings
from .errors import PipelineError


LOGGER = logging.getLogger(__name__)


class FrameAnnotator:
    """Render detections, a per-frame ID placeholder, counts, and FPS."""

    def __init__(
        self,
        detection_settings: DetectionSettings,
        annotation_settings: AnnotationSettings,
    ) -> None:
        try:
            import cv2
        except ImportError as exc:
            raise PipelineError(
                "OpenCV is missing. Install project dependencies with: python -m pip install -r requirements.txt"
            ) from exc

        self.cv2 = cv2
        self.detection_settings = detection_settings
        self.settings = annotation_settings

    def annotate(
        self,
        frame: Any,
        detections: list[dict[str, Any]],
        fps: float,
        traffic_metrics: dict[str, Any] | None = None,
        anomalies: list[dict[str, Any]] | None = None,
    ) -> Any:
        """Annotate a frame in place and return it for the output stage."""
        cv2 = self.cv2
        for vehicle in detections:
            trail = vehicle.get("trajectory", [])
            for start, end in zip(trail, trail[1:]):
                cv2.line(
                    frame,
                    (start["x"], start["y"]),
                    (end["x"], end["y"]),
                    self.settings.trail_color,
                    self.settings.trajectory_thickness,
                    cv2.LINE_AA,
                )

            box = vehicle["bbox"]
            x1, y1, x2, y2 = box["x1"], box["y1"], box["x2"], box["y2"]
            if "track_id" in vehicle:
                identity = f"#{vehicle['track_id']}"
            else:
                # Retain Phase 2 annotation compatibility for detection-only callers.
                identity = vehicle.get("detection_id", "TEMP")
            label = f"{vehicle['class_name'].upper()} {identity} {vehicle['confidence']:.2f}"

            cv2.rectangle(
                frame,
                (x1, y1),
                (x2, y2),
                self.settings.box_color,
                self.settings.box_thickness,
            )
            (text_width, text_height), baseline = cv2.getTextSize(
                label,
                cv2.FONT_HERSHEY_SIMPLEX,
                self.settings.font_scale,
                self.settings.text_thickness,
            )
            label_top = max(0, y1 - text_height - baseline - self.settings.panel_padding * 2)
            cv2.rectangle(
                frame,
                (x1, label_top),
                (
                    x1 + text_width + self.settings.panel_padding * 2,
                    label_top + text_height + baseline + self.settings.panel_padding * 2,
                ),
                self.settings.box_color,
                thickness=-1,
            )
            cv2.putText(
                frame,
                label,
                (
                    x1 + self.settings.panel_padding,
                    label_top + text_height + self.settings.panel_padding,
                ),
                cv2.FONT_HERSHEY_SIMPLEX,
                self.settings.font_scale,
                self.settings.text_color,
                self.settings.text_thickness,
                cv2.LINE_AA,
            )

        if traffic_metrics is None:
            counts = {name: 0 for name in self.detection_settings.vehicle_classes}
            for vehicle in detections:
                class_name = vehicle["class_name"]
                if class_name in counts:
                    counts[class_name] += 1
            lines = [f"VEHICLES: {len(detections)}"]
            lines.extend(
                f"{self.settings.class_count_labels[name]}: {counts[name]}"
                for name in self.detection_settings.vehicle_classes
            )
        else:
            lines = [
                "VEHICLES: "
                f"{traffic_metrics['active_vehicle_count']} ACTIVE / {traffic_metrics['vehicle_count']} TOTAL"
            ]
            active_counts = traffic_metrics["active_vehicle_counts_by_class"]
            cumulative_counts = traffic_metrics["vehicle_counts_by_class"]
            lines.extend(
                f"{self.settings.class_count_labels[name]}: "
                f"{active_counts[name]} ACTIVE / {cumulative_counts[name]} TOTAL"
                for name in self.detection_settings.vehicle_classes
            )
        if traffic_metrics is not None:
            average_speed = traffic_metrics["average_speed"]
            if average_speed is None:
                speed_text = f"{traffic_metrics['speed_label']} (warming up)"
            else:
                speed_text = (
                    f"{traffic_metrics['speed_label']} {average_speed:.1f} "
                    f"{traffic_metrics['speed_unit']}"
                )
            lines.extend(
                [
                    f"AVG SPEED: {speed_text}",
                    f"DENSITY: {traffic_metrics['density']:.0%} {traffic_metrics['density_level']}",
                    f"CONGESTION: {traffic_metrics['congestion_level']} "
                    f"({traffic_metrics['congestion_score']}/100)",
                    f"FLOW: {traffic_metrics['flow_rate']:.1f}/min "
                    f"({traffic_metrics['flow_count']} in {traffic_metrics['flow_interval_seconds']:.0f}s)",
                ]
            )
        lines.append(f"FPS: {fps:.1f}")

        panel_padding = self.settings.panel_padding
        line_height = max(1, int(24 * self.settings.font_scale))
        widest_text = max(
            cv2.getTextSize(
                line,
                cv2.FONT_HERSHEY_SIMPLEX,
                self.settings.font_scale,
                self.settings.text_thickness,
            )[0][0]
            for line in lines
        )
        panel_height = len(lines) * self.settings.line_spacing + panel_padding * 2
        cv2.rectangle(
            frame,
            (0, 0),
            (widest_text + panel_padding * 2, panel_height),
            self.settings.panel_color,
            thickness=-1,
        )
        for index, line in enumerate(lines):
            y = panel_padding + index * self.settings.line_spacing + line_height
            cv2.putText(
                frame,
                line,
                (panel_padding, y),
                cv2.FONT_HERSHEY_SIMPLEX,
                self.settings.font_scale,
                self.settings.text_color,
                self.settings.text_thickness,
                cv2.LINE_AA,
            )

        if anomalies:
            self._draw_anomaly_alerts(frame, anomalies)

        LOGGER.debug("Annotated frame with %d detections", len(detections))
        return frame

    def _draw_anomaly_alerts(self, frame: Any, anomalies: list[dict[str, Any]]) -> None:
        """Show up to three current events using labels supported by OpenCV's default font."""
        cv2 = self.cv2
        severity_order = {"CRITICAL": 4, "HIGH": 3, "MEDIUM": 2, "LOW": 1}
        colors = {
            "CRITICAL": (0, 0, 190),
            "HIGH": (0, 0, 255),
            "MEDIUM": (0, 125, 255),
            "LOW": (0, 180, 230),
        }
        ordered = sorted(
            anomalies,
            key=lambda event: severity_order.get(str(event.get("severity", "LOW")).upper(), 0),
            reverse=True,
        )[:3]
        padding = self.settings.panel_padding
        frame_height, frame_width = frame.shape[:2]
        y = max(0, frame_height - padding)
        for event in reversed(ordered):
            severity = str(event.get("severity", "LOW")).upper()
            event_name = str(event.get("type", "ABNORMAL_TRAFFIC_EVENT")).replace("_", " ")
            confidence = max(0.0, min(1.0, float(event.get("confidence", 0.0))))
            text_lines = [f"ALERT: {event_name}", f"{severity} | Confidence: {confidence:.0%}"]
            dimensions = [
                cv2.getTextSize(
                    line,
                    cv2.FONT_HERSHEY_SIMPLEX,
                    self.settings.font_scale,
                    self.settings.text_thickness,
                )[0]
                for line in text_lines
            ]
            box_width = min(frame_width, max(width for width, _ in dimensions) + padding * 2)
            box_height = sum(height for _, height in dimensions) + self.settings.line_spacing // 2 + padding * 2
            top = max(0, y - box_height)
            left = max(0, frame_width - box_width - padding)
            color = colors.get(severity, colors["MEDIUM"])
            cv2.rectangle(frame, (left, top), (left + box_width, y), color, thickness=-1)
            text_y = top + padding + dimensions[0][1]
            for index, line in enumerate(text_lines):
                if index:
                    text_y += self.settings.line_spacing // 2 + dimensions[index][1]
                cv2.putText(
                    frame,
                    line,
                    (left + padding, text_y),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    self.settings.font_scale,
                    self.settings.text_color,
                    self.settings.text_thickness,
                    cv2.LINE_AA,
                )
            y = top - padding
