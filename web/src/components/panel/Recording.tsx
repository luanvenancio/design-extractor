// The recording of the page being scrolled, in the screenshot's own frame.
import { useEffect, useRef, useState } from "react"
import { Pause, Play, Square } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { float, press, ring } from "./ui"

/** The page is scrolled for about this long at the end of the recording; before that it is loading. */
const SCROLLING = 8.5

export function Recording({ id, onPlaying }: { id: string; onPlaying: (p: boolean) => void }) {
  const [on, setOn] = useState(false)
  const [shown, setShown] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const from = useRef(0)
  const [paused, setPaused] = useState(false)
  const [speed, setSpeed] = useState(1)
  useEffect(() => {
    if (video.current) video.current.playbackRate = speed
  }, [speed, on])
  // held whole: the server does not answer ranges, so a streamed file cannot be seeked
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    let url = ""
    let alive = true
    void fetch(`/api/captures/${id}/video`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => blob && alive && setSrc((url = URL.createObjectURL(blob))))
    return () => {
      alive = false
      URL.revokeObjectURL(url)
    }
  }, [id])
  useEffect(() => onPlaying(on), [on])
  const start = () => {
    const v = video.current!
    v.currentTime = from.current
    v.playbackRate = speed
    void v.play()
  }
  const toggle = () => (video.current!.paused ? void video.current!.play() : video.current!.pause())
  // back to the screenshot, ready to play from the beginning again
  const stop = () => (video.current!.pause(), setShown(false), setOn(false), setPaused(false))
  return (
    <>
      {/* it covers the screenshot only once a frame is there, so there is no blank or jump between them */}
      <video ref={video} src={src} muted playsInline preload="auto" onLoadedMetadata={(e) => {
        const v = e.currentTarget
        // Chromium's webm has no length until its end has been looked for
        const known = () => ((from.current = v.videoWidth < 1280 ? 2.5 : Math.max(0, v.duration - SCROLLING)), (v.currentTime = from.current))
        if (v.duration !== Infinity) return known()
        v.addEventListener("seeked", known, { once: true })
        v.currentTime = 1e6
      }} onPlaying={() => (setShown(true), setPaused(false))} onPause={() => setPaused(true)} onEnded={start} onClick={toggle} className={`absolute inset-0 size-full object-cover object-top transition-opacity duration-200 ${on && shown ? "opacity-100" : "pointer-events-none opacity-0"}`} />
      {on ? (
        <div role="toolbar" aria-label="Recording" className={`absolute inset-x-2 bottom-2 mx-auto flex h-10 w-fit items-center gap-1 rounded-[12px] px-1 ${float}`}>
          <Button variant="ghost" size="icon-sm" aria-label={paused ? "Play" : "Pause"} title={paused ? "Play" : "Pause"} onClick={toggle}>
            {paused ? <Play /> : <Pause />}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Stop" title="Stop and show the screenshot" onClick={stop}>
            <Square />
          </Button>
          <span aria-hidden className="mx-1 h-5 w-px bg-border" />
          <ToggleGroup type="single" size="sm" aria-label="Speed" value={String(speed)} onValueChange={(v) => v && setSpeed(Number(v))} className="gap-0.5">
            {[0.5, 1, 2].map((v) => (
              <ToggleGroupItem key={v} value={String(v)} aria-label={`${v} times speed`} className="h-7 rounded-[8px] px-2 text-xs tabular-nums">
                {v}×
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ) : (
        <button disabled={!src} onClick={() => (setOn(true), start())} className={`absolute right-2 bottom-2 flex h-8 items-center gap-2 rounded-[10px] px-2.5 text-xs font-medium ${float} ${press} ${ring}`}>
          <Play aria-hidden className="size-3.5" />
          Motion
        </button>
      )}
    </>
  )
}
