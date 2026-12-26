// Builds the Windows app into desktop/dist/release: the window (DesignExtractor.zip), which the installer
// fetches, and the engine in two parts, which the window fetches. The engine is packed again only when
// something in it changed, which takes a minute.
//
// Needs Bun and the installed dependencies. The window is compiled with the C# compiler that is part of Windows.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import sharp from "sharp"

const here = import.meta.dirname
const repo = path.dirname(here)
const dist = path.join(here, "dist")
const app = path.join(dist, "app")
const engine = path.join(dist, "engine")
const release = path.join(dist, "release")
const cache = path.join(here, ".cache")
const { version } = JSON.parse(readFileSync(path.join(here, "version.json"), "utf8"))
const run = (program, args, options = {}) => execFileSync(program, args, { cwd: repo, stdio: ["ignore", "ignore", "inherit"], ...options })
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex")

for (const dir of [app, engine, release]) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}
mkdirSync(cache, { recursive: true })

// ---------- the interface
run("bun", ["run", "build", "--outDir", path.join(app, "public"), "--emptyOutDir"], { cwd: path.join(repo, "web") })

// ---------- the server and the capture runner, each one file
const built = await (async () => {
  const script = `
    const only = { name: "core", setup(b) { b.onResolve({ filter: /^playwright$/ }, () => ({ path: "playwright-core", external: true })) } }
    for (const [entry, name] of [["src/server.ts", "server.js"], ["src/infra/external/capture-runner.ts", "capture-runner.mjs"]]) {
      const r = await Bun.build({ entrypoints: [entry], outdir: ${JSON.stringify(app)}, naming: name, target: "bun", format: "esm", minify: true, external: ["sharp", "@huggingface/transformers"], plugins: [only] })
      if (!r.success) { console.error(r.logs.join("\\n")); process.exit(1) }
    }`
  return run("bun", ["-e", script])
})()
void built

// ---------- what those two load at run time, without the parts for other systems
const modules = path.join(repo, "node_modules")
const take = (name, keep = () => true) => {
  const from = path.join(modules, name)
  cpSync(from, path.join(engine, "node_modules", name), { recursive: true, dereference: true, filter: (f) => keep(path.relative(from, f).replaceAll("\\", "/")) })
}
const code = (f) => !/\.(map|d\.ts|d\.mts|md|c|cc|h|gyp)$/.test(f)
for (const name of ["sharp", "@img/sharp-win32-x64", "@img/colour", "detect-libc", "semver", "onnxruntime-common"]) take(name, code)
take("playwright-core", (f) => code(f) && !/^(lib\/vite|bin)(\/|$)/.test(f))
// node_modules/@huggingface/transformers also holds models downloaded by earlier versions
take("@huggingface/transformers", (f) => f === "" || f === "dist" || f === "package.json" || f === "LICENSE" || f === "dist/transformers.node.mjs")
// the models run on the processor: the parts for the graphics card are left out
take("onnxruntime-node", (f) => code(f) && !(/^bin\/napi-v\d+\//.test(f) && !/^bin\/napi-v\d+\/win32(\/x64(\/(onnxruntime\.dll|onnxruntime_binding\.node))?)?$/.test(f)))
cpSync(execFileSync("bun", ["-e", "console.log(process.execPath)"], { encoding: "utf8" }).trim(), path.join(engine, "bun.exe"))

// ---------- the engine, packed
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort()
const id = createHash("sha256").update(files(engine).map((f) => `${path.relative(engine, f).replaceAll("\\", "/")} ${sha256(f)}\n`).join("")).digest("hex").slice(0, 12)
const packed = path.join(cache, `engine-${id}`)
if (!existsSync(packed)) {
  const work = `${packed}.part`
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work)
  const tar = path.join(work, "modules.tar")
  run("C:/Windows/System32/tar.exe", ["-cf", tar, "-C", engine, "node_modules"])
  const pack = (from, to) => run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "pack.ps1"), from, path.join(work, to)])
  pack(tar, `engine-${id}-modules.lzms`)
  pack(path.join(engine, "bun.exe"), `engine-${id}-bun.lzms`)
  rmSync(tar)
  renameSync(work, packed)
}
const parts = readdirSync(packed).map((name) => ({ name, to: name.endsWith("-bun.lzms") ? "bun.exe" : null, size: statSync(path.join(packed, name)).size, sha256: sha256(path.join(packed, name)) }))
for (const { name } of parts) cpSync(path.join(packed, name), path.join(release, name))
writeFileSync(path.join(app, "engine.json"), JSON.stringify({ id, from: `https://github.com/luanvenancio/design-extractor/releases/download/v${version}`, parts }, null, 2))

// ---------- the window
const SDK = { version: "1.0.4402.50", sha256: "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b" }
const sdk = path.join(cache, `webview2-${SDK.version}`)
if (!existsSync(sdk)) {
  const zip = `${sdk}.zip`
  writeFileSync(zip, Buffer.from(await (await fetch(`https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/${SDK.version}`)).arrayBuffer()))
  if (sha256(zip) !== SDK.sha256) throw new Error("The WebView2 package is not the expected one")
  mkdirSync(sdk)
  run("C:/Windows/System32/tar.exe", ["-xf", zip, "-C", sdk])
}
for (const f of ["lib/net462/Microsoft.Web.WebView2.Core.dll", "lib/net462/Microsoft.Web.WebView2.WinForms.dll", "build/native/x64/WebView2Loader.dll"]) cpSync(path.join(sdk, f), path.join(app, path.basename(f)))
cpSync(path.join(sdk, "LICENSE.txt"), path.join(app, "WebView2-LICENSE.txt"))
for (const f of ["window.js", "window.css", "uninstall.ps1"]) cpSync(path.join(here, f), path.join(app, f))
cpSync(path.join(repo, "LICENSE"), path.join(app, "LICENSE"))
writeFileSync(path.join(app, "version.txt"), version)

const icon = path.join(cache, "icon.ico")
{
  const sizes = [16, 20, 24, 32, 40, 48, 64, 256]
  const pngs = await Promise.all(sizes.map((s) => sharp(path.join(here, "icon.svg"), { density: 288 }).resize(s, s).png().toBuffer()))
  const head = Buffer.alloc(6 + 16 * sizes.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(sizes.length, 4)
  let at = head.length
  pngs.forEach((png, i) => {
    const e = 6 + 16 * i
    head[e] = head[e + 1] = sizes[i] % 256
    head.writeUInt16LE(1, e + 4)
    head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(png.length, e + 8)
    head.writeUInt32LE(at, e + 12)
    at += png.length
  })
  writeFileSync(icon, Buffer.concat([head, ...pngs]))
}
const about = path.join(cache, "About.cs")
writeFileSync(about, `using System.Reflection;\n[assembly: AssemblyTitle("Design Extractor")]\n[assembly: AssemblyProduct("Design Extractor")]\n[assembly: AssemblyVersion("${version}")]\n[assembly: AssemblyFileVersion("${version}")]\n`)
run("C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe", [
  "/nologo", "/target:winexe", "/platform:x64", "/optimize", `/win32icon:${icon}`, `/out:${path.join(app, "DesignExtractor.exe")}`,
  `/r:${path.join(app, "Microsoft.Web.WebView2.Core.dll")}`, `/r:${path.join(app, "Microsoft.Web.WebView2.WinForms.dll")}`, "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/r:System.Web.Extensions.dll",
  path.join(here, "Shell.cs"), path.join(here, "Setup.cs"), about,
], { stdio: "inherit" })

const zip = path.join(release, "DesignExtractor.zip")
run("C:/Windows/System32/tar.exe", ["-a", "-cf", zip, "-C", app, "."])
writeFileSync(`${zip}.sha256`, sha256(zip))
cpSync(path.join(here, "install.ps1"), path.join(release, "install.ps1"))
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`
console.log(`${version}: window ${mb(statSync(zip).size)}, engine ${id} ${mb(parts.reduce((n, p) => n + p.size, 0))}, in ${release}`)
