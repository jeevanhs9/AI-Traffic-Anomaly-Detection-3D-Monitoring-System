import { useEffect, useRef } from 'react'
import type { DetectedVehicle } from '../types'

export interface DemoOverlayVehicle {
  id: number
  kind: string
  lane: number
  phase: number
  rate: number
  confidence: number
}

const COLORS = ['#42e8b4', '#66c8ff', '#ffbf5e', '#d2a2ff', '#ff7181']
const WIDTH = 960
const HEIGHT = 540

interface DetectionOverlayProps {
  video: HTMLVideoElement | HTMLImageElement | null
  detections: DetectedVehicle[]
  coordinateWidth?: number
  coordinateHeight?: number
  anomalies?: Array<{ type: string; affected_vehicles: number[] }>
  trails: boolean
  demoVehicles?: DemoOverlayVehicle[]
  demoTime?: number
}

export function DetectionOverlay({ video, detections, coordinateWidth, coordinateHeight, anomalies = [], trails, demoVehicles, demoTime = 0 }: DetectionOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !video) return
    const context = canvas.getContext('2d')
    if (!context) return

    const draw = () => {
      const bounds = canvas.getBoundingClientRect()
      if (bounds.width < 1 || bounds.height < 1) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const pixelWidth = Math.round(bounds.width * dpr)
      const pixelHeight = Math.round(bounds.height * dpr)
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth
        canvas.height = pixelHeight
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, bounds.width, bounds.height)

      const videoWidth = ('videoWidth' in video ? video.videoWidth : video.naturalWidth) || WIDTH
      const videoHeight = ('videoHeight' in video ? video.videoHeight : video.naturalHeight) || HEIGHT
      const sourceWidth = coordinateWidth && coordinateWidth > 0 ? coordinateWidth : videoWidth
      const sourceHeight = coordinateHeight && coordinateHeight > 0 ? coordinateHeight : videoHeight
      const coordinateScaleX = videoWidth / sourceWidth
      const coordinateScaleY = videoHeight / sourceHeight
      const scale = Math.min(bounds.width / videoWidth, bounds.height / videoHeight)
      const offsetX = (bounds.width - videoWidth * scale) / 2
      const offsetY = (bounds.height - videoHeight * scale) / 2
      context.save()
      context.translate(offsetX, offsetY)
      context.scale(scale, scale)

      if (demoVehicles?.length) {
        const vanishingX = WIDTH / 2
        const roadTop = 145
        const roadBottom = HEIGHT
        demoVehicles.forEach((vehicle, index) => {
          const depth = ((vehicle.phase - demoTime * vehicle.rate) % 1 + 1) % 1
          const size = 0.3 + depth * 0.7
          const centerX = vanishingX + (vehicle.lane * WIDTH - vanishingX) * depth
          const centerY = roadTop + depth * (roadBottom - roadTop)
          const boxWidth = (18 + 42 * size) * (vehicle.kind === 'BUS' ? 1.55 : vehicle.kind === 'TRUCK' ? 1.38 : 1)
          const boxHeight = (19 + 42 * size) * (vehicle.kind === 'BUS' ? 1.55 : vehicle.kind === 'TRUCK' ? 1.38 : 1)
          drawBox(context, {
            class_name: vehicle.kind.toLowerCase(),
            track_id: vehicle.id,
            confidence: vehicle.confidence,
            bbox: { x1: centerX - boxWidth / 2, y1: centerY - boxHeight / 2, x2: centerX + boxWidth / 2, y2: centerY + boxHeight / 2 },
          }, COLORS[index % COLORS.length])
        })
      } else {
        detections.forEach((vehicle, index) => {
          const color = COLORS[vehicle.track_id % COLORS.length]
          const anomaly = anomalies.find((event) => event.affected_vehicles.includes(vehicle.track_id))
          if (trails && vehicle.trajectory.length > 1) {
            const points = vehicle.trajectory.slice(-20)
            for (let point = 1; point < points.length; point += 1) {
              context.beginPath()
              context.moveTo(points[point - 1].x * coordinateScaleX, points[point - 1].y * coordinateScaleY)
              context.lineTo(points[point].x * coordinateScaleX, points[point].y * coordinateScaleY)
              context.strokeStyle = color
              context.globalAlpha = point / points.length * 0.7
              context.lineWidth = Math.max(2, (vehicle.bbox.x2 - vehicle.bbox.x1) * 0.035)
              context.lineCap = 'round'
              context.stroke()
            }
            context.globalAlpha = 1
          }
          const scaled = {
            ...vehicle,
            bbox: {
              x1: vehicle.bbox.x1 * coordinateScaleX,
              y1: vehicle.bbox.y1 * coordinateScaleY,
              x2: vehicle.bbox.x2 * coordinateScaleX,
              y2: vehicle.bbox.y2 * coordinateScaleY,
            },
          }
          const violationLabel = vehicle.active_violations?.join(' · ')
          drawBox(context, scaled, anomaly || violationLabel ? '#ff6475' : color || COLORS[index % COLORS.length], anomaly?.type ?? violationLabel)
        })
      }
      context.restore()
    }

    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [anomalies, coordinateHeight, coordinateWidth, demoTime, demoVehicles, detections, trails, video])

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" aria-label="Vehicle detection boxes and track trails" />
}

function drawBox(
  context: CanvasRenderingContext2D,
  vehicle: Pick<DetectedVehicle, 'class_name' | 'track_id' | 'confidence' | 'bbox'>,
  color: string,
  anomalyType?: string,
) {
  const { x1, y1, x2, y2 } = vehicle.bbox
  const width = Math.max(1, x2 - x1)
  const height = Math.max(1, y2 - y1)
  context.strokeStyle = color
  context.lineWidth = Math.max(2, Math.min(4, width * 0.025))
  context.shadowColor = color
  context.shadowBlur = 8
  context.strokeRect(x1, y1, width, height)
  context.shadowBlur = 0

  const label = `${vehicle.class_name.toUpperCase()} #${vehicle.track_id}  ${Math.round(vehicle.confidence * 100)}%`
  context.font = '600 18px Inter, Segoe UI, sans-serif'
  const labelWidth = context.measureText(label).width + 14
  const labelHeight = 26
  const labelTop = Math.max(0, y1 - labelHeight)
  context.fillStyle = color
  context.fillRect(x1, labelTop, labelWidth, labelHeight)
  context.fillStyle = '#07110f'
  context.fillText(label, x1 + 7, labelTop + 18)
  if (anomalyType) {
    const anomalyLabel = anomalyType.replaceAll('_', ' ')
    context.font = '600 15px Inter, Segoe UI, sans-serif'
    const anomalyWidth = context.measureText(anomalyLabel).width + 14
    const anomalyTop = Math.max(y1 + 4, y2 - 22)
    context.fillStyle = '#6f1721'
    context.fillRect(x1, anomalyTop, anomalyWidth, 22)
    context.fillStyle = '#fff'
    context.fillText(anomalyLabel, x1 + 7, anomalyTop + 15)
  }
}
