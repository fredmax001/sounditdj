import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDropzone } from 'react-dropzone'
import {
  Bookmark,
  CircleDot,
  Download,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Library,
  Music,
  Pause,
  Play,
  Search,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Video,
  Volume2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import useVisualizerStore from '@store/visualizerStore'
import useLibraryStore from '@store/libraryStore'
import useAuthStore from '@store/authStore'
import { MEDIA_BASE_URL } from '@config/axios'
import {
  BACKGROUNDS,
  BRAND_PALETTES,
  EXPORT_PRESETS,
  RENDERERS,
  VISUALIZER_COLLECTIONS,
  drawBackground,
  drawTextLayers,
} from '../visualizer/renderers'
import { SMOOTHING_PRESETS } from '../visualizer/analyzer'

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function formatSec(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

const AUDIO_EXT_RE = /\.(mp3|wav|flac|aac|m4a|ogg|aiff|aif|opus)$/i

export default function Visualizer() {
  const canvasRef = useRef(null)
  const audioRef = useRef(null)
  const frameRef = useRef(null)
  const logoImgRef = useRef(null)
  const bgImgRef = useRef(null)
  const renderStateRef = useRef({})
  const mediaRecorderRef = useRef(null)
  const recordedChunksRef = useRef([])

  const [showSettings, setShowSettings] = useState(true)
  const [showLibraryPicker, setShowLibraryPicker] = useState(false)
  const [libraryQuery, setLibraryQuery] = useState('')
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.9)
  const [isRecording, setIsRecording] = useState(false)
  const [recordingSec, setRecordingSec] = useState(0)
  const [presetName, setPresetName] = useState('')

  const token = useAuthStore((s) => s.token)
  const { tracks: libraryTracks, fetchTracks } = useLibraryStore()

  const {
    visualType,
    setVisualType,
    primaryColor,
    secondaryColor,
    highlightColor,
    backgroundStyle,
    setBackgroundStyle,
    paletteId,
    setPalette,
    sensitivity,
    setSensitivity,
    smoothingPreset,
    setSmoothingPreset,
    audioFile,
    audioUrl,
    audioTitle,
    isPlaying,
    setIsPlaying,
    initAudio,
    updateBands,
    resumeAudio,
    setAudioFile,
    setAudioFromTrack,
    analyzer,
    backgroundImage,
    setBackgroundImage,
    logoImage,
    setLogoImage,
    logoPosition,
    setLogoPosition,
    logoSize,
    setLogoSize,
    textLayers,
    setTextLayer,
    addTextLayer,
    removeTextLayer,
    exportPresetId,
    setExportPresetId,
    exportQuality,
    setExportQuality,
    isExporting,
    exportProgress,
    exportVideo,
    presets,
    fetchPresets,
    savePreset,
    applyPreset,
    deletePreset,
  } = useVisualizerStore()

  useEffect(() => {
    fetchPresets()
    if (!libraryTracks.length) fetchTracks()
  }, [fetchPresets, fetchTracks, libraryTracks.length])

  const exportPreset = EXPORT_PRESETS.find((p) => p.id === exportPresetId) || EXPORT_PRESETS[2]
  const collections = useMemo(() => {
    const groups = new Map()
    for (const item of VISUALIZER_COLLECTIONS) {
      if (!groups.has(item.collection)) groups.set(item.collection, [])
      groups.get(item.collection).push(item)
    }
    return [...groups.entries()]
  }, [])

  const filteredLibraryTracks = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase()
    const list = q
      ? libraryTracks.filter(
          (t) =>
            String(t.title || '').toLowerCase().includes(q) ||
            String(t.artist || '').toLowerCase().includes(q) ||
            String(t.filename || '').toLowerCase().includes(q),
        )
      : libraryTracks
    return list.slice(0, 60)
  }, [libraryTracks, libraryQuery])

  const onAudioDrop = useCallback((accepted) => {
    const file = accepted[0]
    if (!file) return
    const validType = file.type?.startsWith('audio/') || AUDIO_EXT_RE.test(file.name || '')
    if (!validType) {
      toast.error('Please upload a supported audio file (MP3, WAV, FLAC, AAC, M4A, OGG, AIFF)')
      return
    }
    setCurrentTime(0)
    setDuration(0)
    setAudioFile(file)
    toast.success(`Loaded "${file.name}"`)
  }, [setAudioFile])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: onAudioDrop,
    accept: { 'audio/*': ['.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg', '.aiff', '.aif'] },
    maxFiles: 1,
  })

  const onLogoDrop = useCallback(async (accepted) => {
    const file = accepted[0]
    if (!file) return
    const dataUrl = await fileToDataUrl(file)
    const img = new Image()
    img.onload = () => { logoImgRef.current = img }
    img.src = dataUrl
    setLogoImage(dataUrl)
  }, [setLogoImage])

  const onBgDrop = useCallback(async (accepted) => {
    const file = accepted[0]
    if (!file) return
    const dataUrl = await fileToDataUrl(file)
    const img = new Image()
    img.onload = () => { bgImgRef.current = img }
    img.src = dataUrl
    setBackgroundImage(dataUrl)
  }, [setBackgroundImage])

  const logoDrop = useDropzone({ onDrop: onLogoDrop, accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.svg'] }, maxFiles: 1 })
  const bgDrop = useDropzone({ onDrop: onBgDrop, accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp'] }, maxFiles: 1 })

  useEffect(() => {
    if (audioRef.current && audioUrl) {
      audioRef.current.src = audioUrl
      audioRef.current.volume = volume
      audioRef.current.load()
    }
  }, [audioUrl])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume])

  useEffect(() => {
    if (logoImage) {
      const img = new Image()
      img.onload = () => { logoImgRef.current = img }
      img.src = logoImage
    } else {
      logoImgRef.current = null
    }
  }, [logoImage])

  useEffect(() => {
    if (backgroundImage) {
      const img = new Image()
      img.onload = () => { bgImgRef.current = img }
      img.src = backgroundImage
    } else {
      bgImgRef.current = null
    }
  }, [backgroundImage])

  // Track recording elapsed seconds
  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0)
      return undefined
    }
    const start = Date.now()
    const timer = setInterval(() => {
      setRecordingSec(Math.floor((Date.now() - start) / 1000))
    }, 500)
    return () => clearInterval(timer)
  }, [isRecording])

  const drawFrame = useCallback((time = performance.now()) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const width = canvas.width
    const height = canvas.height
    const bands = isPlaying ? updateBands() : { bass: 0, mid: 0, high: 0, overall: 0, kick: 0, frequencyData: null, timeData: null }
    const palette = {
      primary: primaryColor,
      secondary: secondaryColor,
      highlight: highlightColor,
      background: '#00101D',
    }

    ctx.clearRect(0, 0, width, height)
    if (bgImgRef.current) {
      const img = bgImgRef.current
      const scale = Math.max(width / img.width, height / img.height)
      const dx = (width - img.width * scale) / 2
      const dy = (height - img.height * scale) / 2
      ctx.drawImage(img, dx, dy, img.width * scale, img.height * scale)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)'
      ctx.fillRect(0, 0, width, height)
    } else {
      drawBackground(ctx, width, height, palette, backgroundStyle, time, bands)
    }

    const renderer = RENDERERS[visualType] || RENDERERS['spectrum-pro']
    renderer({
      ctx,
      width,
      height,
      bands,
      palette,
      sensitivity,
      time,
      frequencyData: bands.frequencyData,
      timeData: bands.timeData,
      state: renderStateRef.current,
    })

    const enabledText = textLayers.filter((layer) => layer.enabled && layer.text)
    drawTextLayers(ctx, width, height, enabledText, bands)

    if (logoImgRef.current) {
      const size = (Math.min(width, height) * logoSize) / 100
      const x = (width * logoPosition.x) / 100 - size / 2
      const y = (height * logoPosition.y) / 100 - size / 2
      ctx.save()
      ctx.globalAlpha = 0.98
      ctx.drawImage(logoImgRef.current, x, y, size, size)
      ctx.restore()
    }

    const vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.2, width / 2, height / 2, Math.max(width, height) * 0.7)
    vignette.addColorStop(0, 'rgba(0,0,0,0)')
    vignette.addColorStop(1, 'rgba(0,0,0,0.22)')
    ctx.fillStyle = vignette
    ctx.fillRect(0, 0, width, height)
  }, [isPlaying, updateBands, primaryColor, secondaryColor, highlightColor, backgroundStyle, visualType, sensitivity, textLayers, logoPosition, logoSize])

  useEffect(() => {
    let active = true
    const loop = (time) => {
      if (!active) return
      drawFrame(time)
      frameRef.current = requestAnimationFrame(loop)
    }
    frameRef.current = requestAnimationFrame(loop)
    return () => {
      active = false
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
    }
  }, [drawFrame])

  const handlePlay = async () => {
    if (!audioRef.current || !audioUrl) return
    try {
      await initAudio(audioRef.current)
      await resumeAudio()
      await audioRef.current.play()
      setIsPlaying(true)
    } catch (error) {
      console.error(error)
      toast.error('Could not start audio playback')
    }
  }

  const handlePause = () => {
    audioRef.current?.pause()
    setIsPlaying(false)
  }

  const handleSeek = (e) => {
    const nextTime = Number(e.target.value)
    if (audioRef.current && Number.isFinite(nextTime)) {
      audioRef.current.currentTime = nextTime
      setCurrentTime(nextTime)
    }
  }

  const handleSelectLibraryTrack = (track) => {
    const url = setAudioFromTrack(track, token)
    if (!url) {
      toast.error('Track has no playable audio file path')
      return
    }
    setCurrentTime(0)
    setDuration(Number(track.duration) || 0)
    setShowLibraryPicker(false)
    toast.success(`Loaded "${track.title || track.filename}"`)
  }

  const handleToggleLocalRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop()
      setIsRecording(false)
      return
    }
    const canvas = canvasRef.current
    if (!canvas || !audioRef.current || !audioUrl) {
      toast.error('Load an audio track first')
      return
    }
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      toast.error('Client-side video capture is not supported in this browser')
      return
    }
    try {
      await initAudio(audioRef.current)
      await resumeAudio()
      if (!isPlaying) {
        await audioRef.current.play()
        setIsPlaying(true)
      }

      const canvasStream = canvas.captureStream(30)
      const audioStream = analyzer.getCaptureStream()
      const tracks = [...canvasStream.getVideoTracks(), ...(audioStream ? audioStream.getAudioTracks() : [])]
      const combined = new MediaStream(tracks)

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : ''
      recordedChunksRef.current = []
      const recorder = new MediaRecorder(combined, mimeType ? { mimeType, videoBitsPerSecond: exportQuality === 'high' ? 8_000_000 : exportQuality === 'medium' ? 4_000_000 : 2_000_000 } : undefined)
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data)
      }
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: mimeType || 'video/webm' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `${(audioTitle || 'visualizer').replace(/[^a-z0-9-_]+/gi, '_')}-${visualType}-${exportPreset.id}.webm`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        setTimeout(() => URL.revokeObjectURL(url), 5000)
        toast.success('Local visualizer video saved!')
      }
      mediaRecorderRef.current = recorder
      recorder.start(500)
      setIsRecording(true)
      toast.success('Recording live visualizer output... Click Stop to save video.')
    } catch (err) {
      console.error(err)
      toast.error(err?.message || 'Could not start local video recording')
    }
  }

  const handleServerExport = async () => {
    if (!audioFile) {
      toast.error('Server MP4 render requires a dropped/uploaded file. Use "Record Video" for library tracks.')
      return
    }
    try {
      const downloadUrl = await exportVideo()
      const fullUrl = downloadUrl?.startsWith('http') ? downloadUrl : `${MEDIA_BASE_URL}${downloadUrl}`
      const link = document.createElement('a')
      link.href = fullUrl
      link.download = `${audioFile.name.replace(/\.[^.]+$/, '')}-${visualType}.mp4`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      toast.success('Server MP4 export completed')
    } catch (error) {
      console.error(error)
      toast.error(error?.response?.data?.error || error.message || 'Server export failed')
    }
  }

  const handleSavePreset = async () => {
    const clean = presetName.trim()
    if (!clean) {
      toast.error('Enter a preset name')
      return
    }
    try {
      await savePreset(clean)
      setPresetName('')
      toast.success(`Saved preset "${clean}"`)
    } catch (err) {
      toast.error(err?.message || 'Could not save preset')
    }
  }

  const isVerticalOrSquare = exportPreset.height >= exportPreset.width

  return (
    <div className="h-full overflow-auto bg-background-primary">
      <div className="max-w-7xl mx-auto p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-text-primary">Visualizer Studio</h1>
            <p className="text-sm text-text-muted mt-1">
              Band-aware FFT (bass 20–250Hz, mid 250–4kHz, high 4–20kHz), kick detection, overlays, library track playback & social exports.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowLibraryPicker(true)}
              className="px-3 py-2 bg-brand-accent/15 border border-brand-accent/40 rounded-lg text-brand-accent hover:bg-brand-accent hover:text-brand-primary text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Library className="w-4 h-4" />
              <span>Pick Library Track</span>
            </button>
            <button onClick={() => setShowSettings((v) => !v)} className="px-3 py-2 border border-border rounded-lg text-text-secondary hover:text-text-primary flex items-center gap-2 text-xs">
              <Settings className="w-4 h-4" /> {showSettings ? 'Hide' : 'Show'} controls
            </button>
          </div>
        </div>

        <div className="grid xl:grid-cols-[1.35fr_1fr] gap-5">
          <div className="space-y-4">
            <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
              {/* True-aspect stage matching selected export preset */}
              <div className="flex items-center justify-center bg-[#000a14] rounded-lg p-2 border border-border/60 min-h-[300px]">
                <div
                  className="relative w-full rounded-lg overflow-hidden bg-[#00101D] border border-border flex items-center justify-center"
                  style={{
                    aspectRatio: `${exportPreset.width} / ${exportPreset.height}`,
                    maxHeight: isVerticalOrSquare ? '520px' : '460px',
                    maxWidth: isVerticalOrSquare ? `${Math.round((520 * exportPreset.width) / exportPreset.height)}px` : '100%',
                  }}
                >
                  {!audioUrl ? (
                    <div {...getRootProps()} className={`absolute inset-0 flex flex-col items-center justify-center cursor-pointer transition-colors p-4 text-center ${isDragActive ? 'bg-brand-accent/10' : ''}`}>
                      <input {...getInputProps()} />
                      <Upload className="w-10 h-10 text-brand-accent mb-3" />
                      <div className="text-text-primary font-medium">Drop audio to start</div>
                      <div className="text-text-muted text-xs mt-1">MP3, WAV, FLAC, AAC, M4A, OGG, AIFF — or pick from Library above</div>
                    </div>
                  ) : (
                    <canvas
                      ref={canvasRef}
                      width={exportPreset.width}
                      height={exportPreset.height}
                      className="w-full h-full object-contain"
                    />
                  )}
                </div>
              </div>

              {audioUrl && (
                <div className="space-y-2 pt-1">
                  <audio
                    ref={audioRef}
                    crossOrigin="anonymous"
                    onLoadedMetadata={() => setDuration(audioRef.current?.duration || 0)}
                    onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime || 0)}
                    onEnded={() => {
                      setIsPlaying(false)
                      if (isRecording) mediaRecorderRef.current?.stop()
                      setIsRecording(false)
                    }}
                  />
                  <div className="flex items-center gap-3">
                    <button onClick={isPlaying ? handlePause : handlePlay} className="w-10 h-10 rounded-full bg-brand-accent text-brand-primary flex items-center justify-center shrink-0 shadow-sm">
                      {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-medium text-text-primary truncate">{audioTitle || audioFile?.name || 'Loaded Audio'}</span>
                        <span className="font-mono text-text-muted shrink-0">{formatSec(currentTime)} / {formatSec(duration)}</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={duration || 100}
                        step={0.1}
                        value={Math.min(currentTime, duration || 100)}
                        onChange={handleSeek}
                        className="w-full accent-[#FAE1AF] cursor-pointer"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Volume2 className="w-3.5 h-3.5 text-text-muted" />
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={volume}
                        onChange={(e) => setVolume(parseFloat(e.target.value))}
                        className="w-16 accent-[#95CDFB] cursor-pointer"
                      />
                    </div>
                    <button
                      onClick={() => {
                        handlePause()
                        setAudioFile(null)
                      }}
                      title="Unload audio"
                      className="p-1.5 rounded text-text-muted hover:text-red-400 hover:bg-background-tertiary"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-text-muted">
                    <span>Canvas {exportPreset.width}×{exportPreset.height} ({exportPreset.label} · {exportPreset.ratio})</span>
                    <span>Bass/Mid/High + Kick reactive</span>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-text-primary"><Sparkles className="w-4 h-4 text-brand-accent" /> Premium collections</div>
              {collections.map(([collection, items]) => (
                <div key={collection}>
                  <div className="text-[11px] uppercase tracking-wider text-text-muted mb-2">{collection}</div>
                  <div className="flex flex-wrap gap-2">
                    {items.map((item) => (
                      <button key={item.id} onClick={() => setVisualType(item.id)} className={`px-3 py-2 rounded-lg text-sm border transition-colors ${visualType === item.id ? 'bg-brand-accent/15 border-brand-accent/40 text-brand-accent' : 'bg-background-primary border-border text-text-secondary hover:text-text-primary'}`}>
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {showSettings && (
            <div className="space-y-4">
              {/* Saved Presets */}
              <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                <div className="text-sm font-medium text-text-primary flex items-center gap-2">
                  <Bookmark className="w-4 h-4 text-brand-accent" /> Presets
                </div>
                <div className="flex gap-2">
                  <input
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="Save current style..."
                    className="flex-1 bg-background-primary border border-border rounded-lg px-2.5 py-1.5 text-xs text-text-primary"
                  />
                  <button
                    onClick={handleSavePreset}
                    className="px-3 py-1.5 bg-brand-accent text-brand-primary rounded-lg text-xs font-semibold"
                  >
                    Save
                  </button>
                </div>
                {presets.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {presets.map((p) => (
                      <div key={p.id || p.name} className="inline-flex items-center gap-1 bg-background-primary border border-border rounded-lg px-2 py-1 text-xs">
                        <button onClick={() => applyPreset(p)} className="text-text-secondary hover:text-brand-accent">
                          {p.name}
                        </button>
                        {p.local && (
                          <button onClick={() => deletePreset(p.id)} className="text-text-muted hover:text-red-400">
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                <div className="text-sm font-medium text-text-primary">Audio reaction</div>
                <div>
                  <label className="text-[11px] uppercase tracking-wider text-text-muted">Smoothing</label>
                  <select value={smoothingPreset} onChange={(e) => setSmoothingPreset(e.target.value)} className="mt-1 w-full bg-background-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary">
                    {Object.entries(SMOOTHING_PRESETS).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] uppercase tracking-wider text-text-muted">Sensitivity: {Number(sensitivity).toFixed(2)}</label>
                  <input type="range" min="0.4" max="2.5" step="0.05" value={sensitivity} onChange={(e) => setSensitivity(e.target.value)} className="w-full mt-1" />
                </div>
              </div>

              <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                <div className="text-sm font-medium text-text-primary flex items-center gap-2"><Layers className="w-4 h-4 text-brand-accent" /> Palette & background</div>
                <div className="grid grid-cols-2 gap-2">
                  {BRAND_PALETTES.map((palette) => (
                    <button key={palette.id} onClick={() => setPalette(palette.id)} className={`rounded-lg p-2 border text-left ${paletteId === palette.id ? 'border-brand-accent/40' : 'border-border'}`}>
                      <div className="h-8 rounded mb-2" style={{ background: `linear-gradient(135deg, ${palette.primary}, ${palette.secondary})` }} />
                      <div className="text-xs text-text-primary">{palette.label}</div>
                    </button>
                  ))}
                </div>
                <select value={backgroundStyle} onChange={(e) => setBackgroundStyle(e.target.value)} className="w-full bg-background-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary">
                  {BACKGROUNDS.map((bg) => <option key={bg.id} value={bg.id}>{bg.label} (animated)</option>)}
                </select>
                <div {...bgDrop.getRootProps()} className="border border-dashed border-border rounded-lg p-3 text-sm text-text-secondary cursor-pointer">
                  <input {...bgDrop.getInputProps()} />
                  <div className="flex items-center gap-2"><ImageIcon className="w-4 h-4" /> {backgroundImage ? 'Replace background image' : 'Upload custom background image'}</div>
                </div>
                {backgroundImage && <button onClick={() => setBackgroundImage(null)} className="text-xs text-text-muted hover:text-text-primary">Remove background image</button>}
              </div>

              <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                <div className="text-sm font-medium text-text-primary flex items-center gap-2"><ImagePlus className="w-4 h-4 text-brand-accent" /> Logo overlay</div>
                <div {...logoDrop.getRootProps()} className="border border-dashed border-border rounded-lg p-3 text-sm text-text-secondary cursor-pointer">
                  <input {...logoDrop.getInputProps()} />
                  {logoImage ? 'Replace logo image' : 'Upload logo/image overlay'}
                </div>
                {logoImage && (
                  <div className="space-y-2">
                    <label className="text-[11px] text-text-muted">X {logoPosition.x}%</label>
                    <input type="range" min="0" max="100" value={logoPosition.x} onChange={(e) => setLogoPosition({ ...logoPosition, x: Number(e.target.value) })} className="w-full" />
                    <label className="text-[11px] text-text-muted">Y {logoPosition.y}%</label>
                    <input type="range" min="0" max="100" value={logoPosition.y} onChange={(e) => setLogoPosition({ ...logoPosition, y: Number(e.target.value) })} className="w-full" />
                    <label className="text-[11px] text-text-muted">Size {logoSize}%</label>
                    <input type="range" min="5" max="40" value={logoSize} onChange={(e) => setLogoSize(Number(e.target.value))} className="w-full" />
                    <button onClick={() => setLogoImage(null)} className="text-xs text-text-muted hover:text-text-primary">Remove logo</button>
                  </div>
                )}
              </div>

              <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-medium text-text-primary flex items-center gap-2"><Type className="w-4 h-4 text-brand-accent" /> Text layers</div>
                  <button onClick={addTextLayer} className="text-xs px-2 py-1 border border-border rounded text-text-secondary">Add</button>
                </div>
                {textLayers.map((layer) => (
                  <div key={layer.id} className="border border-border rounded-lg p-3 space-y-2 bg-background-primary">
                    <div className="flex items-center gap-2">
                      <input type="checkbox" checked={layer.enabled} onChange={(e) => setTextLayer(layer.id, { enabled: e.target.checked })} />
                      <input value={layer.text} onChange={(e) => setTextLayer(layer.id, { text: e.target.value })} className="flex-1 bg-background-secondary border border-border rounded px-2 py-1.5 text-sm text-text-primary" placeholder="Text" />
                      {layer.id.startsWith('text-') && <button onClick={() => removeTextLayer(layer.id)} className="text-xs text-text-muted">Remove</button>}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input type="number" value={layer.x} onChange={(e) => setTextLayer(layer.id, { x: Number(e.target.value) })} className="bg-background-secondary border border-border rounded px-2 py-1 text-xs text-text-primary" placeholder="X%" />
                      <input type="number" value={layer.y} onChange={(e) => setTextLayer(layer.id, { y: Number(e.target.value) })} className="bg-background-secondary border border-border rounded px-2 py-1 text-xs text-text-primary" placeholder="Y%" />
                      <input type="number" value={layer.size} onChange={(e) => setTextLayer(layer.id, { size: Number(e.target.value) })} className="bg-background-secondary border border-border rounded px-2 py-1 text-xs text-text-primary" placeholder="Size" />
                    </div>
                    <div className="flex items-center gap-2">
                      <input type="color" value={layer.color || '#FFFFFF'} onChange={(e) => setTextLayer(layer.id, { color: e.target.value })} />
                      <label className="text-xs text-text-muted flex items-center gap-1"><input type="checkbox" checked={Boolean(layer.uppercase)} onChange={(e) => setTextLayer(layer.id, { uppercase: e.target.checked })} /> Uppercase</label>
                    </div>
                  </div>
                ))}
              </div>

              <div className="bg-background-secondary border border-border rounded-xl p-4 space-y-3">
                <div className="text-sm font-medium text-text-primary flex items-center gap-2"><Video className="w-4 h-4 text-brand-accent" /> Export presets</div>
                <select value={exportPresetId} onChange={(e) => setExportPresetId(e.target.value)} className="w-full bg-background-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary">
                  {EXPORT_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label} ({preset.width}×{preset.height}, {preset.ratio})</option>)}
                </select>
                <select value={exportQuality} onChange={(e) => setExportQuality(e.target.value)} className="w-full bg-background-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary">
                  <option value="high">High quality</option>
                  <option value="medium">Medium quality</option>
                  <option value="low">Low quality</option>
                </select>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    onClick={handleToggleLocalRecording}
                    disabled={!audioUrl || isExporting}
                    className={`px-3 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 ${
                      isRecording
                        ? 'bg-red-500 text-white animate-pulse'
                        : 'bg-brand-accent text-brand-primary'
                    }`}
                  >
                    {isRecording ? <Square className="w-3.5 h-3.5 fill-current" /> : <CircleDot className="w-3.5 h-3.5" />}
                    <span>{isRecording ? `Stop (${formatSec(recordingSec)})` : 'Record Video (Local)'}</span>
                  </button>
                  <button
                    onClick={handleServerExport}
                    disabled={!audioFile || isExporting || isRecording}
                    className="px-3 py-2.5 border border-border bg-background-primary hover:bg-background-tertiary text-text-primary rounded-lg text-xs font-semibold disabled:opacity-40 flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isExporting ? `${exportProgress}%` : 'Server MP4'}</span>
                  </button>
                </div>
                <div className="text-[11px] text-text-muted">
                  Local recording captures the exact canvas renderer, logo & text overlays in real time (WebM). Server MP4 encodes dropped files via cloud FFmpeg.
                </div>
              </div>

              {!audioUrl && (
                <div className="bg-background-secondary border border-border rounded-xl p-4 text-sm text-text-muted flex items-center gap-2">
                  <Music className="w-4 h-4" /> Drop an audio file or pick a track from your Library to begin.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Library Track Picker Modal */}
      {showLibraryPicker && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-background-secondary border border-border rounded-xl w-full max-w-xl max-h-[80vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Library className="w-4 h-4 text-brand-accent" />
                <span>Select Track from Library</span>
              </div>
              <button onClick={() => setShowLibraryPicker(false)} className="text-text-muted hover:text-text-primary">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-border">
              <div className="relative">
                <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={libraryQuery}
                  onChange={(e) => setLibraryQuery(e.target.value)}
                  placeholder="Search title, artist or filename..."
                  autoFocus
                  className="w-full bg-background-primary border border-border rounded-lg pl-9 pr-3 py-2 text-xs text-text-primary focus:outline-none focus:border-brand-accent/50"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-border/40">
              {filteredLibraryTracks.length === 0 ? (
                <div className="p-8 text-center text-xs text-text-muted">No tracks found in library</div>
              ) : (
                filteredLibraryTracks.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => handleSelectLibraryTrack(t)}
                    className="w-full px-4 py-2.5 text-left hover:bg-background-tertiary flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-text-primary truncate">{t.title || t.filename || 'Untitled'}</div>
                      <div className="text-[11px] text-text-muted truncate">{t.artist || 'Unknown Artist'}</div>
                    </div>
                    <span className="text-[10px] font-mono text-brand-accent shrink-0">
                      {t.bpm ? `${Math.round(t.bpm)} BPM` : formatSec(t.duration)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
