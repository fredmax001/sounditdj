import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Brush,
  Circle,
  Copy,
  Disc3,
  Download,
  Grid3X3,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Library,
  Palette,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Video,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import useLibraryStore from '@store/libraryStore'

const TEMPLATES = [
  { id: 'square', label: 'Album / Mix Cover', icon: Disc3, width: 1080, height: 1080 },
  { id: 'youtube', label: 'YouTube Mix Thumbnail', icon: Video, width: 1280, height: 720 },
  { id: 'instagram', label: 'Instagram Post', icon: Grid3X3, width: 1080, height: 1350 },
  { id: 'story', label: 'Reel / Story Cover', icon: Sparkles, width: 1080, height: 1920 },
]

const GRADIENTS = [
  { id: 'soundit-gold', label: 'Sound It Gold', colors: ['#FAE1AF', '#00101D'] },
  { id: 'deep-midnight', label: 'Midnight Sky', colors: ['#0d2d4e', '#000810'] },
  { id: 'sky-pulse', label: 'Electric Sky', colors: ['#95CDFB', '#041221'] },
  { id: 'amber-ember', label: 'Club Ember', colors: ['#EDC61E', '#1c0c00'] },
  { id: 'violet-club', label: 'Club Violet', colors: ['#7C3AED', '#070414'] },
  { id: 'crimson-bass', label: 'Crimson Bass', colors: ['#EF4444', '#090305'] },
  { id: 'carbon-noir', label: 'Carbon Noir', colors: ['#1F2937', '#05070B'] },
]

const FONT_OPTIONS = [
  { id: 'orbitron', label: 'Orbitron', value: 'Orbitron, sans-serif' },
  { id: 'inter', label: 'Inter', value: 'Inter, system-ui, sans-serif' },
  { id: 'mono', label: 'JetBrains Mono', value: 'JetBrains Mono, monospace' },
  { id: 'impact', label: 'Impact Display', value: 'Impact, Arial Black, sans-serif' },
]

const SHAPE_PRESETS = [
  { id: 'ring', label: 'Vinyl Ring', shapeKind: 'ring', fill: '#FAE1AF', size: 320 },
  { id: 'circle', label: 'Glow Disc', shapeKind: 'circle', fill: '#95CDFB', size: 220 },
  { id: 'rect', label: 'Accent Frame', shapeKind: 'rect', fill: '#FAE1AF', size: 340 },
  { id: 'pill', label: 'DJ MIX Badge', shapeKind: 'pill', fill: '#FAE1AF', textColor: '#00101D', labelText: 'LIVE DJ MIX', size: 260 },
]

function roundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

export default function CoverArt() {
  const canvasRef = useRef(null)
  const bgInputRef = useRef(null)
  const layerImgInputRef = useRef(null)
  const bgImageRef = useRef(null)
  const imageCacheRef = useRef(new Map())

  const { tracks: libraryTracks, fetchTracks, updateTrack } = useLibraryStore()

  const [selectedTemplate, setSelectedTemplate] = useState(TEMPLATES[0])
  const [selectedGradient, setSelectedGradient] = useState(GRADIENTS[0])
  const [elements, setElements] = useState([])
  const [selectedElementId, setSelectedElementId] = useState(null)
  const [textInput, setTextInput] = useState('')
  const [textColor, setTextColor] = useState('#FAE1AF')
  const [fontSize, setFontSize] = useState(64)
  const [selectedFont, setSelectedFont] = useState(FONT_OPTIONS[0])
  const [backgroundImage, setBackgroundImage] = useState(null)
  const [bgDim, setBgDim] = useState(0.35)
  const [isDragging, setIsDragging] = useState(false)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [showTrackPicker, setShowTrackPicker] = useState(false)
  const [trackQuery, setTrackQuery] = useState('')
  const [targetTrack, setTargetTrack] = useState(null)

  useEffect(() => {
    if (!libraryTracks.length) fetchTracks()
  }, [fetchTracks, libraryTracks.length])

  const filteredTracks = useMemo(() => {
    const q = trackQuery.trim().toLowerCase()
    const list = q
      ? libraryTracks.filter(
          (t) =>
            String(t.title || '').toLowerCase().includes(q) ||
            String(t.artist || '').toLowerCase().includes(q),
        )
      : libraryTracks
    return list.slice(0, 60)
  }, [libraryTracks, trackQuery])

  const getElementBounds = useCallback((ctx, el) => {
    if (el.type === 'text') {
      const weight = el.fontWeight || 700
      ctx.font = `${weight} ${el.fontSize || 48}px ${el.fontFamily || 'Orbitron, sans-serif'}`
      const content = el.uppercase ? String(el.text || '').toUpperCase() : String(el.text || '')
      const metrics = ctx.measureText(content)
      const w = Math.max(40, metrics.width + 24)
      const h = Math.max(30, (el.fontSize || 48) * 1.2)
      return { x: el.x - w / 2, y: el.y - h / 2, w, h }
    }
    if (el.type === 'image') {
      const size = Number(el.size) || 260
      return { x: el.x - size / 2, y: el.y - size / 2, w: size, h: size }
    }
    if (el.type === 'shape') {
      const w = Number(el.size) || 260
      const h = el.shapeKind === 'pill' ? Math.round(w * 0.28) : w
      return { x: el.x - w / 2, y: el.y - h / 2, w, h }
    }
    return { x: el.x - 40, y: el.y - 40, w: 80, h: 80 }
  }, [])

  const drawCanvas = useCallback((includeSelectionOutline = true) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const width = canvas.width
    const height = canvas.height

    ctx.clearRect(0, 0, width, height)

    if (bgImageRef.current) {
      const img = bgImageRef.current
      const scale = Math.max(width / img.width, height / img.height)
      const x = (width - img.width * scale) / 2
      const y = (height - img.height * scale) / 2
      ctx.drawImage(img, x, y, img.width * scale, img.height * scale)
      if (bgDim > 0) {
        ctx.fillStyle = `rgba(0, 10, 20, ${bgDim})`
        ctx.fillRect(0, 0, width, height)
      }
    } else {
      const gradient = ctx.createLinearGradient(0, 0, width, height)
      gradient.addColorStop(0, selectedGradient.colors[0])
      gradient.addColorStop(1, selectedGradient.colors[1])
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, width, height)
    }

    for (const el of elements) {
      ctx.save()
      ctx.globalAlpha = el.opacity ?? 1

      if (el.type === 'shape') {
        const size = Number(el.size) || 260
        if (el.shapeKind === 'circle') {
          ctx.fillStyle = el.color || '#95CDFB'
          ctx.beginPath()
          ctx.arc(el.x, el.y, size / 2, 0, Math.PI * 2)
          ctx.fill()
        } else if (el.shapeKind === 'ring') {
          ctx.strokeStyle = el.color || '#FAE1AF'
          ctx.lineWidth = Math.max(4, size * 0.04)
          ctx.beginPath()
          ctx.arc(el.x, el.y, size / 2, 0, Math.PI * 2)
          ctx.stroke()
        } else if (el.shapeKind === 'rect') {
          ctx.strokeStyle = el.color || '#FAE1AF'
          ctx.lineWidth = Math.max(4, size * 0.025)
          ctx.strokeRect(el.x - size / 2, el.y - size / 2, size, size)
        } else if (el.shapeKind === 'pill') {
          const w = size
          const h = Math.round(w * 0.28)
          roundedRectPath(ctx, el.x - w / 2, el.y - h / 2, w, h, h / 2)
          ctx.fillStyle = el.color || '#FAE1AF'
          ctx.fill()
          ctx.fillStyle = el.textColor || '#00101D'
          ctx.font = `700 ${Math.round(h * 0.42)}px Inter, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(String(el.labelText || 'LIVE DJ MIX').toUpperCase(), el.x, el.y)
        }
      } else if (el.type === 'image') {
        const cached = imageCacheRef.current.get(el.id)
        if (cached) {
          const size = Number(el.size) || 260
          const aspect = cached.width && cached.height ? cached.width / cached.height : 1
          const drawW = aspect >= 1 ? size : size * aspect
          const drawH = aspect >= 1 ? size / aspect : size
          if (el.rounded) {
            roundedRectPath(ctx, el.x - drawW / 2, el.y - drawH / 2, drawW, drawH, 24)
            ctx.clip()
          }
          ctx.drawImage(cached, el.x - drawW / 2, el.y - drawH / 2, drawW, drawH)
        }
      } else if (el.type === 'text') {
        const weight = el.fontWeight || 700
        ctx.font = `${weight} ${el.fontSize || 48}px ${el.fontFamily || 'Orbitron, sans-serif'}`
        ctx.fillStyle = el.color || '#FAE1AF'
        ctx.textAlign = el.align || 'center'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(0, 0, 0, 0.78)'
        ctx.shadowBlur = 14
        ctx.shadowOffsetX = 2
        ctx.shadowOffsetY = 3
        const content = el.uppercase ? String(el.text || '').toUpperCase() : String(el.text || '')
        ctx.fillText(content, el.x, el.y)
      }

      ctx.restore()

      if (includeSelectionOutline && el.id === selectedElementId) {
        const b = getElementBounds(ctx, el)
        ctx.save()
        ctx.strokeStyle = '#95CDFB'
        ctx.lineWidth = 2
        ctx.setLineDash([8, 6])
        ctx.strokeRect(b.x, b.y, b.w, b.h)
        ctx.restore()
      }
    }
  }, [elements, selectedGradient, bgDim, selectedElementId, getElementBounds])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = selectedTemplate.width
    canvas.height = selectedTemplate.height
    drawCanvas(true)
  }, [selectedTemplate, drawCanvas])

  useEffect(() => {
    drawCanvas(true)
  }, [elements, selectedGradient, backgroundImage, bgDim, selectedElementId, drawCanvas])

  const getCanvasPoint = (e) => {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    }
  }

  const hitTestElement = (x, y) => {
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    for (let i = elements.length - 1; i >= 0; i -= 1) {
      const el = elements[i]
      const b = getElementBounds(ctx, el)
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        return el
      }
    }
    return null
  }

  const handleMouseDown = (e) => {
    const pt = getCanvasPoint(e)
    const hit = hitTestElement(pt.x, pt.y)
    if (hit) {
      setSelectedElementId(hit.id)
      setIsDragging(true)
      setDragOffset({ x: pt.x - hit.x, y: pt.y - hit.y })
    } else {
      setSelectedElementId(null)
    }
  }

  const handleMouseMove = (e) => {
    if (!isDragging || !selectedElementId) return
    const pt = getCanvasPoint(e)
    const canvas = canvasRef.current
    let nextX = pt.x - dragOffset.x
    let nextY = pt.y - dragOffset.y
    // Gentle center snap within 14px
    if (Math.abs(nextX - canvas.width / 2) < 14) nextX = canvas.width / 2
    if (Math.abs(nextY - canvas.height / 2) < 14) nextY = canvas.height / 2
    setElements((prev) =>
      prev.map((el) => (el.id === selectedElementId ? { ...el, x: nextX, y: nextY } : el)),
    )
  }

  const handleMouseUp = () => setIsDragging(false)

  const handleAddText = () => {
    if (!textInput.trim() || !canvasRef.current) return
    const canvas = canvasRef.current
    const id = `txt-${Date.now()}`
    setElements((prev) => [
      ...prev,
      {
        id,
        type: 'text',
        text: textInput.trim(),
        x: canvas.width / 2,
        y: canvas.height / 2,
        color: textColor,
        fontSize,
        fontWeight: 700,
        fontFamily: selectedFont.value,
        align: 'center',
        uppercase: false,
        opacity: 1,
      },
    ])
    setSelectedElementId(id)
    setTextInput('')
    toast.success('Text layer added')
  }

  const handleAddShape = (preset) => {
    if (!canvasRef.current) return
    const canvas = canvasRef.current
    const id = `shp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
    setElements((prev) => [
      ...prev,
      {
        id,
        type: 'shape',
        shapeKind: preset.shapeKind,
        labelText: preset.labelText || 'LIVE DJ MIX',
        x: canvas.width / 2,
        y: preset.shapeKind === 'pill' ? canvas.height * 0.84 : canvas.height / 2,
        size: preset.size,
        color: preset.fill,
        textColor: preset.textColor || '#00101D',
        opacity: preset.shapeKind === 'circle' ? 0.35 : 0.9,
      },
    ])
    setSelectedElementId(id)
    toast.success(`${preset.label} added`)
  }

  const handleAddImageLayer = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('Please upload an image file')
      return
    }
    const reader = new FileReader()
    reader.onload = (ev) => {
      const dataUrl = ev.target.result
      const id = `img-${Date.now()}`
      const img = new window.Image()
      img.onload = () => {
        imageCacheRef.current.set(id, img)
        const canvas = canvasRef.current
        setElements((prev) => [
          ...prev,
          {
            id,
            type: 'image',
            name: file.name,
            x: canvas.width / 2,
            y: canvas.height / 2,
            size: Math.round(Math.min(canvas.width, canvas.height) * 0.42),
            rounded: true,
            opacity: 1,
          },
        ])
        setSelectedElementId(id)
        toast.success('Image layer added')
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const handleBackgroundUpload = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('Please upload an image file')
      return
    }
    const reader = new FileReader()
    reader.onload = (ev) => {
      const dataUrl = ev.target.result
      setBackgroundImage(dataUrl)
      const img = new window.Image()
      img.onload = () => {
        bgImageRef.current = img
        drawCanvas(true)
      }
      img.src = dataUrl
      toast.success('Background image set')
    }
    reader.readAsDataURL(file)
  }

  const exportCleanDataUrl = (mime = 'image/png', quality = 0.94) => {
    drawCanvas(false)
    const dataUrl = canvasRef.current.toDataURL(mime, quality)
    drawCanvas(true)
    return dataUrl
  }

  const handleDownload = (format = 'png') => {
    if (!canvasRef.current) return
    const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png'
    const dataUrl = exportCleanDataUrl(mime, 0.94)
    const link = document.createElement('a')
    const baseName = targetTrack?.title ? targetTrack.title.replace(/[^a-z0-9-_]+/gi, '_') : `soundit-cover-${Date.now()}`
    link.download = `${baseName}.${format === 'jpeg' ? 'jpg' : 'png'}`
    link.href = dataUrl
    link.click()
    toast.success(`Cover art downloaded (${format.toUpperCase()})`)
  }

  const handleApplyLibraryTrack = (track) => {
    if (!canvasRef.current) return
    const canvas = canvasRef.current
    setTargetTrack(track)
    setShowTrackPicker(false)

    const title = track.title || track.filename?.replace(/\.[^.]+$/, '') || 'Untitled'
    const artist = track.artist || 'Sound It DJ'
    const baseId = Date.now()
    const newLayers = [
      {
        id: `txt-${baseId}-title`,
        type: 'text',
        text: title,
        x: canvas.width / 2,
        y: canvas.height * 0.72,
        color: '#FAE1AF',
        fontSize: Math.round(canvas.width * 0.06),
        fontWeight: 800,
        fontFamily: FONT_OPTIONS[0].value,
        align: 'center',
        uppercase: true,
        opacity: 1,
      },
      {
        id: `txt-${baseId}-artist`,
        type: 'text',
        text: artist,
        x: canvas.width / 2,
        y: canvas.height * 0.81,
        color: '#95CDFB',
        fontSize: Math.round(canvas.width * 0.036),
        fontWeight: 600,
        fontFamily: FONT_OPTIONS[1].value,
        align: 'center',
        uppercase: false,
        opacity: 0.95,
      },
    ]
    if (track.bpm || track.key) {
      newLayers.push({
        id: `shp-${baseId}-badge`,
        type: 'shape',
        shapeKind: 'pill',
        labelText: [track.bpm ? `${Math.round(track.bpm)} BPM` : null, track.key].filter(Boolean).join(' · '),
        x: canvas.width / 2,
        y: canvas.height * 0.14,
        size: 280,
        color: '#FAE1AF',
        textColor: '#00101D',
        opacity: 0.95,
      })
    }
    setElements(newLayers)
    setSelectedElementId(newLayers[0].id)
    toast.success(`Populated layers from "${title}"`)
  }

  const handleAssignToTrack = async () => {
    if (!targetTrack || !canvasRef.current) {
      toast.error('Select a target track from your Library first')
      return
    }
    try {
      const dataUrl = exportCleanDataUrl('image/jpeg', 0.9)
      await updateTrack(targetTrack.id, { artwork: dataUrl })
      toast.success(`Cover art assigned to "${targetTrack.title || targetTrack.filename}"!`)
    } catch (err) {
      toast.error(err?.message || 'Failed to update track artwork')
    }
  }

  const moveLayer = (id, dir) => {
    setElements((prev) => {
      const idx = prev.findIndex((e) => e.id === id)
      if (idx === -1) return prev
      const nextIdx = idx + dir
      if (nextIdx < 0 || nextIdx >= prev.length) return prev
      const copy = [...prev]
      const [item] = copy.splice(idx, 1)
      copy.splice(nextIdx, 0, item)
      return copy
    })
  }

  const duplicateSelected = () => {
    if (!selectedElementData) return
    const id = `${selectedElementData.type}-${Date.now()}`
    if (selectedElementData.type === 'image') {
      const cached = imageCacheRef.current.get(selectedElementData.id)
      if (cached) imageCacheRef.current.set(id, cached)
    }
    setElements((prev) => [
      ...prev,
      { ...selectedElementData, id, x: selectedElementData.x + 30, y: selectedElementData.y + 30 },
    ])
    setSelectedElementId(id)
  }

  const updateSelected = (patch) => {
    if (!selectedElementId) return
    setElements((prev) => prev.map((el) => (el.id === selectedElementId ? { ...el, ...patch } : el)))
  }

  const selectedElementData = elements.find((el) => el.id === selectedElementId) || null

  return (
    <div className="h-full overflow-auto bg-background-primary">
      <div className="max-w-7xl mx-auto p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-accent/15 border border-brand-accent/40 flex items-center justify-center text-brand-accent">
              <Brush className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-text-primary">Cover Art Creator</h1>
              <p className="text-xs text-text-muted mt-0.5">
                Multi-layer artwork studio for mixes, releases, and direct Library track cover assignment.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowTrackPicker(true)}
              className="px-3 py-2 bg-brand-accent/15 border border-brand-accent/40 text-brand-accent hover:bg-brand-accent hover:text-brand-primary rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Library className="w-4 h-4" />
              <span>{targetTrack ? `Track: ${targetTrack.title || targetTrack.filename}` : 'Link Library Track'}</span>
            </button>
            <button
              onClick={() => {
                setElements([])
                setSelectedElementId(null)
                bgImageRef.current = null
                setBackgroundImage(null)
                toast.success('Canvas cleared')
              }}
              className="flex items-center gap-1.5 px-3 py-2 bg-red-500/10 text-red-400 border border-red-500/20 rounded-lg hover:bg-red-500/20 text-xs font-medium"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          {/* Left Tools Column */}
          <div className="space-y-4">
            <div className="bg-background-secondary rounded-xl border border-border p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider flex items-center gap-2">
                <Grid3X3 className="w-3.5 h-3.5 text-brand-accent" /> Canvas Format
              </h3>
              <div className="space-y-1.5">
                {TEMPLATES.map((tpl) => {
                  const Icon = tpl.icon
                  return (
                    <button
                      key={tpl.id}
                      onClick={() => setSelectedTemplate(tpl)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs border transition-colors ${
                        selectedTemplate.id === tpl.id
                          ? 'bg-brand-accent text-brand-primary border-brand-accent font-semibold'
                          : 'bg-background-primary border-border text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      <span className="flex items-center gap-2"><Icon className="w-3.5 h-3.5" />{tpl.label}</span>
                      <span className="text-[10px] font-mono opacity-75">{tpl.width}×{tpl.height}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="bg-background-secondary rounded-xl border border-border p-4 space-y-3">
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider flex items-center gap-2">
                <Palette className="w-3.5 h-3.5 text-brand-accent" /> Backdrop
              </h3>
              <div className="grid grid-cols-4 gap-2">
                {GRADIENTS.map((gradient) => (
                  <button
                    key={gradient.id}
                    title={gradient.label}
                    onClick={() => {
                      bgImageRef.current = null
                      setSelectedGradient(gradient)
                      setBackgroundImage(null)
                    }}
                    className={`h-9 rounded-lg transition-all ${
                      selectedGradient.id === gradient.id && !backgroundImage
                        ? 'ring-2 ring-brand-accent scale-105'
                        : 'hover:scale-105 opacity-90'
                    }`}
                    style={{ background: `linear-gradient(135deg, ${gradient.colors[0]}, ${gradient.colors[1]})` }}
                  />
                ))}
              </div>
              <label className="flex items-center justify-center gap-2 w-full py-2 bg-background-primary rounded-lg text-xs text-text-secondary hover:text-brand-accent cursor-pointer border border-dashed border-border">
                <Upload className="w-3.5 h-3.5" />
                <span>{backgroundImage ? 'Replace Backdrop Image' : 'Upload Backdrop Image'}</span>
                <input ref={bgInputRef} type="file" accept="image/*" onChange={handleBackgroundUpload} className="hidden" />
              </label>
              {backgroundImage && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-text-muted">
                    <span>Overlay Dim: {Math.round(bgDim * 100)}%</span>
                    <button onClick={() => { bgImageRef.current = null; setBackgroundImage(null) }} className="text-red-400 hover:underline">Remove</button>
                  </div>
                  <input type="range" min="0" max="0.85" step="0.05" value={bgDim} onChange={(e) => setBgDim(Number(e.target.value))} className="w-full accent-[#FAE1AF]" />
                </div>
              )}
            </div>

            <div className="bg-background-secondary rounded-xl border border-border p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider flex items-center gap-2">
                <Type className="w-3.5 h-3.5 text-brand-accent" /> Text Layer
              </h3>
              <input
                type="text"
                placeholder="Enter title, artist, or event..."
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddText()}
                className="w-full px-3 py-2 bg-background-primary border border-border rounded-lg text-text-primary text-xs focus:outline-none focus:border-brand-accent/50"
              />
              <div className="flex items-center gap-2">
                <input type="color" value={textColor} onChange={(e) => setTextColor(e.target.value)} className="w-8 h-8 rounded bg-transparent cursor-pointer border border-border" />
                <input type="range" min="18" max="160" value={fontSize} onChange={(e) => setFontSize(parseInt(e.target.value, 10))} className="flex-1 accent-[#FAE1AF]" />
                <span className="text-text-muted text-[11px] w-10 font-mono text-right">{fontSize}px</span>
              </div>
              <select
                value={selectedFont.id}
                onChange={(e) => setSelectedFont(FONT_OPTIONS.find((f) => f.id === e.target.value) || FONT_OPTIONS[0])}
                className="w-full px-2.5 py-1.5 bg-background-primary border border-border rounded-lg text-text-primary text-xs"
              >
                {FONT_OPTIONS.map((font) => (
                  <option key={font.id} value={font.id}>{font.label}</option>
                ))}
              </select>
              <button
                onClick={handleAddText}
                disabled={!textInput.trim()}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-brand-accent rounded-lg text-brand-primary text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> Add Text Layer
              </button>
            </div>

            <div className="bg-background-secondary rounded-xl border border-border p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider flex items-center gap-2">
                <Circle className="w-3.5 h-3.5 text-brand-sky" /> Graphics & Logos
              </h3>
              <div className="grid grid-cols-2 gap-1.5">
                {SHAPE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => handleAddShape(p)}
                    className="px-2 py-1.5 rounded-lg bg-background-primary border border-border hover:border-brand-sky/40 text-[11px] text-text-secondary hover:text-text-primary"
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
              <label className="flex items-center justify-center gap-2 w-full py-2 bg-background-primary rounded-lg text-xs text-text-secondary hover:text-brand-sky cursor-pointer border border-dashed border-border">
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Add Image / DJ Logo Layer</span>
                <input ref={layerImgInputRef} type="file" accept="image/*" onChange={handleAddImageLayer} className="hidden" />
              </label>
            </div>
          </div>

          {/* Center Canvas Stage */}
          <div className="lg:col-span-2">
            <div className="bg-background-secondary rounded-xl border border-border p-5 space-y-3">
              <div
                className="relative mx-auto overflow-hidden rounded-xl bg-black border border-border/60 shadow-2xl"
                style={{
                  aspectRatio: `${selectedTemplate.width} / ${selectedTemplate.height}`,
                  maxHeight: '560px',
                  maxWidth: selectedTemplate.height > selectedTemplate.width ? `${Math.round((560 * selectedTemplate.width) / selectedTemplate.height)}px` : '100%',
                }}
              >
                <canvas
                  ref={canvasRef}
                  onMouseDown={handleMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={handleMouseUp}
                  className="w-full h-full cursor-move block"
                />
              </div>
              <div className="flex items-center justify-between text-xs text-text-muted font-mono">
                <span>{selectedTemplate.width} × {selectedTemplate.height} px</span>
                <span>{elements.length} layer(s) · Drag any layer to move (snaps to center)</span>
              </div>
            </div>
          </div>

          {/* Right Inspector & Export Column */}
          <div className="space-y-4">
            {selectedElementData && (
              <div className="bg-background-secondary rounded-xl border border-brand-accent/40 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-brand-accent uppercase tracking-wider">Selected Layer</h3>
                  <div className="flex items-center gap-1">
                    <button onClick={() => moveLayer(selectedElementData.id, 1)} title="Bring Forward" className="p-1 rounded bg-background-primary text-text-muted hover:text-text-primary"><ArrowUp className="w-3 h-3" /></button>
                    <button onClick={() => moveLayer(selectedElementData.id, -1)} title="Send Backward" className="p-1 rounded bg-background-primary text-text-muted hover:text-text-primary"><ArrowDown className="w-3 h-3" /></button>
                    <button onClick={duplicateSelected} title="Duplicate" className="p-1 rounded bg-background-primary text-text-muted hover:text-brand-sky"><Copy className="w-3 h-3" /></button>
                  </div>
                </div>

                {selectedElementData.type === 'text' && (
                  <>
                    <input
                      value={selectedElementData.text}
                      onChange={(e) => updateSelected({ text: e.target.value })}
                      className="w-full px-2.5 py-1.5 bg-background-primary border border-border rounded text-xs text-text-primary"
                    />
                    <div className="flex items-center gap-2">
                      <input type="color" value={selectedElementData.color || '#FAE1AF'} onChange={(e) => updateSelected({ color: e.target.value })} className="w-8 h-8 rounded bg-transparent cursor-pointer border border-border" />
                      <input type="range" min="16" max="180" value={selectedElementData.fontSize || 48} onChange={(e) => updateSelected({ fontSize: parseInt(e.target.value, 10) })} className="flex-1 accent-[#FAE1AF]" />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-text-secondary">
                      <input type="checkbox" checked={Boolean(selectedElementData.uppercase)} onChange={(e) => updateSelected({ uppercase: e.target.checked })} />
                      <span>Uppercase</span>
                    </label>
                  </>
                )}

                {selectedElementData.type === 'shape' && (
                  <>
                    {selectedElementData.shapeKind === 'pill' && (
                      <input
                        value={selectedElementData.labelText || ''}
                        onChange={(e) => updateSelected({ labelText: e.target.value })}
                        placeholder="Badge text"
                        className="w-full px-2.5 py-1.5 bg-background-primary border border-border rounded text-xs text-text-primary"
                      />
                    )}
                    <div className="flex items-center gap-2">
                      <input type="color" value={selectedElementData.color || '#FAE1AF'} onChange={(e) => updateSelected({ color: e.target.value })} className="w-8 h-8 rounded bg-transparent cursor-pointer border border-border" />
                      <input type="range" min="80" max="900" value={selectedElementData.size || 260} onChange={(e) => updateSelected({ size: parseInt(e.target.value, 10) })} className="flex-1 accent-[#95CDFB]" />
                    </div>
                  </>
                )}

                {selectedElementData.type === 'image' && (
                  <div className="space-y-2">
                    <label className="text-[11px] text-text-muted block">Size: {selectedElementData.size}px</label>
                    <input type="range" min="80" max="1000" value={selectedElementData.size || 260} onChange={(e) => updateSelected({ size: parseInt(e.target.value, 10) })} className="w-full accent-[#95CDFB]" />
                    <label className="flex items-center gap-2 text-xs text-text-secondary">
                      <input type="checkbox" checked={Boolean(selectedElementData.rounded)} onChange={(e) => updateSelected({ rounded: e.target.checked })} />
                      <span>Rounded corners</span>
                    </label>
                  </div>
                )}

                <div>
                  <label className="text-[11px] text-text-muted block">Opacity: {Math.round((selectedElementData.opacity ?? 1) * 100)}%</label>
                  <input type="range" min="0.1" max="1" step="0.05" value={selectedElementData.opacity ?? 1} onChange={(e) => updateSelected({ opacity: Number(e.target.value) })} className="w-full accent-[#FAE1AF]" />
                </div>

                <button
                  onClick={() => {
                    setElements((prev) => prev.filter((e) => e.id !== selectedElementId))
                    setSelectedElementId(null)
                  }}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 bg-red-500/15 text-red-400 rounded-lg text-xs font-semibold hover:bg-red-500/25"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Layer
                </button>
              </div>
            )}

            <div className="bg-background-secondary rounded-xl border border-border p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider flex items-center gap-2">
                <Layers className="w-3.5 h-3.5 text-brand-accent" /> Layers ({elements.length})
              </h3>
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {elements.length === 0 ? (
                  <p className="text-text-muted text-xs text-center py-4">No layers added yet</p>
                ) : (
                  elements.map((element, index) => (
                    <button
                      key={element.id}
                      onClick={() => setSelectedElementId(element.id)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                        selectedElementId === element.id
                          ? 'bg-brand-accent-dim border border-brand-accent/40'
                          : 'bg-background-primary hover:bg-background-tertiary border border-transparent'
                      }`}
                    >
                      <span className="text-text-muted text-[10px] font-mono">{index + 1}</span>
                      {element.type === 'text' ? (
                        <Type className="w-3.5 h-3.5 text-brand-accent shrink-0" />
                      ) : element.type === 'image' ? (
                        <ImageIcon className="w-3.5 h-3.5 text-brand-sky shrink-0" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      )}
                      <span className="text-text-primary text-xs truncate flex-1">
                        {element.type === 'text'
                          ? element.text
                          : element.type === 'image'
                            ? (element.name || 'Image Layer')
                            : (element.labelText || element.shapeKind)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="bg-background-secondary rounded-xl border border-border p-4 space-y-2.5">
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">Export & Assign</h3>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleDownload('png')}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-brand-accent rounded-lg text-brand-primary text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> PNG
                </button>
                <button
                  onClick={() => handleDownload('jpeg')}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-background-primary border border-border hover:border-brand-sky/40 rounded-lg text-text-primary text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> JPEG
                </button>
              </div>
              <button
                onClick={handleAssignToTrack}
                disabled={!targetTrack}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-brand-sky/15 border border-brand-sky/40 text-brand-sky hover:bg-brand-sky hover:text-brand-primary rounded-lg text-xs font-semibold disabled:opacity-40 transition-colors"
              >
                <Disc3 className="w-3.5 h-3.5" />
                <span>{targetTrack ? `Save Cover to "${targetTrack.title || targetTrack.filename}"` : 'Link a Track Above to Assign'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {showTrackPicker && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-background-secondary border border-border rounded-xl w-full max-w-xl max-h-[80vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Library className="w-4 h-4 text-brand-accent" />
                <span>Link Cover Art to Library Track</span>
              </div>
              <button onClick={() => setShowTrackPicker(false)} className="text-text-muted hover:text-text-primary">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-border">
              <div className="relative">
                <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={trackQuery}
                  onChange={(e) => setTrackQuery(e.target.value)}
                  placeholder="Search track title or artist..."
                  autoFocus
                  className="w-full bg-background-primary border border-border rounded-lg pl-9 pr-3 py-2 text-xs text-text-primary"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-border/40">
              {filteredTracks.length === 0 ? (
                <div className="p-8 text-center text-xs text-text-muted">No tracks found</div>
              ) : (
                filteredTracks.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => handleApplyLibraryTrack(t)}
                    className="w-full px-4 py-2.5 text-left hover:bg-background-tertiary flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-text-primary truncate">{t.title || t.filename || 'Untitled'}</div>
                      <div className="text-[11px] text-text-muted truncate">{t.artist || 'Unknown Artist'}</div>
                    </div>
                    <span className="text-[10px] font-mono text-brand-accent shrink-0">
                      {t.bpm ? `${Math.round(t.bpm)} BPM` : 'Select'}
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
