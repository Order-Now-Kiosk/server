import { api, type Model } from "./api";

export async function formatOf(file: File) {
  if (!file.size || file.size > 5242880)
    throw Error("빈 파일 또는 5MB가 넘는 파일은 올릴 수 없어요.");
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const head = String.fromCharCode(...bytes);
  if (file.type === "image/png" && head.startsWith("\x89PNG\r\n\x1a\n"))
    return "image/png" as const;
  if (
    file.type === "image/webp" &&
    head.startsWith("RIFF") &&
    head.slice(8) === "WEBP"
  )
    return "image/webp" as const;
  throw Error("PNG 또는 WebP 사진을 선택해 주세요.");
}

export async function inspectPhoto(file: File) {
  const contentType = await formatOf(file);
  const image = await createImageBitmap(file).catch(() => {
    throw Error("사진을 읽지 못했어요. 다른 파일을 선택해 주세요.");
  });
  try {
    const { width, height } = image;
    const longest = Math.max(width, height);
    if (longest < 1200) throw Error("사진의 긴 변이 1,200px 이상이어야 해요.");
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((width * 400) / longest));
    canvas.height = Math.max(1, Math.round((height * 400) / longest));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("이 브라우저에서 사진을 확인할 수 없어요.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let visible = false,
      transparent = false;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] > 0) visible = true;
      if (pixels[i] === 0) transparent = true;
    }
    if (!visible || !transparent)
      throw Error("배경은 투명하고 메뉴가 보이는 사진을 선택해 주세요.");
    return {
      file,
      contentType,
      width,
      height,
      preview: canvas.toDataURL("image/webp"),
    };
  } finally {
    image.close();
  }
}
export type Selection = Awaited<ReturnType<typeof inspectPhoto>>;
export type ImageResult = { url: string | null; demo: boolean };
export function local(url: URL) {
  return (
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
}
export async function uploadPhoto(
  store: string,
  selection: Selection,
  height: number | null,
  signal: AbortSignal,
  progress: (v: string) => void,
) {
  const a = api(store),
    { file, contentType, preview } = selection;
  const start = await a.startPhoto(
    { fileName: file.name, bytes: file.size, contentType, cupHeightMm: height },
    signal,
  );
  const url = new URL(start.uploadUrl, location.origin);
  const demo = local(url) && url.pathname.startsWith("/__dummy/uploads/");
  if (url.protocol !== "https:" && !(local(url) && url.protocol === "http:"))
    throw Error("사진을 올릴 주소를 확인할 수 없어요.");
  const put = await fetch(url, {
    method: "PUT",
    body: file,
    headers: { "Content-Type": contentType },
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!put.ok) throw Error("사진을 전송하지 못했어요. 다시 올려 주세요.");
  progress("서버에서 사진을 확인하고 있어요…");
  const id = start.photo.photoId;
  let photo: Model["Photo"] = await a.finishPhoto(id, signal);
  while (photo.status === "PROCESSING" || photo.status === "UPLOADING") {
    await new Promise((resolve) => setTimeout(resolve, 800));
    signal.throwIfAborted();
    photo = await a.photo(id, signal);
  }
  if (photo.status !== "READY" || photo.photoId !== id)
    throw Error(
      photo.rejectReason ||
        "승인되지 않은 사진이에요. 다른 사진을 골라 주세요.",
    );
  return { id, image: { url: demo ? preview : photo.url400, demo } };
}
