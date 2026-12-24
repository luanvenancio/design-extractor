// Why this site is kept. A field at rest, the same shape as while it is written, so nothing jumps.
// Saved on leaving the field, and when the panel moves on with it still focused.
import { useEffect, useRef, useState } from "react"
import { PenLine } from "lucide-react"

import { saveNote, type CaptureDetail } from "@/lib/api"
import { Notice } from "./Notice"
import { ring, small } from "./ui"

export function Note({ detail }: { detail: CaptureDetail }) {
  const [text, setText] = useState(detail.note)
  const [editing, setEditing] = useState(false)
  const [failed, setFailed] = useState(false)
  const typed = useRef(text)
  typed.current = text
  const saved = useRef(detail.note)
  const field = useRef<HTMLTextAreaElement>(null)
  const save = () => {
    const note = typed.current.trim()
    const before = saved.current
    if (note === before) return
    saved.current = note
    saveNote(detail.id, detail.url, note).then(
      () => setFailed(false),
      () => {
        saved.current = before
        setFailed(true)
      }
    )
  }
  const saveNow = useRef(save)
  saveNow.current = save
  useEffect(() => () => saveNow.current(), [])
  useEffect(() => {
    const el = field.current
    if (!editing || !el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [editing])
  const shape = "w-full rounded-[10px] border px-3 py-2.5 text-[13px] leading-[18px]"
  return (
    <div className="flex flex-col gap-2">
      {editing ? (
        <div>
          <textarea
            ref={field}
            aria-label="Note"
            value={text}
            maxLength={2000}
            placeholder="What does this page solve? What would you take from it?"
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              setEditing(false)
              save()
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur()
              if (e.key === "Escape") {
                e.stopPropagation()
                setText(saved.current)
                setEditing(false)
              }
            }}
            className={`field-sizing-content block min-h-16 resize-none border-input bg-card ${shape} ${ring}`}
          />
          <p className={small + " mt-1"}>Ctrl+Enter saves, Esc cancels</p>
        </div>
      ) : (
        <button aria-label={text ? "Edit the note" : "Add a note"} onClick={() => setEditing(true)} className={`group flex min-h-10 items-start gap-2.5 border-transparent bg-card text-left hover:border-input ${shape} ${ring} ${text ? "" : "text-muted-foreground"}`}>
          <span className="min-w-0 flex-1 text-pretty whitespace-pre-wrap [overflow-wrap:anywhere]">{text || "Why keep this page?"}</span>
          <PenLine aria-hidden className={`mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground ${text ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" : ""}`} />
        </button>
      )}
      {failed && (
        <Notice action="Try again" onAction={() => saveNow.current()}>
          Your note was not saved. Check that the server is running.
        </Notice>
      )}
    </div>
  )
}
