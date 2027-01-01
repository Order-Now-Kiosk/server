import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Coffee } from "lucide-react";
import { api, queries, useShop, type Model } from "./api";
import {
  inspectPhoto,
  uploadPhoto,
  local,
  type Selection,
  type ImageResult,
} from "./photo";

const photos: Record<string, string> = {
  ame: "americano",
  cold: "coldbrew",
  esp: "espresso",
  latte: "latte",
  van: "vanilla",
  choco: "choco",
  green: "greentea",
  berry: "strawberry",
  lemon: "lemon",
  citron: "yuja",
  crois: "croissant",
  cakeb: "cake",
  waf: "waffle",
  cookie: "cookie",
};

queries.setQueryDefaults(["menu-photo"], { gcTime: Infinity });
const key = (store: string, id: string | null) => ["menu-photo", store, id];
export function Thumb({ id }: { id: string | null }) {
  const { storeId } = useShop();
  const catalog = queries.getQueryData<Model["Catalog"]>([storeId, "catalog"]);
  const published = catalog?.photos.find((p) => p.photoId === id)?.url400;
  const fallback =
    storeId === "coffee" && id && Object.hasOwn(photos, id)
      ? import.meta.env.BASE_URL + "assets/food/" + photos[id] + ".png"
      : null;
  const { data } = useQuery<ImageResult>({
    queryKey: key(storeId, id),
    enabled: !!id?.startsWith("pho_") && !published,
    staleTime: Infinity,
    refetchInterval: false,
    gcTime: Infinity,
    queryFn: async ({ signal }) => {
      const photo = await api(storeId).photo(id!, signal);
      const url = photo.url400;
      // The dummy returns the first catalog photo for every new file.
      const demo =
        !!url &&
        local(new URL(url, location.origin)) &&
        url === catalog?.photos[0]?.url400;
      return { url: demo ? null : url, demo };
    },
  });
  const [broken, fail] = useState("");
  const src = published || data?.url || fallback;
  return src && src !== broken ? (
    <img className="thumb" alt="" src={src} onError={() => fail(src)} />
  ) : (
    <Coffee className="thumb ghost" aria-hidden />
  );
}

export function PhotoEditor({
  id,
  original,
  change,
  pending,
  locked,
}: {
  id: string | null;
  original: string | null;
  change: (id: string | null) => void;
  pending: (v: boolean) => void;
  locked: boolean;
}) {
  const { storeId } = useShop();
  const [selected, select] = useState<Selection>();
  const [message, report] = useState(""),
    [error, warn] = useState(""),
    [height, setHeight] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const reset = () => {
    current.current?.abort();
    current.current = null;
    select(undefined);
    pending(false);
    report("");
    warn("");
    setHeight("");
  };
  async function pick(file: File) {
    reset();
    pending(true);
    report("사진을 확인하고 있어요…");
    const c = (current.current = new AbortController());
    try {
      const verified = await inspectPhoto(file);
      if (!c.signal.aborted) select(verified);
    } catch (e) {
      if (!c.signal.aborted) warn((e as Error).message);
    } finally {
      if (!c.signal.aborted) report("");
    }
  }
  async function upload() {
    if (!selected || message) return;
    const c = (current.current = new AbortController());
    const signal = AbortSignal.any([c.signal, AbortSignal.timeout(45000)]);
    report("사진을 전송하고 있어요…");
    warn("");
    try {
      const { id: next, image } = await uploadPhoto(
        storeId,
        selected,
        height ? Number(height) : null,
        signal,
        report,
      );
      signal.throwIfAborted();

      queries.setQueryData(key(storeId, next), image);
      change(next);
      reset();
    } catch (e) {
      if (c.signal.aborted) return;
      report("");
      warn(
        signal.aborted
          ? "처리가 늦어지고 있어요. 기존 사진은 유지돼요."
          : e instanceof TypeError
            ? "연결을 확인하고 다시 올려 주세요."
            : (e as Error).message,
      );
    }
  }
  const demo = queries.getQueryData<ImageResult>(key(storeId, id))?.demo;
  const valid =
    !height || (Number.isSafeInteger(Number(height)) && Number(height) > 0);
  return (
    <fieldset className="photo-edit stack" disabled={locked}>
      <legend>기본 사진</legend>
      <div className="actions">
        {selected ? (
          <img className="thumb" alt="선택한 사진" src={selected.preview} />
        ) : (
          <Thumb id={id} />
        )}
        <div className="stack">
          <label className="pick-file">
            {id ? "사진 교체" : "사진 선택"}
            <input
              type="file"
              aria-label="메뉴 사진"
              accept="image/png,image/webp"
              disabled={!!message}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void pick(file);
              }}
            />
          </label>
          {!selected && !message && !error && id && (
            <button type="button" onClick={() => change(null)}>
              사진 제거
            </button>
          )}
        </div>
      </div>
      <small>투명 배경 PNG·WebP · 긴 변 1,200px 이상 · 최대 5MB</small>
      {selected && (
        <>
          <small>
            {selected.file.name} · {selected.width} × {selected.height}px
          </small>
          <label>
            컵 높이 (mm, 선택)
            <input
              type="number"
              min={1}
              value={height}
              disabled={!!message}
              placeholder="컵 사진인 경우에만 입력"
              onChange={(e) => setHeight(e.target.value)}
            />
          </label>
          {!valid && (
            <small className="danger">1 이상의 정수를 입력해 주세요.</small>
          )}
        </>
      )}
      {message && <small role="status">{message}</small>}
      {error && (
        <small role="alert" className="danger">
          {error}
        </small>
      )}
      {selected || message || error ? (
        <div className="actions">
          <button type="button" onClick={reset}>
            선택 취소
          </button>
          {selected && (
            <button
              type="button"
              className="primary"
              disabled={!!message || !valid}
              onClick={upload}
            >
              사진 올리기
            </button>
          )}
        </div>
      ) : (
        <>
          {id !== original && (
            <div className="actions">
              <small role="status">
                {id ? "사진을 올렸어요." : "사진을 제외했어요."} 초안을 저장해
                주세요.
              </small>
              <button type="button" onClick={() => change(original)}>
                사진 되돌리기
              </button>
            </div>
          )}
          {demo && (
            <small>
              연습 서버는 사진 파일을 보관하지 않아요. 이 세션에서만 미리 볼 수
              있어요.
            </small>
          )}
        </>
      )}
    </fieldset>
  );
}
