import path from "path";

const notFound = () => new Response("404 Not Found", { status: 404 });

/** The UI is web/, built into public/: the page itself and its assets, nothing else. */
export const serveStatic = async (pathname: string, root = "public"): Promise<Response> => {
  let wanted: string;
  try {
    wanted = decodeURIComponent(pathname);
  } catch {
    return notFound();
  }
  if (wanted.includes("..") || (wanted !== "/" && !wanted.startsWith("/assets/"))) return notFound();
  const file = Bun.file(path.join(root, wanted === "/" ? "index.html" : wanted));
  return (await file.exists()) ? new Response(file, { headers: { "content-type": file.type } }) : notFound();
};
