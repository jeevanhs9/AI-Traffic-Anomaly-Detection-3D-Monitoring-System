import { Activity, AlertTriangle, Camera, Gauge, Pause, Play, Radio, RotateCcw, ScanLine, Square, Upload, Video, Wifi, WifiOff } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { api } from '../services/api'
import { BackendYoloDetectionProvider, DETECTION_FRAME_RATE } from '../services/detectionProvider'
import type { AiHealth, Camera as CameraRecord, CameraComplianceProfile, DetectionFrameResult, RealWorldVideoCatalogEntry, SourceMode, TrafficMetric, TrackedVehicleUpdate } from '../types'
import { DetectionOverlay, type DemoOverlayVehicle } from './DetectionOverlay'

type WorkspaceSource = 'DEMO' | 'UPLOAD' | 'REAL_WORLD_TEST' | 'WEBCAM' | 'BACKEND' | 'OFFLINE'
type TimelineEntry = { id: string; time: string; message: string; kind: 'vehicle' | 'anomaly' | 'info' }

const DEMO_TRACKS: DemoOverlayVehicle[] = [
  { id: 17, kind: 'CAR', lane: 0.2, phase: 0.88, rate: 0.075, confidence: 0.94 },
  { id: 18, kind: 'CAR', lane: 0.31, phase: 0.55, rate: 0.068, confidence: 0.91 },
  { id: 8, kind: 'BUS', lane: 0.42, phase: 0.78, rate: 0.052, confidence: 0.96 },
  { id: 21, kind: 'CAR', lane: 0.52, phase: 0.42, rate: 0.071, confidence: 0.93 },
  { id: 22, kind: 'TRUCK', lane: 0.62, phase: 0.68, rate: 0.048, confidence: 0.9 },
  { id: 31, kind: 'MOTORCYCLE', lane: 0.73, phase: 0.35, rate: 0.083, confidence: 0.88 },
]
const ACCEPTED_VIDEO = /\.(mp4|webm|mov|avi|mkv)$/i

interface TrafficVideoWorkspaceProps {
  camera: CameraRecord | null
  setSourceMode: (mode: SourceMode) => void
  metric: TrafficMetric | null
  activeTracks: TrackedVehicleUpdate[]
  backendConnected: boolean
  streamConnected: boolean
  onStreamChange: (connected: boolean) => void
  onCameraCreated: (camera: CameraRecord) => void
}

export function TrafficVideoWorkspace({
  camera,
  setSourceMode,
  metric,
  activeTracks,
  backendConnected,
  streamConnected,
  onStreamChange,
  onCameraCreated,
}: TrafficVideoWorkspaceProps) {
  const [source, setSource] = useState<WorkspaceSource>('DEMO')
  const [videoFile, setVideoFile] = useState<File | null>(null)
  const [realWorldVideos, setRealWorldVideos] = useState<RealWorldVideoCatalogEntry[]>([])
  const [selectedRealWorldVideoId, setSelectedRealWorldVideoId] = useState('')
  const [realWorldCatalogError, setRealWorldCatalogError] = useState<string | null>(null)
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [detectionState, setDetectionState] = useState<'idle' | 'starting' | 'active' | 'paused' | 'error'>('idle')
  const [frameResult, setFrameResult] = useState<DetectionFrameResult | null>(null)
  const [frameNumber, setFrameNumber] = useState(0)
  const [timeline, setTimeline] = useState<TimelineEntry[]>([])
  const [trailsEnabled, setTrailsEnabled] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [videoReady, setVideoReady] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number } | null>(null)
  const [demoTime, setDemoTime] = useState(0)
  const [inferenceCameraId, setInferenceCameraId] = useState<number | null>(null)
  const [aiHealth, setAiHealth] = useState<AiHealth | null>(null)
  const [cameraProfiles, setCameraProfiles] = useState<CameraComplianceProfile[]>([])
  const [selectedProfileId, setSelectedProfileId] = useState('')
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null)
  const [uniqueVehicleCount, setUniqueVehicleCount] = useState(0)
  const [testSessionStats, setTestSessionStats] = useState({ frames: 0, trackObservations: 0, confidenceTotal: 0, confidenceSamples: 0, inferenceMsTotal: 0, startedAt: 0 })
  const [telemetryWindow, setTelemetryWindow] = useState<{ fps: number[]; inferenceMs: number[]; endToEndMs: number[] }>({ fps: [], inferenceMs: [], endToEndMs: [] })
  const [framePreviewUrl, setFramePreviewUrl] = useState<string | null>(null)
  const [framePreviewReady, setFramePreviewReady] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const framePreviewUrlRef = useRef<string | null>(null)
  const frameImageRef = useRef<HTMLImageElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const testFileInputRef = useRef<HTMLInputElement | null>(null)
  const providerRef = useRef(new BackendYoloDetectionProvider())
  const objectUrlRef = useRef<string | null>(null)
  const webcamStreamRef = useRef<MediaStream | null>(null)
  const sourceGenerationRef = useRef(0)
  const seenTracksRef = useRef(new Set<number>())
  const seenAnomaliesRef = useRef(new Set<string>())
  const testSessionStatsRef = useRef({ frames: 0, trackObservations: 0, confidenceTotal: 0, confidenceSamples: 0, inferenceMsTotal: 0, startedAt: 0 })
  const selectedRealWorldVideo = realWorldVideos.find((video) => video.id === selectedRealWorldVideoId) ?? null

  useEffect(() => {
    if (!backendConnected) {
      setRealWorldVideos([])
      setRealWorldCatalogError(null)
      return
    }
    const controller = new AbortController()
    api.realWorldVideos(controller.signal)
      .then(({ videos }) => {
        setRealWorldVideos(videos)
        setSelectedRealWorldVideoId((current) => videos.some((video) => video.id === current && video.available)
          ? current
          : videos.find((video) => video.available)?.id ?? '')
        setRealWorldCatalogError(null)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setRealWorldVideos([])
          setRealWorldCatalogError(reason instanceof Error ? reason.message : 'The real-world video catalog is unavailable.')
        }
      })
    return () => controller.abort()
  }, [backendConnected])

  const updateFramePreview = useCallback((blob: Blob | null) => {
    const previous = framePreviewUrlRef.current
    const next = blob ? URL.createObjectURL(blob) : null
    framePreviewUrlRef.current = next
    setFramePreviewUrl(next)
    setFramePreviewReady(false)
    if (previous) URL.revokeObjectURL(previous)
  }, [])

  const releaseWebcam = useCallback(() => {
    webcamStreamRef.current?.getTracks().forEach((track) => track.stop())
    webcamStreamRef.current = null
    setWebcamStream(null)
  }, [])

  const releaseFile = useCallback(() => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
    setObjectUrl(null)
    setVideoFile(null)
  }, [])

  const stopDetection = useCallback(() => {
    providerRef.current.stop()
    setDetecting(false)
    setDetectionState('paused')
  }, [])

  const prepareSourceSwitch = useCallback(() => {
    sourceGenerationRef.current += 1
    providerRef.current.stop()
    setDetecting(false)
    setDetectionState('idle')
    setFrameResult(null)
    setInferenceCameraId(null)
    setFrameNumber(0)
    seenTracksRef.current.clear()
    seenAnomaliesRef.current.clear()
    setAiHealth(null)
    setUniqueVehicleCount(0)
    const clearedTestStats = { frames: 0, trackObservations: 0, confidenceTotal: 0, confidenceSamples: 0, inferenceMsTotal: 0, startedAt: 0 }
    testSessionStatsRef.current = clearedTestStats
    setTestSessionStats(clearedTestStats)
    setTelemetryWindow({ fps: [], inferenceMs: [], endToEndMs: [] })
    updateFramePreview(null)
    releaseWebcam()
    releaseFile()
    setError(null)
    setVideoReady(false)
    setCurrentTime(0)
    setVideoDimensions(null)
    setTimeline([])
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.srcObject = null
    }
  }, [releaseFile, releaseWebcam, updateFramePreview])

  useEffect(() => () => {
    providerRef.current.stop()
    webcamStreamRef.current?.getTracks().forEach((track) => track.stop())
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    if (framePreviewUrlRef.current) URL.revokeObjectURL(framePreviewUrlRef.current)
  }, [])

  useEffect(() => {
    if (!backendConnected) {
      setCameraProfiles([])
      setSelectedProfileId('')
      setProfileLoadError(null)
      return
    }
    const controller = new AbortController()
    api.cameraComplianceProfiles(controller.signal)
      .then((response) => {
        setCameraProfiles(response.profiles)
        setSelectedProfileId((current) => response.profiles.some((profile) => profile.id === current) ? current : '')
        setProfileLoadError(response.status === 'unconfigured' ? response.detail : null)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setCameraProfiles([])
          setProfileLoadError(reason instanceof Error ? reason.message : 'Camera road/lane configuration could not be loaded.')
        }
      })
    return () => controller.abort()
  }, [backendConnected])

  useEffect(() => {
    if (!webcamStream) return
    const handleEnded = () => {
      providerRef.current.stop()
      setDetecting(false)
      setDetectionState('paused')
      setSource('OFFLINE')
      setVideoReady(false)
      setError('The webcam stream ended. Reconnect the camera to continue detection.')
      setTimeline((items) => [{ id: `webcam-ended-${Date.now()}`, time: new Date().toLocaleTimeString(), message: 'Webcam stream ended · tracker session released', kind: 'info' as const }, ...items].slice(0, 12))
      releaseWebcam()
    }
    const tracks = webcamStream.getVideoTracks()
    tracks.forEach((track) => track.addEventListener('ended', handleEnded))
    return () => tracks.forEach((track) => track.removeEventListener('ended', handleEnded))
  }, [releaseWebcam, webcamStream])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (source === 'WEBCAM' && webcamStream) {
      video.srcObject = webcamStream
      void video.play().then(() => setPlaying(true)).catch(() => setError('The webcam connected, but the browser could not start its video preview.'))
    } else {
      video.srcObject = null
    }
  }, [source, webcamStream])

  useEffect(() => {
    if (!detecting || inferenceCameraId === null) return
    if (!backendConnected) {
      setDetectionState('error')
      setDetecting(false)
      setError('AI detection backend disconnected. Video playback remains available, but inference has stopped.')
      providerRef.current.stop()
      return
    }
    let cancelled = false
    let timer = 0
    let nextFrame = 0
    const sampleIntervalMs = Math.ceil(1000 / DETECTION_FRAME_RATE)
    let nextSampleAt = performance.now()
    const scheduleNext = (minimumDelay = 0) => {
      const now = performance.now()
      const waitMs = Math.max(minimumDelay, nextSampleAt + sampleIntervalMs - now, 0)
      nextSampleAt = now + waitMs
      timer = window.setTimeout(process, waitMs)
    }
    const process = async () => {
      if (cancelled) return
      const video = videoRef.current
      if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.paused || document.visibilityState === 'hidden') {
        scheduleNext(Math.max(250, sampleIntervalMs))
        return
      }
      nextFrame += 1
      try {
        // Await each frame before scheduling the next: at most one sampled frame
        // and one backend inference request are in flight for a source session.
        const result = await providerRef.current.processFrame(video, nextFrame)
        if (cancelled) return
        if (!result) {
          scheduleNext()
          return
        }
        setFrameResult(result)
        updateFramePreview(result.frame_preview_blob ?? null)
        setFrameNumber(nextFrame)
        setDetectionState('active')
        const endToEndMs = result.performance?.end_to_end_ms
        const inferenceMs = result.performance?.inference_ms
        setTelemetryWindow((previous) => ({
          fps: endToEndMs && endToEndMs > 0 ? [...previous.fps, 1000 / endToEndMs].slice(-30) : previous.fps,
          inferenceMs: Number.isFinite(inferenceMs) ? [...previous.inferenceMs, inferenceMs as number].slice(-30) : previous.inferenceMs,
          endToEndMs: Number.isFinite(endToEndMs) ? [...previous.endToEndMs, endToEndMs as number].slice(-30) : previous.endToEndMs,
        }))
        if (source === 'REAL_WORLD_TEST' || source === 'WEBCAM') {
          const previous = testSessionStatsRef.current
          const confidenceValues = result.detections.map((vehicle) => vehicle.confidence).filter(Number.isFinite)
          const updated = {
            ...previous,
            frames: previous.frames + 1,
            trackObservations: previous.trackObservations + result.detections.length,
            confidenceTotal: previous.confidenceTotal + confidenceValues.reduce((sum, value) => sum + value, 0),
            confidenceSamples: previous.confidenceSamples + confidenceValues.length,
            inferenceMsTotal: previous.inferenceMsTotal + (result.performance?.inference_ms ?? 0),
          }
          testSessionStatsRef.current = updated
          setTestSessionStats(updated)
        }
        if (result.persistence_error) {
          setError(`AI inference is active, but other dashboard views could not sync: ${result.persistence_error}`)
        }
        const eventTime = new Date(result.timestamp).toLocaleTimeString()
        const newEntries: TimelineEntry[] = []
        for (const vehicle of result.detections) {
          if (!seenTracksRef.current.has(vehicle.track_id)) {
            seenTracksRef.current.add(vehicle.track_id)
            setUniqueVehicleCount(seenTracksRef.current.size)
            newEntries.push({ id: `track-${vehicle.track_id}`, time: eventTime, message: `${vehicle.class_name.toUpperCase()} #${vehicle.track_id} detected`, kind: 'vehicle' })
          }
        }
        for (const anomaly of result.anomalies) {
          const key = `${anomaly.type}:${anomaly.timestamp}:${anomaly.affected_vehicles.join(',')}`
          if (seenAnomaliesRef.current.has(key)) continue
          seenAnomaliesRef.current.add(key)
          newEntries.push({ id: key, time: eventTime, message: `${anomaly.type.replaceAll('_', ' ')} · ${anomaly.severity}`, kind: 'anomaly' })
        }
        if (newEntries.length) setTimeline((items) => [...newEntries, ...items].slice(0, 12))
        scheduleNext()
      } catch (reason) {
        if (cancelled || (reason instanceof DOMException && reason.name === 'AbortError')) return
        setError(reason instanceof Error ? reason.message : 'AI frame processing failed.')
        setDetectionState('error')
        setDetecting(false)
        providerRef.current.stop()
      }
    }
    timer = window.setTimeout(process, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      providerRef.current.stop()
    }
  }, [backendConnected, detecting, inferenceCameraId, source, updateFramePreview])

  const handleFile = useCallback((file: File | undefined, destination: 'UPLOAD' | 'REAL_WORLD_TEST' = 'UPLOAD') => {
    if (!file) return
    if (!ACCEPTED_VIDEO.test(file.name)) {
      setError('Choose an MP4, WebM, MOV, AVI, or MKV video file.')
      return
    }
    prepareSourceSwitch()
    const nextUrl = URL.createObjectURL(file)
    objectUrlRef.current = nextUrl
    setVideoFile(file)
    setObjectUrl(nextUrl)
    setSource(destination)
    if (destination === 'REAL_WORLD_TEST') setSelectedRealWorldVideoId('')
    setTimeline([{ id: 'ready', time: new Date().toLocaleTimeString(), message: `${file.name} ready for ${destination === 'REAL_WORLD_TEST' ? 'isolated real-world test' : 'live AI upload'}`, kind: 'info' }])
  }, [prepareSourceSwitch])

  const startWebcam = useCallback(async () => {
    prepareSourceSwitch()
    const generation = sourceGenerationRef.current
    setSource('WEBCAM')
    if (!navigator.mediaDevices?.getUserMedia) {
      setSource('OFFLINE')
      setError('This browser does not support webcam access. Use a recent browser over localhost or HTTPS.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      if (generation !== sourceGenerationRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      webcamStreamRef.current = stream
      setWebcamStream(stream)
      setVideoReady(true)
      setError(null)
      setTimeline([{ id: 'webcam', time: new Date().toLocaleTimeString(), message: 'Webcam connected · waiting for detection', kind: 'info' }])
    } catch (reason) {
      if (generation !== sourceGenerationRef.current) return
      setSource('OFFLINE')
      const name = reason instanceof DOMException ? reason.name : ''
      const messages: Record<string, string> = {
        NotAllowedError: 'Camera permission was denied. Allow camera access for this site in browser settings and try again.',
        PermissionDeniedError: 'Camera permission was denied. Allow camera access for this site in browser settings and try again.',
        NotFoundError: 'No camera is available. Connect a webcam or choose a traffic video.',
        DevicesNotFoundError: 'No camera is available. Connect a webcam or choose a traffic video.',
        NotReadableError: 'The camera is already in use by another application. Close it and try again.',
        TrackStartError: 'The camera could not start. Check whether another application is using it.',
        OverconstrainedError: 'The camera does not support the requested video settings.',
        SecurityError: 'Webcam access requires HTTPS or localhost. Open this app through its local development URL.',
      }
      setError(messages[name] ?? 'The webcam could not be started. Check browser permissions and camera availability.')
    }
  }, [prepareSourceSwitch])

  const selectDemo = useCallback(() => {
    prepareSourceSwitch()
    setSource('DEMO')
    setTimeline([{ id: 'demo', time: new Date().toLocaleTimeString(), message: 'Local demonstration clip ready', kind: 'info' }])
  }, [prepareSourceSwitch])

  const selectRealWorldTest = useCallback(() => {
    prepareSourceSwitch()
    setSourceMode('LIVE_VIDEO')
    setSource('REAL_WORLD_TEST')
    setSelectedRealWorldVideoId((current) => realWorldVideos.some((video) => video.id === current && video.available)
      ? current
      : realWorldVideos.find((video) => video.available)?.id ?? '')
    setTimeline([{ id: 'real-world-test', time: new Date().toLocaleTimeString(), message: 'Isolated real-world video test selected · results are not added to live histories', kind: 'info' }])
  }, [prepareSourceSwitch, realWorldVideos, setSourceMode])

  const selectCatalogVideo = useCallback((videoId: string) => {
    if (!realWorldVideos.some((video) => video.id === videoId && video.available)) return
    prepareSourceSwitch()
    setSourceMode('LIVE_VIDEO')
    setSelectedRealWorldVideoId(videoId)
    setSource('REAL_WORLD_TEST')
    const video = realWorldVideos.find((item) => item.id === videoId)
    setTimeline([{ id: `catalog-${videoId}`, time: new Date().toLocaleTimeString(), message: `${video?.title ?? 'Catalog video'} selected · source attribution available below`, kind: 'info' }])
  }, [prepareSourceSwitch, realWorldVideos, setSourceMode])

  const selectBackend = useCallback(() => {
    prepareSourceSwitch()
    setSourceMode('LIVE_VIDEO')
    setSource('BACKEND')
    if (camera?.source_type === 'LIVE_VIDEO') setTimeline([{ id: 'backend', time: new Date().toLocaleTimeString(), message: `Backend stream selected · ${camera.name}`, kind: 'info' }])
    else setTimeline([{ id: 'backend-empty', time: new Date().toLocaleTimeString(), message: 'Select a backend stream to view its annotated output', kind: 'info' }])
  }, [camera, prepareSourceSwitch, setSourceMode])

  const selectedCameraProfile = cameraProfiles.find((profile) => profile.id === selectedProfileId) ?? null

  const startDetection = useCallback(async () => {
    const video = videoRef.current
    if (!video || (source !== 'UPLOAD' && source !== 'REAL_WORLD_TEST' && source !== 'WEBCAM')) return
    if (!backendConnected) {
      setError('Backend AI is offline. Video playback and webcam preview remain available; connect the FastAPI backend to run YOLO + ByteTrack.')
      return
    }
    setError(null)
    setDetectionState('starting')
    try {
      const readiness = await api.aiHealth()
      if (readiness.status !== 'ready' || !readiness.model_loaded || !readiness.tracker_ready) {
        throw new Error(readiness.detail ?? 'The AI model or ByteTrack is not ready.')
      }
      setAiHealth(readiness)
      const sessionId = crypto.randomUUID()
      const isRealWorldTest = source === 'REAL_WORLD_TEST'
      const selectedName = videoFile?.name ?? selectedRealWorldVideo?.title ?? 'catalog traffic video'
      const sourceName = isRealWorldTest ? `Real-world test · ${selectedName}` : source === 'UPLOAD' ? `Upload ${selectedName}` : 'Browser webcam'
      const isWebcamValidation = source === 'WEBCAM'
      const isolatedValidation = isRealWorldTest || isWebcamValidation
      const cameraRecord = isolatedValidation ? null : await api.createCamera({
        name: `${sourceName} · ${sessionId.slice(0, 8)}`,
        location: source === 'UPLOAD' ? `Browser upload · ${videoFile?.name ?? 'local file'}` : 'Browser webcam stream',
        status: 'ACTIVE',
        source_type: 'LIVE_VIDEO',
      })
      const cameraId = cameraRecord?.id ?? 0
      providerRef.current.start(cameraId, sessionId, selectedCameraProfile, {
        source: isRealWorldTest ? 'real_world_video_test' : isWebcamValidation ? 'webcam_validation' : 'uploaded_video',
        sourceName: isRealWorldTest ? selectedName : source === 'UPLOAD' ? videoFile?.name : 'browser-webcam-validation',
        sourceWidth: video.videoWidth,
        sourceHeight: video.videoHeight,
        sourceDurationSeconds: (source === 'UPLOAD' || isRealWorldTest) && Number.isFinite(video.duration) ? video.duration : undefined,
      })
      setInferenceCameraId(cameraId)
      setFrameNumber(0)
      seenTracksRef.current.clear()
      setUniqueVehicleCount(0)
      const initialTestStats = { frames: 0, trackObservations: 0, confidenceTotal: 0, confidenceSamples: 0, inferenceMsTotal: 0, startedAt: performance.now() }
      testSessionStatsRef.current = initialTestStats
      setTestSessionStats(initialTestStats)
      setTelemetryWindow({ fps: [], inferenceMs: [], endToEndMs: [] })
      seenAnomaliesRef.current.clear()
      if (cameraRecord) onCameraCreated(cameraRecord)
      if (video.paused && (source === 'UPLOAD' || isRealWorldTest)) await video.play()
      setDetecting(true)
      setTimeline((items) => [{ id: `detect-${sessionId}`, time: new Date().toLocaleTimeString(), message: `${isolatedValidation ? 'Isolated validation · ' : ''}${readiness.model} on ${readiness.device ?? 'auto'} · YOLO + ByteTrack · ${DETECTION_FRAME_RATE} sampled FPS${selectedCameraProfile ? ` · ${selectedCameraProfile.name}` : ' · CAMERA CONTEXT NOT CONFIGURED'}`, kind: 'info' as const }, ...items].slice(0, 12))
    } catch (reason) {
      providerRef.current.stop()
      setDetectionState('error')
      setError(reason instanceof Error ? reason.message : 'Backend detection could not start.')
    }
  }, [backendConnected, onCameraCreated, selectedCameraProfile, selectedRealWorldVideo, source, videoFile])

  const stopSource = useCallback(() => {
    sourceGenerationRef.current += 1
    stopDetection()
    if (videoRef.current) videoRef.current.pause()
    setPlaying(false)
    if (source === 'WEBCAM') {
      releaseWebcam()
      setSource('OFFLINE')
      setVideoReady(false)
      setTimeline((items) => [{ id: `webcam-stop-${Date.now()}`, time: new Date().toLocaleTimeString(), message: 'Webcam stopped · camera tracks released', kind: 'info' as const }, ...items].slice(0, 12))
    } else if (source === 'BACKEND') {
      setSource('OFFLINE')
      onStreamChange(false)
    }
  }, [onStreamChange, releaseWebcam, source, stopDetection])

  const togglePlayback = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().then(() => setPlaying(true)).catch(() => setError('This browser could not play the selected video format.'))
    else { video.pause(); setPlaying(false) }
  }, [])

  const restartPlayback = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = 0
    setCurrentTime(0)
    void video.play().then(() => setPlaying(true)).catch(() => setError('This browser could not restart the selected video.'))
  }, [])

  const onDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    handleFile(event.dataTransfer.files.item(0) ?? undefined, source === 'REAL_WORLD_TEST' ? 'REAL_WORLD_TEST' : 'UPLOAD')
  }, [handleFile, source])

  const demoCount = DEMO_TRACKS.length
  const realWorldUpload = source === 'REAL_WORLD_TEST' && Boolean(videoFile)
  const actualMetric = source === 'BACKEND' ? metric : frameResult?.metrics
  const framePerformance = frameResult?.performance
  const runtimeInferenceDevice = framePerformance?.inference_device ?? aiHealth?.inference_device
  const runtimeCudaActive = runtimeInferenceDevice ? runtimeInferenceDevice === 'cuda' : Boolean(aiHealth?.cuda_active)
  const runtimeGpuMemory = framePerformance?.inference_device ? framePerformance.gpu_memory : aiHealth?.gpu_memory
  const runtimePrecision = framePerformance?.inference_device ? framePerformance.precision : aiHealth?.precision
  const activeCount = source === 'DEMO' ? demoCount : source === 'BACKEND' ? activeTracks.length : frameResult?.metrics.active_vehicle_count
  const speed = source === 'DEMO' ? 'DEMO' : actualMetric?.average_speed
  const speedUnit = source === 'DEMO' ? 'illustrative' : actualMetric?.speed_unit
  const density = source === 'DEMO' ? 'DEMO' : actualMetric?.density
  const flow = source === 'DEMO' ? 'DEMO' : actualMetric?.flow_rate
  const stopped = source === 'DEMO' ? '—' : actualMetric?.stopped_vehicle_count
  const anomalyCount = source === 'DEMO' ? '—' : frameResult?.anomalies.length ?? (source === 'BACKEND' ? '—' : undefined)
  const classCounts = source === 'DEMO'
    ? { car: 3, bus: 1, truck: 1, motorcycle: 1 }
    : frameResult?.metrics.active_vehicle_counts_by_class
      ?? (source === 'BACKEND' ? countClasses(activeTracks) : undefined)
  const displayedDetections = source === 'DEMO' ? [] : frameResult?.detections ?? []
  const videoSrc = source === 'DEMO' ? '/demo/traffic-demo.mp4' : source === 'UPLOAD' || realWorldUpload ? objectUrl ?? undefined : source === 'REAL_WORLD_TEST' && selectedRealWorldVideo ? api.realWorldVideoUrl(selectedRealWorldVideo.id) : undefined
  const selectedSourceLabel = source === 'UPLOAD' ? 'LIVE AI UPLOAD' : source === 'REAL_WORLD_TEST' ? 'REAL-WORLD VIDEO TEST' : source === 'WEBCAM' ? 'WEBCAM' : source === 'BACKEND' ? 'BACKEND STREAM' : source === 'DEMO' ? 'DEMO MODE' : 'OFFLINE'
  const statusLabel = source === 'DEMO'
    ? 'DEMO DETECTION · ILLUSTRATIVE'
    : !backendConnected && (source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'WEBCAM')
      ? 'AI DETECTION BACKEND OFFLINE'
      : detecting && detectionState === 'paused' ? 'VIDEO PAUSED · TRACKER SESSION RETAINED'
        : detecting && detectionState === 'active' ? 'DETECTION ACTIVE · BACKEND AI'
        : detecting || detectionState === 'starting' ? 'WAITING FOR FIRST AI RESULT'
          : detectionState === 'error' ? 'AI DETECTION ERROR'
            : source === 'WEBCAM' && webcamStream ? 'WEBCAM ACTIVE · VIDEO PREVIEW ONLY'
              : source === 'REAL_WORLD_TEST' && !videoFile && !selectedRealWorldVideo ? 'SELECT OR UPLOAD A TEST VIDEO'
              : (source === 'UPLOAD' || source === 'REAL_WORLD_TEST') && (videoFile || selectedRealWorldVideo) ? detectionState === 'paused' && frameResult
                ? 'DETECTION PAUSED · LAST RESULTS SHOWN'
                : 'VIDEO PLAYBACK ONLY · WAITING FOR DETECTION'
                : source === 'BACKEND' && streamConnected ? 'BACKEND STREAM LIVE'
                  : source === 'BACKEND' ? 'BACKEND STREAM OFFLINE' : 'CAMERA OFFLINE'
  const durationLabel = duration > 0 ? `${formatTime(currentTime)} / ${formatTime(duration)}` : source === 'WEBCAM' ? 'LIVE' : '--:-- / --:--'

  useEffect(() => {
    if (source !== 'DEMO') return
    let id = 0
    const tick = () => {
      setDemoTime(videoRef.current?.currentTime ?? 0)
      id = window.setTimeout(tick, 180)
    }
    id = window.setTimeout(tick, 180)
    return () => window.clearTimeout(id)
  }, [source])

  const sourceBadgeTone = source === 'DEMO' || !backendConnected ? 'text-app-warning' : source === 'BACKEND' && !streamConnected ? 'text-app-danger' : 'text-app-success'
  const currentVideoElement = framePreviewReady && frameImageRef.current ? frameImageRef.current : videoRef.current
  return <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
    <section className="min-w-0 overflow-hidden rounded-xl border border-app-line bg-app-panel shadow-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-app-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-app-canvas text-app-accent"><Camera size={15} /></div>
          <div className="min-w-0"><h2 className="truncate text-xs font-semibold text-app-text">Traffic video</h2><p className="mt-0.5 truncate text-[10px] text-app-muted">{source === 'UPLOAD' ? videoFile?.name ?? 'Local upload' : source === 'REAL_WORLD_TEST' ? videoFile?.name ?? selectedRealWorldVideo?.title ?? 'Select an attributed test video' : source === 'WEBCAM' ? 'Computer camera' : source === 'BACKEND' ? camera?.name ?? 'Select a configured camera' : 'Generated local demonstration clip'}</p></div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-md border border-app-line bg-app-canvas px-2 py-1 text-[9px] font-bold tracking-wide ${sourceBadgeTone}`}><span className={`h-1.5 w-1.5 rounded-full ${source === 'BACKEND' && streamConnected || source === 'WEBCAM' && webcamStream || source === 'UPLOAD' && videoFile ? 'animate-pulse bg-app-success' : 'bg-current'}`} />{selectedSourceLabel}</span>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-app-line px-4 py-3 sm:px-5">
        <button type="button" onClick={selectDemo} aria-pressed={source === 'DEMO'} className={sourceButtonClass(source === 'DEMO')}>Local demo</button>
        <button type="button" onClick={() => fileInputRef.current?.click()} aria-pressed={source === 'UPLOAD'} className={sourceButtonClass(source === 'UPLOAD')}><Upload size={12} />Upload video</button>
        <input ref={fileInputRef} type="file" accept=".mp4,.webm,.mov,.avi,.mkv,video/mp4,video/webm,video/quicktime,video/x-msvideo,video/x-matroska" className="hidden" onChange={(event) => { handleFile(event.target.files?.[0]); event.currentTarget.value = '' }} />
        <button type="button" onClick={selectRealWorldTest} aria-pressed={source === 'REAL_WORLD_TEST'} className={sourceButtonClass(source === 'REAL_WORLD_TEST')}>Real-world video test</button>
        <button type="button" onClick={() => void startWebcam()} aria-pressed={source === 'WEBCAM'} className={sourceButtonClass(source === 'WEBCAM')}><Camera size={12} />Start webcam</button>
        <button type="button" onClick={selectBackend} aria-pressed={source === 'BACKEND'} className={sourceButtonClass(source === 'BACKEND')}><Radio size={12} />Backend stream</button>
        <button type="button" onClick={stopSource} disabled={source === 'OFFLINE'} className={`${sourceButtonClass(false)} disabled:cursor-not-allowed disabled:opacity-40`}><Square size={11} />Stop</button>
      </div>

      {!backendConnected && <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-app-warning/20 bg-app-warning/5 px-4 py-2.5 text-[10px] text-app-text sm:px-5"><span className="flex items-center gap-2"><WifiOff size={13} className="text-app-warning" /><strong>AI DETECTION BACKEND OFFLINE</strong><span className="text-app-muted">Local video playback and webcam preview remain available. YOLO + ByteTrack needs the backend.</span></span><button type="button" onClick={() => window.location.reload()} className="font-bold text-app-accent underline">Retry</button></div>}

      {source === 'REAL_WORLD_TEST' && <div className="grid gap-3 border-b border-app-line bg-app-canvas/35 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-[220px] flex-1 gap-1 text-[8px] font-bold uppercase tracking-wide text-app-muted">Attributed test video from data/real-world-traffic
            <select aria-label="Real-world traffic test video" value={selectedRealWorldVideoId} disabled={detecting || !backendConnected || realWorldVideos.length === 0} onChange={(event) => selectCatalogVideo(event.target.value)} className="h-9 rounded-lg border border-app-line bg-app-panel px-2 text-[10px] font-medium normal-case tracking-normal text-app-text disabled:opacity-55">
              <option value="">{realWorldVideos.length ? 'Select an available MP4' : 'No catalog video is available'}</option>
              {realWorldVideos.map((video) => <option key={video.id} value={video.id} disabled={!video.available}>{video.title}{video.available ? '' : ' · download required'}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => testFileInputRef.current?.click()} disabled={detecting} className={sourceButtonClass(false)}><Upload size={12} />Upload test MP4</button>
          <input ref={testFileInputRef} type="file" accept=".mp4,video/mp4" className="hidden" onChange={(event) => { handleFile(event.target.files?.[0], 'REAL_WORLD_TEST'); event.currentTarget.value = '' }} />
        </div>
        {selectedRealWorldVideo && !videoFile && <p className="text-[9px] leading-4 text-app-muted">{selectedRealWorldVideo.camera_view}. Source: <a className="font-semibold text-app-accent underline" href={selectedRealWorldVideo.source_url} target="_blank" rel="noreferrer">{selectedRealWorldVideo.creator} · {selectedRealWorldVideo.license}</a> · {selectedRealWorldVideo.attribution}</p>}
        {source === 'REAL_WORLD_TEST' && videoFile && <p className="text-[9px] leading-4 text-app-warning">User-provided MP4. Verify that it is genuine real-world footage and that you have rights to process it; source and license are not independently verified.</p>}
        {realWorldCatalogError && <p role="status" className="text-[9px] text-app-warning">Catalog unavailable: {realWorldCatalogError}. You can still upload a source MP4 for an isolated test.</p>}
      </div>}

      <div
        className="relative aspect-video min-h-[250px] overflow-hidden bg-[#070b0e]"
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
      >
        {source === 'BACKEND' && camera?.source_type === 'LIVE_VIDEO' && <img key={camera.id} src={api.videoStreamUrl(camera.id)} alt={`Annotated stream from ${camera.name}`} onLoad={() => onStreamChange(true)} onError={() => onStreamChange(false)} className="absolute inset-0 h-full w-full object-contain" />}
        {(source === 'DEMO' || source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'WEBCAM') && <video
          key={source === 'UPLOAD' || realWorldUpload ? objectUrl ?? 'upload-pending' : source === 'REAL_WORLD_TEST' ? selectedRealWorldVideo?.id ?? source : source}
          ref={videoRef}
          crossOrigin={source === 'REAL_WORLD_TEST' && !realWorldUpload ? 'anonymous' : undefined}
          src={videoSrc}
          poster={source === 'DEMO' ? '/demo/traffic-poster.jpg' : undefined}
          autoPlay={source === 'DEMO' || source === 'WEBCAM'}
          loop={source === 'DEMO'}
          muted
          playsInline
          controls={source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'DEMO'}
          preload={source === 'DEMO' ? 'auto' : 'metadata'}
          onLoadedMetadata={(event) => {
            const media = event.currentTarget
            const mediaDuration = Number.isFinite(media.duration) ? media.duration : 0
            setDuration(mediaDuration)
            setVideoDimensions({ width: media.videoWidth, height: media.videoHeight })
            setVideoReady(true)
            setError(null)
            if (source === 'UPLOAD' || realWorldUpload) console.info('[Traffic Ops] Video metadata', {
              filename: videoFile?.name ?? selectedRealWorldVideo?.title ?? 'unknown', width: media.videoWidth, height: media.videoHeight,
              durationSeconds: mediaDuration, sourceFps: 'not exposed by the browser video element',
              sourceFrameCount: 'not exposed by the browser video element',
            })
          }}
          onLoadedData={() => setVideoReady(true)}
          onTimeUpdate={(event) => { setCurrentTime(event.currentTarget.currentTime); if (source === 'DEMO') setDemoTime(event.currentTarget.currentTime) }}
          onPlay={() => { setPlaying(true); if (source === 'REAL_WORLD_TEST' && detecting) setDetectionState('active') }}
          onPause={() => { setPlaying(false); if (source === 'REAL_WORLD_TEST' && detecting) setDetectionState('paused') }}
          onEnded={() => {
            if (source !== 'UPLOAD' && source !== 'REAL_WORLD_TEST') return
            stopDetection()
            setDetectionState('paused')
            setTimeline((items) => [{ id: `video-ended-${Date.now()}`, time: new Date().toLocaleTimeString(), message: 'Video ended · ByteTrack session released', kind: 'info' as const }, ...items].slice(0, 12))
          }}
          onError={(event) => {
            if (source !== 'UPLOAD' && source !== 'REAL_WORLD_TEST' && source !== 'DEMO') return
            const mediaError = event.currentTarget.error
            const codeMessage: Record<number, string> = {
              1: 'Playback was aborted.',
              2: 'The browser could not load the video resource.',
              3: 'The browser could not decode this video.',
              4: 'The video URL or codec is not supported.',
            }
            const detail = mediaError?.message?.trim() || codeMessage[mediaError?.code ?? 0] || 'Unknown media error.'
            setVideoReady(false)
            setError(import.meta.env.DEV
              ? `VIDEO ERROR: ${detail}\nSOURCE: ${videoSrc ?? '(no video source)'}`
              : 'This browser could not play the selected video. Try MP4 (H.264) or WebM.')
          }}
          className={`absolute inset-0 h-full w-full object-contain ${framePreviewReady ? 'opacity-0' : ''}`}
          aria-label={source === 'UPLOAD' || realWorldUpload ? `Uploaded traffic video ${videoFile?.name ?? ''}` : source === 'REAL_WORLD_TEST' ? `Real-world traffic test video ${selectedRealWorldVideo?.title ?? ''}` : source === 'WEBCAM' ? 'Live webcam preview' : 'Synthetic traffic demo clip'}
        />}
        {(source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'WEBCAM') && framePreviewUrl && <img
          ref={frameImageRef}
          src={framePreviewUrl}
          alt="Exact sampled video frame processed by YOLO and ByteTrack"
          onLoad={() => setFramePreviewReady(true)}
          className="absolute inset-0 h-full w-full object-contain"
        />}
        {(source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'WEBCAM' || source === 'DEMO') && videoReady && <DetectionOverlay video={currentVideoElement} detections={displayedDetections} coordinateWidth={frameResult?.width} coordinateHeight={frameResult?.height} anomalies={frameResult?.anomalies} trails={trailsEnabled} demoVehicles={source === 'DEMO' ? DEMO_TRACKS : undefined} demoTime={demoTime} />}

        {source === 'BACKEND' && (!camera || camera.source_type !== 'LIVE_VIDEO' || !streamConnected) && <div className="absolute inset-0 grid place-items-center p-6 text-center"><div className="max-w-sm"><Video size={26} className="mx-auto text-app-muted" /><p className="mt-3 text-xs font-semibold text-app-text">{camera?.source_type === 'SIMULATION' ? 'Simulation has no camera video' : camera ? 'Backend stream is offline' : 'No backend stream selected'}</p><p className="mt-1 text-[10px] leading-5 text-app-muted">{camera?.source_type === 'SIMULATION' ? 'Choose a live video source or use the local simulation page for simulated traffic.' : 'This is a stream published by the backend camera pipeline; it is separate from the browser webcam. Select a registered stream, upload video, or start the webcam.'}</p></div></div>}
        {source === 'OFFLINE' && <div className="absolute inset-0 grid place-items-center p-6 text-center"><div className="max-w-sm"><WifiOff size={26} className="mx-auto text-app-muted" /><p className="mt-3 text-xs font-semibold text-app-text">Camera source stopped</p><p className="mt-1 text-[10px] leading-5 text-app-muted">Select a local demo, upload footage, start the webcam, or connect a backend camera.</p></div></div>}
        {(source === 'DEMO' || detecting || source === 'REAL_WORLD_TEST' || source === 'WEBCAM') && <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-1.5"><span className={`rounded border px-2 py-1 text-[9px] font-bold tracking-wide ${source === 'DEMO' ? 'border-app-warning/35 bg-black/75 text-amber-200' : 'border-emerald-300/35 bg-black/75 text-emerald-200'}`}>{source === 'DEMO' ? 'DEMO VIDEO · LOCAL DEMONSTRATION' : source === 'REAL_WORLD_TEST' ? 'REAL-WORLD VIDEO TEST · YOLO + BYTE TRACK' : source === 'WEBCAM' ? 'ISOLATED WEBCAM VALIDATION · YOLO + BYTE TRACK' : 'YOLO + BYTE TRACK · BACKEND AI'}</span>{source === 'DEMO' && <span className="rounded border border-white/15 bg-black/75 px-2 py-1 text-[9px] font-bold tracking-wide text-white">DEMO DATA — NOT LIVE TRAFFIC</span>}</div>}
        {source === 'UPLOAD' && !videoFile && <div className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center"><div className="rounded-xl border border-dashed border-white/25 bg-black/55 px-8 py-7 text-white"><Upload size={22} className="mx-auto text-emerald-300" /><p className="mt-3 text-sm font-semibold">Drop traffic footage to analyze</p><p className="mt-1 text-[10px] text-white/65">MP4 · WebM · MOV · AVI · MKV</p></div></div>}
        {error && <div role="alert" className="absolute bottom-3 left-3 right-3 rounded-lg border border-rose-300/35 bg-black/85 px-3 py-2 text-[10px] leading-5 text-rose-100">{error}</div>}
      </div>

      <div className="space-y-3 border-t border-app-line px-4 py-3 sm:px-5">
        {(source === 'UPLOAD' || realWorldUpload) && videoFile && <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-app-muted"><span className="truncate font-semibold text-app-text">VIDEO READY · {videoFile.name}</span><span>{videoDimensions ? `${videoDimensions.width} × ${videoDimensions.height}` : 'Reading resolution…'}</span><span>{duration > 0 ? `Duration ${formatTime(duration)}` : 'Reading duration…'}</span></div>}
        {(source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'WEBCAM') && <div className="grid gap-2 rounded-lg border border-app-line bg-app-canvas/45 p-3 sm:grid-cols-[minmax(200px,.8fr)_minmax(0,1.2fr)] sm:items-center">
          <label className="grid gap-1 text-[8px] font-bold uppercase tracking-wide text-app-muted">Road / lane calibration profile
            <select aria-label="Road and lane calibration profile" value={selectedProfileId} disabled={detecting || !backendConnected || cameraProfiles.length === 0} onChange={(event) => setSelectedProfileId(event.target.value)} className="h-9 rounded-lg border border-app-line bg-app-panel px-2 text-[10px] font-medium normal-case tracking-normal text-app-text disabled:opacity-55">
              <option value="">No calibrated camera profile</option>
              {cameraProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {profile.lane_count} lanes</option>)}
            </select>
          </label>
          <p className={`text-[9px] leading-4 ${selectedCameraProfile ? 'text-app-success' : 'text-app-warning'}`}>
            {selectedCameraProfile
              ? `CAMERA CONTEXT ACTIVE · ${selectedCameraProfile.road_ids.join(', ')}. Apply it only if it matches this exact camera view. ${selectedCameraProfile.meters_per_pixel === null ? 'Speed is relative only; over-speeding checks are disabled until scale calibration is set.' : 'Calibrated scale enables km/h speed-limit checks. Test-only observations are not saved to live records.'}`
              : profileLoadError ?? 'CAMERA CONTEXT NOT CONFIGURED · road-rule tests stay off until a matching camera profile is configured. Relative speed is not km/h.'}
          </p>
        </div>}
        {(source === 'REAL_WORLD_TEST' || source === 'WEBCAM') && testSessionStats.frames > 0 && <div className="grid grid-cols-2 gap-2 rounded-lg border border-app-line bg-app-canvas/40 p-3 sm:grid-cols-4">
          <Metric label={source === 'WEBCAM' ? 'Validation frames' : 'Test frames'} value={String(testSessionStats.frames)} icon={<Video size={12} />} />
          <Metric label="Unique track IDs" value={String(uniqueVehicleCount)} icon={<ScanLine size={12} />} />
          <Metric label="Mean confidence" value={testSessionStats.confidenceSamples ? `${(testSessionStats.confidenceTotal / testSessionStats.confidenceSamples * 100).toFixed(1)}%` : '—'} icon={<Gauge size={12} />} />
          <Metric label="Mean YOLO latency" value={testSessionStats.frames ? `${(testSessionStats.inferenceMsTotal / testSessionStats.frames).toFixed(1)} ms` : '—'} icon={<Activity size={12} />} />
          <p className="col-span-full text-[8px] leading-4 text-app-muted">These are observed YOLO + ByteTrack outputs from an isolated browser session; test observations do not enter production traffic or violation histories.</p>
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          {(source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'DEMO') && <>
            <button type="button" onClick={togglePlayback} disabled={!videoReady} className={sourceButtonClass(false)}>{playing ? <Pause size={12} /> : <Play size={12} />}{playing ? 'Pause' : 'Play'}</button>
            <button type="button" onClick={restartPlayback} disabled={!videoReady} className={sourceButtonClass(false)}><RotateCcw size={12} />Restart</button>
            <input aria-label="Seek through video" type="range" min={0} max={duration || 0} step={0.1} value={Math.min(currentTime, duration || 0)} onChange={(event) => { const next = Number(event.target.value); if (videoRef.current) videoRef.current.currentTime = next; setCurrentTime(next) }} disabled={!videoReady || duration <= 0} className="min-w-[100px] flex-1 accent-emerald-400" />
            <span className="min-w-[92px] text-right text-[9px] tabular-nums text-app-muted">{durationLabel}</span>
          </>}
          {source === 'WEBCAM' && <span className="inline-flex items-center gap-1.5 text-[10px] text-app-muted"><Wifi size={12} className="text-app-success" />LIVE WEBCAM PREVIEW</span>}
          {source === 'BACKEND' && <span className="text-[10px] tabular-nums text-app-muted">{metric?.timestamp ? `Frame activity · ${new Date(metric.timestamp).toLocaleTimeString()}` : 'Waiting for backend frame data'}</span>}
          {(source === 'UPLOAD' || source === 'REAL_WORLD_TEST') && detecting && <span className="rounded border border-app-line px-2 py-1 text-[9px] font-bold tracking-wide text-app-muted">SAMPLED FRAME {frameNumber.toLocaleString()}</span>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {(source === 'UPLOAD' || source === 'REAL_WORLD_TEST' || source === 'WEBCAM') && <button type="button" onClick={() => void startDetection()} disabled={!videoReady || detecting || !backendConnected} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-app-accent px-3 text-[9px] font-bold tracking-wide text-[#06110e] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"><ScanLine size={13} />{detecting ? 'Detection active' : detectionState === 'paused' ? 'Start new session' : 'Start detection'}</button>}
            {detecting && <button type="button" onClick={stopDetection} className={sourceButtonClass(false)}><Square size={11} />Stop detection</button>}
            {source !== 'DEMO' && <button type="button" aria-pressed={trailsEnabled} onClick={() => setTrailsEnabled((enabled) => !enabled)} className={sourceButtonClass(trailsEnabled)}>{trailsEnabled ? 'Track trails on' : 'Track trails off'}</button>}
          </div>
          <span className={`text-[9px] font-bold tracking-wide ${detectionState === 'error' ? 'text-app-danger' : detecting || source === 'BACKEND' && streamConnected ? 'text-app-success' : 'text-app-muted'}`}>{statusLabel}</span>
        </div>
      </div>
      <div className="border-t border-app-line px-4 py-2 text-[9px] leading-4 text-app-muted sm:px-5">{source === 'DEMO' ? 'The local clip, boxes, IDs, and values are illustrative demonstration output. They are not YOLO inference or live traffic.' : source === 'REAL_WORLD_TEST' ? 'REAL-WORLD VIDEO TEST is isolated from live camera histories, simulation data, and demo records. Inference uses the same YOLO + ByteTrack service; only actual frames are shown.' : source === 'WEBCAM' ? 'Webcam validation uses a source-isolated ByteTrack session. It does not create a camera record or persist metrics, violations, or anomaly history.' : source === 'UPLOAD' ? 'Video stays in this browser. Sampled frames are sent to the configured local/backend YOLO service only after you start detection.' : 'Backend video and metrics are supplied by the selected camera pipeline.'}</div>
    </section>

    <aside className="space-y-4">
      <section className="rounded-xl border border-app-line bg-app-panel p-4 shadow-panel">
        <div className="flex items-center justify-between gap-2"><div><p className="text-[9px] font-bold uppercase tracking-[0.15em] text-app-muted">{source === 'REAL_WORLD_TEST' ? 'Test analytics' : 'Live analytics'}</p><h3 className="mt-1 text-xs font-semibold text-app-text">Detection metrics</h3></div><Activity size={15} className="text-app-accent" /></div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Metric label="Active tracking" value={displayValue(activeCount)} icon={<Video size={12} />} />
          <Metric label="Unique observed" value={source === 'DEMO' || source === 'BACKEND' ? '—' : String(uniqueVehicleCount)} icon={<ScanLine size={12} />} />
          <Metric label={source === 'REAL_WORLD_TEST' ? 'Avg speed · relative' : 'Average speed'} value={source === 'DEMO' ? '—' : formatMetric(speed, speedUnit)} icon={<Gauge size={12} />} />
          <Metric label={source === 'REAL_WORLD_TEST' ? 'Density · proxy' : 'Traffic density'} value={source === 'DEMO' ? '—' : typeof density === 'number' ? `${Math.round(density * 100)}%` : '—'} icon={<Activity size={12} />} />
          <Metric label={source === 'REAL_WORLD_TEST' ? 'Flow · line proxy' : 'Flow rate'} value={source === 'DEMO' ? '—' : typeof flow === 'number' ? `${flow.toFixed(1)}/min` : '—'} icon={<Radio size={12} />} />
          <Metric label="Stopped" value={source === 'DEMO' ? '—' : displayValue(stopped)} icon={<Pause size={12} />} />
          <Metric label="Anomalies" value={displayValue(anomalyCount)} icon={<AlertTriangle size={12} />} />
        </div>
        {aiHealth && <div className="mt-3 rounded-lg border border-app-line bg-app-canvas/50 px-3 py-2 text-[9px] text-app-muted">
          <p className="flex flex-wrap items-center justify-between gap-2 font-semibold text-app-text"><span>AI READY · {aiHealth.model} · {aiHealth.tracker}</span><span className={`rounded px-1.5 py-0.5 ${runtimeCudaActive ? 'bg-app-success/10 text-app-success' : 'bg-app-warning/10 text-app-warning'}`}>{runtimeCudaActive ? `CUDA ACTIVE · ${aiHealth.gpu_name ?? 'NVIDIA GPU'}` : 'CPU ACTIVE'}</span></p>
          <div className="mt-2 grid grid-cols-2 gap-y-1"><span>Inference device</span><span className="text-right text-app-text">{runtimeInferenceDevice?.toUpperCase() ?? (runtimeCudaActive ? 'CUDA' : 'CPU')}</span><span>Precision</span><span className="text-right text-app-text">{runtimePrecision ?? 'FP32'}</span><span>Input resolution</span><span className="text-right text-app-text">{frameResult ? `${frameResult.width} × ${frameResult.height}` : 'Waiting for frame'}</span><span>GPU status</span><span className="text-right text-app-text">{runtimeCudaActive ? 'Verified' : 'CPU execution'}</span><span>VRAM used / total</span><span className="text-right text-app-text">{runtimeGpuMemory ? `${(runtimeGpuMemory.used_mb / 1024).toFixed(1)} / ${(runtimeGpuMemory.total_mb / 1024).toFixed(1)} GB` : '—'}</span><span>Process VRAM</span><span className="text-right text-app-text">{runtimeGpuMemory ? `${(runtimeGpuMemory.process_allocated_mb / 1024).toFixed(2)} GB` : '—'}</span></div>
          <p className="mt-2">Model warm-up {aiHealth.warmup_complete ? `complete (${Math.round(aiHealth.warmup_ms ?? 0)} ms)` : 'not reported'}.</p>
          <p className="mt-1">{aiHealth.ambulance_detection_supported ? 'Ambulance class is present in this model.' : 'AMBULANCE DETECTION MODEL NOT CONFIGURED · this model has no ambulance class.'}</p>
        </div>}
        {source === 'REAL_WORLD_TEST' && <p className="mt-3 rounded-lg border border-app-warning/20 bg-app-warning/5 px-3 py-2 text-[9px] leading-4 text-app-muted">Test-only analytics are uncalibrated proxies: no camera-specific road ROI, capacity, or virtual crossing line is configured. Speed is relative image movement, not km/h. Use observed vehicle and track counts as the direct detection results.</p>}
        {framePerformance && <div className="mt-3 grid grid-cols-2 gap-2 text-[8px] text-app-muted"><p>Model {aiHealth?.model ?? '—'}</p><p>Precision {framePerformance.precision ?? runtimePrecision ?? '—'}</p><p>Current FPS {framePerformance.end_to_end_ms && framePerformance.end_to_end_ms > 0 ? (1000 / framePerformance.end_to_end_ms).toFixed(1) : '—'}</p><p>Average FPS {telemetryWindow.endToEndMs.length ? (telemetryWindow.endToEndMs.length * 1000 / telemetryWindow.endToEndMs.reduce((sum, value) => sum + value, 0)).toFixed(1) : '—'}</p><p>YOLO latency {framePerformance.inference_ms.toFixed(1)} ms</p><p>End-to-end {framePerformance.end_to_end_ms?.toFixed(1) ?? '—'} ms</p><p>ByteTrack {framePerformance.tracking_ms.toFixed(1)} ms</p><p>Active tracks {framePerformance.active_tracks ?? activeCount}</p><p className="col-span-2">VRAM {framePerformance.gpu_memory ? `${(framePerformance.gpu_memory.used_mb / 1024).toFixed(1)} / ${(framePerformance.gpu_memory.total_mb / 1024).toFixed(1)} GB · process ${(framePerformance.gpu_memory.process_allocated_mb / 1024).toFixed(2)} GB` : 'Unavailable on CPU execution'}</p></div>}
        {classCounts && <div className="mt-4 border-t border-app-line pt-3"><p className="text-[9px] font-bold uppercase tracking-wide text-app-muted">Vehicle classes {source === 'DEMO' ? '· illustrative' : ''}</p><div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5">{Object.entries(classCounts).map(([name, count]) => <div key={name} className="flex items-center justify-between gap-2 text-[10px]"><span className="capitalize text-app-muted">{name}</span><span className="font-semibold tabular-nums text-app-text">{count}</span></div>)}</div></div>}
        {!actualMetric && source !== 'DEMO' && <p className="mt-3 rounded-lg border border-app-line bg-app-canvas/60 px-3 py-2 text-[9px] leading-4 text-app-muted">{backendConnected ? 'Waiting for the first detection result. No measurements are estimated or filled in.' : 'AI detection backend is offline. No measurements are available.'}</p>}
        {source === 'DEMO' && <p className="mt-3 rounded-lg border border-app-warning/20 bg-app-warning/5 px-3 py-2 text-[9px] leading-4 text-app-muted">DEMO DATA — NOT LIVE TRAFFIC. This preset has no measured speed, density, flow, stopped-vehicle, or anomaly results.</p>}
        {frameResult?.anomalies.map((event, index) => <div key={`${event.type}-${event.timestamp}-${index}`} className="mt-2 rounded-lg border border-app-danger/25 bg-app-danger/5 px-3 py-2"><p className="text-[9px] font-bold tracking-wide text-app-danger">{event.type.replaceAll('_', ' ')} · {event.severity}</p><p className="mt-1 text-[9px] text-app-muted">{event.description}</p></div>)}
      </section>

      <section className="rounded-xl border border-app-line bg-app-panel shadow-panel">
        <div className="flex items-center justify-between border-b border-app-line px-4 py-3"><div><p className="text-[9px] font-bold uppercase tracking-[0.15em] text-app-muted">Detection timeline</p><h3 className="mt-1 text-xs font-semibold text-app-text">Recent activity</h3></div><span className="text-[9px] text-app-muted">{timeline.length} events</span></div>
        {timeline.length ? <ol className="max-h-[260px] space-y-0 overflow-y-auto p-3">{timeline.map((item) => <li key={item.id} className="flex gap-2.5 border-l border-app-line py-2 pl-3 first:pt-1 last:pb-1"><span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${item.kind === 'anomaly' ? 'bg-app-danger' : item.kind === 'vehicle' ? 'bg-app-success' : 'bg-app-accent'}`} /><div className="min-w-0"><p className="text-[9px] leading-4 text-app-text">{item.message}</p><time className="text-[8px] tabular-nums text-app-muted">{item.time}</time></div></li>)}</ol> : <p className="px-4 py-6 text-center text-[9px] text-app-muted">{source === 'UPLOAD' || source === 'WEBCAM' ? 'Start backend detection to populate actual events.' : source === 'BACKEND' ? 'Waiting for camera events.' : 'Choose a source to begin.'}</p>}
      </section>
    </aside>
  </div>
}

function Metric({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return <div className="min-w-0 rounded-lg border border-app-line bg-app-canvas/60 p-3"><div className="flex items-center justify-between gap-1 text-app-muted"><span className="truncate text-[8px] font-bold uppercase tracking-wide">{label}</span>{icon}</div><p className="mt-2 truncate text-base font-semibold tabular-nums text-app-text">{value}</p></div>
}

function sourceButtonClass(selected: boolean) {
  return `inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-[9px] font-bold uppercase tracking-wide transition ${selected ? 'border-app-accent/40 bg-app-accent/10 text-app-accent' : 'border-app-line bg-app-canvas/60 text-app-text hover:border-app-accent/35 hover:text-app-accent'}`
}

function displayValue(value: number | string | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value : '—'
}

function formatMetric(value: number | string | null | undefined, unit?: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (!unit || unit === 'unknown') return value.toFixed(1)
  if (unit.toLowerCase().includes('px')) return `${value.toFixed(1)} px/s`
  return `${value.toFixed(1)} ${unit}`
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0')
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0')
  return `${minutes}:${remainder}`
}

function countClasses(vehicles: TrackedVehicleUpdate[]): Record<string, number> {
  return vehicles.reduce<Record<string, number>>((counts, vehicle) => {
    counts[vehicle.vehicle_type] = (counts[vehicle.vehicle_type] ?? 0) + 1
    return counts
  }, {})
}
