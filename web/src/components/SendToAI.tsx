// "Send to AI": use a capture as the base for what an AI builds.
//
// Two ways, side by side, because both are wanted:
//  - Send it yourself: one text (the brief, with design tokens inside it if asked) that is
//    exactly what gets copied, plus the screenshot and a download of everything.
//  - Let the agent fetch it: the MCP server in mcp/server.mjs. Connect it once, then name
//    the capture; the agent gets the values and the screenshot by itself.
// The texts are made by the server (see src/app/usecases/capture-brief.ts).
import { useEffect, useState } from "react"
import { Check, Copy, Download, Sparkles } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { fetchBrief, hostOf, type CaptureDetail } from "@/lib/api"
import { bundleFiles, bundleName, save, screenshotPng, zip } from "@/lib/export"

type Purpose = "build" | "discuss"
type TokensIn = "css" | "tailwind" | "none"

const MCP = {
  add: "claude mcp add design-extractor -- node mcp/server.mjs",
  tools: [
    ["list_captures", "every capture, with its state"],
    ["search_captures", "captures by words"],
    ["get_capture", "one capture's design, with tokens"],
    ["get_screenshot", "the page itself, as a picture"],
  ] as [string, string][],
}

const seg = "h-7 rounded-md px-2.5 text-[13px] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-secondary aria-pressed:text-foreground"

/** A row of choices where exactly one is on. */
function Pick<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { key: T; name: string }[]; onPick: (v: T) => void }) {
  return (
    <span role="group" aria-label={label} className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg border p-0.5">
      {options.map((o) => (
        <button key={o.key} aria-pressed={value === o.key} className={seg} onClick={() => onPick(o.key)}>
          {o.name}
        </button>
      ))}
    </span>
  )
}

/** Runs something and says it worked, where the eye already is, as well as in a toast. */
function useAct(run: () => void | Promise<void>, done: string) {
  const [ok, setOk] = useState(false)
  const act = async () => {
    try {
      await run()
      setOk(true)
      toast(done)
      setTimeout(() => setOk(false), 1600)
    } catch {
      toast("That did not work. The server did not answer, or the browser refused.")
    }
  }
  return [ok, act] as const
}

function Act({ icon: Icon, children, primary, disabled, run, done }: { icon: typeof Copy; children: string; primary?: boolean; disabled?: boolean; run: () => void | Promise<void>; done: string }) {
  const [ok, act] = useAct(run, done)
  return (
    <Button variant={primary ? "default" : "outline"} size="sm" disabled={disabled} onClick={act}>
      {ok ? <Check /> : <Icon />} {children}
    </Button>
  )
}

/** One line to copy: a command, or a sentence to say to the agent. */
function Line({ text, what }: { text: string; what: string }) {
  const [ok, act] = useAct(() => navigator.clipboard.writeText(text), `Copied ${what}`)
  return (
    <div className="flex items-start gap-1 rounded-md border bg-background py-1 pr-1 pl-2.5">
      <span className="min-w-0 flex-1 py-1 font-sans text-xs leading-relaxed [overflow-wrap:anywhere]">{text}</span>
      <Button variant="ghost" size="icon-sm" aria-label={`Copy ${what}`} onClick={act}>
        {ok ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}

export function SendToAI({ c }: { c: CaptureDetail }) {
  const [shown, setShown] = useState(false)
  // While this is open the keys belong to it. The canvas listens on the document for Escape,
  // the arrows and "/", and would close the details or step to another capture underneath.
  useEffect(() => {
    if (!shown) return
    const stop = (e: KeyboardEvent) => e.stopPropagation()
    document.body.addEventListener("keydown", stop)
    // Taken off a moment later: the Escape that closes this is still on its way up to the
    // document when React has already run this clean-up.
    return () => void setTimeout(() => document.body.removeEventListener("keydown", stop), 0)
  }, [shown])
  const [purpose, setPurpose] = useState<Purpose>("build")
  const [tokensIn, setTokensIn] = useState<TokensIn>("css")
  const [brief, setBrief] = useState<{ key: string; text: string; failed?: true } | null>(null)
  const key = `${c.id}|${purpose}|${tokensIn}`
  useEffect(() => {
    if (!shown) return
    let alive = true
    fetchBrief(c.id, purpose === "build" ? "prompt-build" : "prompt-discuss", tokensIn).then(
      (text) => alive && setBrief({ key, text }),
      () => alive && setBrief({ key, text: "The text could not be made. Is the server running?", failed: true })
    )
    return () => {
      alive = false
    }
  }, [shown, key, c.id, purpose, tokensIn])
  // the last text stays on screen while the next one is made, so the box does not blink, but it cannot be copied
  const text = brief?.text ?? ""
  const ready = brief?.key === key && !brief.failed
  const files = bundleFiles(c)
  const ask = `Use the design-extractor capture ${c.id.slice(0, 8)} (${hostOf(c.url)}) as the base for the design. Get the capture and look at its screenshot first.`

  return (
    <Dialog open={shown} onOpenChange={setShown}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-muted-foreground">
          <Sparkles /> Send to AI
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Send to AI</DialogTitle>
          <DialogDescription>Use {hostOf(c.url)} as the base for what an AI builds: its palette, type and proportions, not its content.</DialogDescription>
        </DialogHeader>
        {c.status === "blocked" && <p className="border-s border-dashed border-muted-foreground ps-2.5 text-xs text-pretty text-muted-foreground">The site blocked this capture. What leaves here describes its block page, not the site. Capture it again first if you want the real design.</p>}

        <div className="grid gap-x-6 gap-y-5 md:grid-cols-[minmax(0,1fr)_minmax(0,19rem)]">
          <section aria-labelledby="send-self" className="flex min-w-0 flex-col gap-3">
            <div>
              <h3 id="send-self" className="text-[13px] font-medium">
                Send it yourself
              </h3>
              <p className="text-xs text-muted-foreground">Paste this into a chat or an agent. What you see is exactly what is copied.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Pick
                label="What the text asks for"
                value={purpose}
                options={[
                  { key: "build", name: "Build in this style" },
                  { key: "discuss", name: "Discuss this design" },
                ]}
                onPick={setPurpose}
              />
              <Pick
                label="Design tokens inside the text"
                value={tokensIn}
                options={[
                  { key: "css", name: "With CSS variables" },
                  { key: "tailwind", name: "With a Tailwind theme" },
                  { key: "none", name: "No tokens" },
                ]}
                onPick={setTokensIn}
              />
            </div>
            <ScrollArea className="h-64 w-full min-w-0 rounded-md border bg-background">
              <pre tabIndex={0} aria-busy={brief?.key !== key} className="aria-busy:opacity-50 p-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                {text}
              </pre>
            </ScrollArea>
            <div className="flex flex-wrap items-center gap-2">
              <Act icon={Copy} primary disabled={!ready} run={() => navigator.clipboard.writeText(text)} done="Copied the text">
                Copy text
              </Act>
              <Act icon={Copy} run={() => navigator.clipboard.write([new ClipboardItem({ "image/png": screenshotPng(c) })])} done="Copied the screenshot">
                Copy screenshot
              </Act>
              <Act icon={Download} run={async () => save(bundleName(c), await zip(files))} done={`Saved ${bundleName(c)}`}>
                Download all
              </Act>
            </div>
            <p className="text-xs text-pretty text-muted-foreground">
              Text and screenshot are two copies and two pastes: a clipboard holds one or the other. "Download all" is a zip with {files.map((f) => f.name).join(", ")}.
            </p>
          </section>

          <section aria-labelledby="send-mcp" className="flex min-w-0 flex-col gap-3 md:border-s md:ps-6">
            <div>
              <h3 id="send-mcp" className="text-[13px] font-medium">
                Let the agent fetch it
              </h3>
              <p className="text-xs text-pretty text-muted-foreground">Through MCP, the agent reads the capture and looks at the screenshot by itself. Nothing to paste.</p>
            </div>
            <ol className="flex flex-col gap-3 text-xs">
              <li className="flex flex-col gap-1.5">
                <span className="text-muted-foreground">1. Connect it once, from the repo's folder (the server must be running):</span>
                <Line text={MCP.add} what="the command" />
              </li>
              <li className="flex flex-col gap-1.5">
                <span className="text-muted-foreground">2. Then say this to the agent:</span>
                <Line text={ask} what="the sentence" />
              </li>
            </ol>
            <div className="text-xs text-muted-foreground">
              <p>What the agent can do with it:</p>
              <ul className="mt-1.5 flex flex-col gap-1">
                {MCP.tools.map(([name, what]) => (
                  <li key={name} className="flex flex-wrap gap-x-2">
                    <span className="font-sans text-xs text-foreground">{name}</span>
                    <span>{what}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
