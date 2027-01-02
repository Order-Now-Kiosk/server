import { Link as RouteLink } from "react-router-dom";
import { EasyNames } from "./EasyNames";
import { ImportMenu } from "./ImportMenu";
import { nameKey, Aliases, validateAliases } from "./Aliases";
import { useDirty, discard } from "./dirty";
import { Dropdown } from "./Dropdown";
import { posterIssue, backgroundIssue } from "./kiosk/poster";
import { Menu as KioskMenu } from "./kiosk/view";
import { screens, type Step } from "./kiosk/Checkout";
import { Preview } from "./kiosk/Preview";
import { Thumb, PhotoEditor } from "./PhotoEditor";
import { Options } from "./Options";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { DndContext } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, ArrowUp, ArrowDown } from "lucide-react";
import { type Model, useData, useSave } from "./api";
import { ErrorBox, Wait, Modal, Toggle, won } from "./common";

type Item = Model["Item"];
type Entry = { value: Item; revision: number };
const schema = z.object({
  name: z.string().trim().min(1).max(20),
  priceWon: z.number().int().min(0).max(1000000),
  easyName: z.string().trim(),
  unit: z.string().trim().min(1),
  maxQuantity: z.number().int().min(1).max(20),
  active: z.boolean(),
  note: z.string(),
});
function newItem(): Entry {
  return {
    revision: 0,
    value: {
      itemId: "m" + crypto.randomUUID().replaceAll("-", "").slice(0, 12),
      name: "",
      easyName: "",
      unit: "개",
      active: true,
      priceWon: 0,
      maxQuantity: 20,
      aliases: [],
      serving: null,
      note: null,
      tag: null,
      hideQuantity: false,
      photoId: null,
      photoWhen: [],
      groupIds: [],
      facts: { hot: null, rice: null, coffee: null },
    },
  };
}
function EditItem({
  entry,
  close,
  groups,
  items,
  categories,
}: {
  entry: Entry;
  close: () => void;
  groups: Model["OptionGroup"][];
  items: Item[];
  categories: { revision: number; value: Model["Category"][] };
}) {
  const [base] = useState(categories);
  const [photoId, setPhoto] = useState(entry.value.photoId);
  const [photoPending, setPending] = useState(false);
  const [groupIds, link] = useState(entry.value.groupIds);
  const [selected, choose] = useState(
    base.value
      .filter((c) => c.itemIds.includes(entry.value.itemId))
      .map((c) => c.categoryId),
  );
  const [saved, remember] = useState<number>();
  const { value, revision } = entry,
    save = useSave();
  const {
    register,
    watch,
    handleSubmit,
    formState: { isValid, errors, isDirty },
  } = useForm({
    resolver: zodResolver(schema),
    mode: "onChange",
    defaultValues: { ...value, note: value.note || "" },
  });
  const [aliases, changeAliases] = useState((value.aliases ?? []).join(", "));
  const item = {
    ...value,
    name: watch("name"),
    easyName: watch("easyName"),
    active: watch("active"),
    groupIds,
  };
  const checked = validateAliases(aliases, { item }, { items, groups });
  const label = item.easyName.trim() || item.name.trim();
  const conflict =
    item.active &&
    label &&
    items.find(
      (x) =>
        x.active &&
        x.itemId !== item.itemId &&
        nameKey(x.easyName) === nameKey(label),
    );
  const dirty =
    isDirty ||
    photoPending ||
    photoId !== value.photoId ||
    aliases !== (value.aliases ?? []).join(", ") ||
    groupIds !== entry.value.groupIds ||
    base.value.some(
      (c) =>
        c.itemIds.includes(value.itemId) !== selected.includes(c.categoryId),
    );
  useDirty(dirty);
  const blocked = !!checked.problems.length || !!conflict;
  return (
    <Modal
      title={revision ? "메뉴 고치기" : "메뉴 등록"}
      close={() => {
        if (!save.isPending && discard(dirty)) close();
      }}
    >
      <form
        className="stack"
        onSubmit={handleSubmit((v) => {
          if (blocked || photoPending || save.isPending) return;
          save.mutate(
            async (a) => {
              const updated = await a.item(
                {
                  ...value,
                  ...v,
                  aliases: checked.aliases,
                  groupIds,
                  photoId,
                  easyName: v.easyName || v.name,
                  note: v.note || null,
                },
                saved ?? revision,
              );
              remember(updated.revision);
              const changed = base.value.map((c) => {
                const present = c.itemIds.includes(value.itemId),
                  needed = selected.includes(c.categoryId);
                return present === needed
                  ? c
                  : {
                      ...c,
                      itemIds: needed
                        ? [...c.itemIds, value.itemId]
                        : c.itemIds.filter((i) => i !== value.itemId),
                    };
              });
              if (changed.some((c, i) => base.value[i] !== c))
                await a.categories(changed, base.revision);
            },
            { onSuccess: close },
          );
        })}
      >
        <label>
          메뉴 이름
          <input
            {...register("name")}
            maxLength={20}
            aria-invalid={!!errors.name}
          />
          {errors.name && (
            <small className="danger">메뉴 이름을 입력해 주세요.</small>
          )}
        </label>
        <label>
          큰 글씨 화면 이름 (쉬운 이름)
          <input {...register("easyName")} maxLength={16} />
        </label>
        {conflict && (
          <small role="alert" className="danger">
            {conflict.name} 메뉴와 쉬운 이름이 겹쳐요.
          </small>
        )}
        <Aliases
          itemId={(saved ?? revision) ? value.itemId : undefined}
          name={item.name}
          easy={item.easyName}
          text={aliases}
          change={changeAliases}
          result={checked}
        />
        <label>
          가격 (원)
          <input
            {...register("priceWon", { valueAsNumber: true })}
            required
            type="number"
            min="0"
            max="1000000"
            aria-invalid={!!errors.priceWon}
          />
          {errors.priceWon && (
            <small className="danger">
              0원부터 100만 원까지 정수로 입력해 주세요.
            </small>
          )}
        </label>
        <PhotoEditor
          original={value.photoId}
          id={photoId}
          change={setPhoto}
          pending={setPending}
          locked={save.isPending}
        />
        <label>
          설명
          <input {...register("note")} />
        </label>
        <div className="grid2">
          <label>
            수량 제한
            <input
              type="number"
              min="1"
              max="20"
              {...register("maxQuantity", { valueAsNumber: true })}
            />
          </label>
          <label>
            세는 말<input {...register("unit")} />
          </label>
        </div>
        <fieldset>
          <legend>표시할 카테고리</legend>
          <div className="actions">
            {base.value.map((c) => (
              <label key={c.categoryId} className="actions">
                <input
                  type="checkbox"
                  checked={selected.includes(c.categoryId)}
                  onChange={(e) =>
                    choose(
                      e.target.checked
                        ? [...selected, c.categoryId]
                        : selected.filter((x) => x !== c.categoryId),
                    )
                  }
                />
                {c.name}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>연결할 옵션 그룹</legend>
          <div className="actions">
            {groups.map((g) => (
              <label key={g.groupId} className="actions">
                <input
                  type="checkbox"
                  checked={groupIds.includes(g.groupId)}
                  onChange={(e) =>
                    link(
                      e.target.checked
                        ? [...groupIds, g.groupId]
                        : groupIds.filter((id) => id !== g.groupId),
                    )
                  }
                />
                {g.name}
              </label>
            ))}
          </div>
        </fieldset>
        {saved && save.isError && (
          <small>메뉴 정보는 저장됐어요. 카테고리를 다시 확인해 주세요.</small>
        )}
        <label className="actions">
          <input type="checkbox" {...register("active")} />
          판매 메뉴로 사용
        </label>
        <ErrorBox error={save.error} />
        <small>저장한 초안은 내보낸 뒤 손님에게 보여요.</small>
        <button
          className="primary"
          disabled={
            blocked ||
            photoPending ||
            !isValid ||
            save.isPending ||
            !selected.length
          }
        >
          초안 저장
        </button>
      </form>
    </Modal>
  );
}
export function Menu() {
  const draft = useData("draft", (a) => a.draft()),
    live = useData("catalog", (a) => a.catalog()),
    stock = useData("stock", (a) => a.stock()),
    save = useSave();
  const [entry, edit] = useState<Entry>(),
    [options, setOptions] = useState(false),
    [term, search] = useState(""),
    [category, filter] = useState(""),
    [names, openNames] = useState(false),
    [importing, openImport] = useState(false),
    [review, show] = useState<typeof draft.data>();
  if (!draft.data || !live.data || !stock.data)
    return <Wait list={[draft, live, stock]} />;
  const d = draft.data,
    published = live.data.items,
    cat = d.categories.value.find((c) => c.categoryId === category);
  const soldKeys = new Set(
    stock.data.stock.filter((x) => x.soldOut).map((x) => x.targetKey),
  );
  const prices = d.items.flatMap(({ value: i }) => {
    const old = published.find((x) => x.itemId === i.itemId);
    return old && old.priceWon !== i.priceWon
      ? [{ id: i.itemId, name: i.name, old: old.priceWon, next: i.priceWon }]
      : [];
  });
  const list = d.items.filter(
    ({ value: i }) =>
      (!cat || cat.itemIds.includes(i.itemId)) && i.name.includes(term.trim()),
  );
  return (
    <>
      <div className="row catalog-heading">
        <h1>메뉴 관리</h1>
        <div className="actions">
          <button aria-pressed={!options} onClick={() => setOptions(false)}>
            메뉴 목록
          </button>
          <button aria-pressed={options} onClick={() => setOptions(true)}>
            옵션 관리
          </button>
          <button onClick={() => openNames(true)}>쉬운 이름</button>
        </div>
      </div>
      <section>
        <div className="row catalog-tools">
          {!options && (
            <>
              <div className="actions search">
                <input
                  aria-label="메뉴 검색"
                  placeholder="메뉴 이름 검색"
                  value={term}
                  onChange={(e) => search(e.target.value)}
                />
                <Dropdown
                  aria-label="카테고리"
                  value={category}
                  onChange={(e) => filter(e.target.value)}
                >
                  <option value="">전체 메뉴</option>
                  {d.categories.value.map((c) => (
                    <option key={c.categoryId} value={c.categoryId}>
                      {c.name}
                    </option>
                  ))}
                </Dropdown>
              </div>
              <button onClick={() => openImport(true)}>CSV 등록</button>
              <button onClick={() => edit(newItem())}>메뉴 등록</button>
            </>
          )}
          <button
            className="primary"
            disabled={!d.changed || save.isPending}
            onClick={() => show(d)}
          >
            손님 화면에 내보내기
          </button>
        </div>
        <ErrorBox error={draft.error || live.error || stock.error} />
        {!options && (
          <div className="actions">
            <RouteLink to="/manage/versions">메뉴판 변경 이력 ›</RouteLink>
            <RouteLink to="/manage/links">연동 품절 관리 ›</RouteLink>
          </div>
        )}
        {d.changed && (
          <small>
            저장된 초안이 있어요. 게시 전 메뉴와 가격을 확인해 주세요.
          </small>
        )}
        {options ? (
          <Options
            groups={d.groups}
            items={d.items.map((r) => r.value)}
            live={live.data.groups}
            sold={soldKeys}
          />
        ) : (
          <>
            <small>
              {list.length}개 · 품절은 바로 반영돼요. 이름과 가격을 고치려면
              메뉴를 눌러 주세요.
            </small>
            <ErrorBox error={save.error} />
            {list.map((row) => {
              const i = row.value,
                key = "item:" + i.itemId,
                sold = soldKeys.has(key),
                active = published.find((x) => x.itemId === i.itemId),
                shortages = live.data.groups.filter(
                  (g) =>
                    active?.groupIds.includes(g.groupId) &&
                    !g.visibleWhen?.length &&
                    g.options.filter(
                      (o) =>
                        !soldKeys.has("option:" + g.groupId + ":" + o.optionId),
                    ).length < g.min,
                );
              return (
                <div className="row line item" key={key}>
                  <button className="open" onClick={() => edit(row)}>
                    <Thumb id={i.photoId} />
                    <span>
                      {i.name}
                      <small>{i.note}</small>
                      {i.groupIds.length > 0 && (
                        <small>
                          {i.groupIds
                            .map(
                              (id) =>
                                d.groups.find((r) => r.value.groupId === id)
                                  ?.value.name,
                            )
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      )}
                    </span>
                    <b>{won(i.priceWon)}</b>
                  </button>
                  <div className="actions">
                    {shortages.length > 0 && (
                      <button
                        className="danger"
                        onClick={() => {
                          setOptions(true);
                          requestAnimationFrame(() =>
                            document
                              .getElementById("group-" + shortages[0].groupId)
                              ?.focus(),
                          );
                        }}
                      >
                        {shortages.map((g) => g.name).join(", ")} 필수 옵션 품절
                        · 옵션 보기
                      </button>
                    )}
                    <small>
                      {!i.active
                        ? "판매 종료"
                        : !published.some((p) => p.itemId === i.itemId)
                          ? "게시 전"
                          : sold
                            ? "품절"
                            : shortages.length
                              ? "주문 불가"
                              : "판매 중"}
                    </small>
                    <Toggle
                      label={i.name + " 판매"}
                      on={!sold}
                      disabled={
                        save.isPending ||
                        !published.some((p) => p.itemId === i.itemId)
                      }
                      toggle={() =>
                        save.mutate((a) => a.stockChange(key, !sold))
                      }
                    />
                  </div>
                </div>
              );
            })}
            {!list.length && <p>검색 결과가 없어요.</p>}
          </>
        )}
      </section>
      {names && (
        <EasyNames
          groups={d.groups.map((x) => x.value)}
          close={() => openNames(false)}
        />
      )}
      {importing && <ImportMenu draft={d} close={() => openImport(false)} />}
      {entry && (
        <EditItem
          items={d.items.map((x) => x.value)}
          groups={d.groups.map((r) => r.value)}
          categories={d.categories}
          entry={entry}
          close={() => edit(undefined)}
        />
      )}
      {review && (
        <Modal title="메뉴판 내보내기" close={() => show(undefined)}>
          {review !== d && (
            <p className="warning" role="alert">
              메뉴판이 변경됐어요. 닫고 다시 확인해 주세요.
            </p>
          )}
          <p>현재 매장의 저장된 메뉴판 전체를 공개해요.</p>
          {d.items
            .filter(
              ({ value: i }) =>
                (published.find((x) => x.itemId === i.itemId)?.photoId ??
                  null) !== i.photoId,
            )
            .map(({ value: i }) => (
              <div className="actions" key={i.itemId}>
                <Thumb id={i.photoId} />
                <span>
                  {i.name} · {won(i.priceWon)} ·{" "}
                  {i.photoId ? "사진 변경" : "사진 제거"}
                </span>
              </div>
            ))}
          {prices.map((p) => (
            <p
              key={p.id}
              className={Math.abs(p.next - p.old) > p.old / 2 ? "warning" : ""}
            >
              {p.name} · {won(p.old)} → {won(p.next)}{" "}
              {Math.abs(p.next - p.old) > p.old / 2 ? (
                <button
                  autoFocus={
                    p ===
                    prices.find((x) => Math.abs(x.next - x.old) > x.old / 2)
                  }
                  onClick={() => {
                    show(undefined);
                    edit(d.items.find((row) => row.value.itemId === p.id));
                  }}
                >
                  가격 수정
                </button>
              ) : (
                ""
              )}
            </p>
          ))}
          {d.groups
            .filter(
              ({ value: g }) =>
                JSON.stringify(g) !==
                JSON.stringify(
                  live.data.groups.find((o) => o.groupId === g.groupId),
                ),
            )
            .map(({ value: g }) => (
              <p key={g.groupId}>
                옵션 변경 · {g.name} ·{" "}
                {g.options
                  .map((o) => o.name + " +" + won(o.priceDeltaWon))
                  .join(", ")}
              </p>
            ))}
          {d.problems.map((x) => (
            <p key={x.field} className="danger">
              {x.message}
            </p>
          ))}
          <ErrorBox error={save.error} />
          <button
            className="primary"
            disabled={review !== d || save.isPending || !!d.problems.length}
            onClick={() =>
              save.mutate(
                async (a) => {
                  const latest = await a.draft();
                  if (JSON.stringify(latest) !== JSON.stringify(review))
                    throw Error(
                      "메뉴판이 변경됐어요. 닫고 다시 확인해 주세요.",
                    );
                  return a.publish(d.publishedVersion);
                },
                {
                  onSuccess: () => show(undefined),
                },
              )
            }
          >
            확인하고 내보내기
          </button>
        </Modal>
      )}
    </>
  );
}

type Layout = Model["Layout"];
type Block = Layout["blocks"][number];
const labels = {
  menu: "메뉴",
  banner: "광고 배너",
  notice: "안내 문구",
  pick: "추천 메뉴",
};
function SortRow({
  b,
  move,
  first,
  last,
  children,
}: {
  b: Block;
  move: (n: number) => void;
  first: boolean;
  last: boolean;
  children: React.ReactNode;
}) {
  const sort = useSortable({ id: b.id });
  return (
    <div
      className="line stack"
      ref={sort.setNodeRef}
      style={{
        transform: CSS.Transform.toString(sort.transform),
        transition: sort.transition,
        background: "white",
      }}
    >
      <div className="row">
        <div className="actions">
          <button
            className="grip"
            {...sort.attributes}
            {...sort.listeners}
            aria-label={labels[b.type] + " 이동"}
          >
            <GripVertical />
          </button>
          <b>{labels[b.type]}</b>
        </div>
        <div className="actions">
          <button aria-label="위로" disabled={first} onClick={() => move(-1)}>
            <ArrowUp />
          </button>
          <button aria-label="아래로" disabled={last} onClick={() => move(1)}>
            <ArrowDown />
          </button>
        </div>
      </div>
      {children}
    </div>
  );
}
type PickBlock = Extract<Block, { type: "pick" }>;
function Picks({
  block,
  items,
  automatic,
  update,
  remove,
}: {
  block: PickBlock;
  items: Item[];
  automatic: Item[];
  update: (b: PickBlock) => void;
  remove: () => void;
}) {
  const ids = block.itemIds ?? [];
  const set = (itemIds: string[]) => update({ ...block, itemIds });
  return (
    <div className="stack">
      <small>기본 글자 크기에서만 보여요. 화면을 낮추면 숨겨져요.</small>
      {!ids.length && (
        <small>
          자동 추천 · 첫 카테고리에서 최대 3개를 보여요.
          <br />
          {automatic.map((x) => x.name).join(" · ") || "표시할 메뉴가 없어요."}
        </small>
      )}
      {ids.map((id, index) => {
        const item = items.find((x) => x.itemId === id);
        return (
          <div className="pick-choice" key={index}>
            <label>
              추천 메뉴 {index + 1}
              <Dropdown
                value={id}
                onChange={(e) =>
                  set(ids.map((old, n) => (n === index ? e.target.value : old)))
                }
              >
                {!item && (
                  <option value={id} disabled>
                    다시 선택해 주세요
                  </option>
                )}
                {items.map((x) => (
                  <option
                    key={x.itemId}
                    value={x.itemId}
                    disabled={id !== x.itemId && ids.includes(x.itemId)}
                  >
                    {x.name} · {won(x.priceWon)}
                  </option>
                ))}
              </Dropdown>
            </label>
            <div className="actions">
              <button
                disabled={!index}
                aria-label={`추천 ${index + 1} 위로`}
                onClick={() => set(arrayMove(ids, index, index - 1))}
              >
                <ArrowUp />
              </button>
              <button
                disabled={index === ids.length - 1}
                aria-label={`추천 ${index + 1} 아래로`}
                onClick={() => set(arrayMove(ids, index, index + 1))}
              >
                <ArrowDown />
              </button>
              <button
                aria-label={`추천 ${index + 1} 빼기`}
                onClick={() => set(ids.filter((_, n) => n !== index))}
              >
                빼기
              </button>
            </div>
          </div>
        );
      })}
      {ids.length < 3 && (
        <label>
          {ids.length ? "추천에 더하기" : "직접 고르기"}
          <Dropdown value="" onChange={(e) => set([...ids, e.target.value])}>
            <option value="" disabled>
              메뉴 선택 ({ids.length}/3)
            </option>
            {items
              .filter((x) => !ids.includes(x.itemId))
              .map((x) => (
                <option key={x.itemId} value={x.itemId}>
                  {x.name} · {won(x.priceWon)}
                </option>
              ))}
          </Dropdown>
        </label>
      )}
      <div className="actions">
        {!!ids.length && (
          <button onClick={() => set([])}>자동 추천으로 변경</button>
        )}
        <button onClick={remove}>추천 영역 삭제</button>
      </div>
    </div>
  );
}
export function Editor() {
  const draft = useData("layout", (a) => a.layout()),
    catalog = useData("catalog", (a) => a.catalog()),
    stock = useData("stock", (a) => a.stock()),
    settings = useData("settings", (a) => a.settings()),
    save = useSave();
  const [idle, setIdle] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  function onIdle(value: boolean) {
    setIdle(value);
    setStep(null);
  }
  const [editing, set] = useState<Model["LayoutDraft"]>();
  useDirty(!!editing);
  if (!draft.data || !catalog.data) return <Wait list={[draft, catalog]} />;
  const outdated =
    editing && editing.draftRevision !== draft.data.draftRevision;
  const data = editing || draft.data,
    l = data.layout,
    items = catalog.data.items.filter((i) => i.active),
    version = catalog.data.catalogVersion;
  function change(diff: Partial<Layout>) {
    set({ ...data, layout: { ...l, ...diff } });
  }
  const poster = l.poster,
    product = items.find((i) => i.itemId === poster.itemId);
  const issue =
    posterIssue(poster) ||
    (!product ? "판매 중인 메뉴를 포스터에 연결해 주세요." : "");
  const banners = l.blocks.filter((b) => b.type === "banner");
  const bannerProblem = banners
    .map((b, index) => {
      const name = "배너 " + (index + 1);
      if (!items.some((x) => x.itemId === b.itemId))
        return name + "에 판매 중인 메뉴를 연결해 주세요.";
      if (!b.title.trim() && !b.desc.trim())
        return name + "에 제목이나 설명을 입력해 주세요.";
      return backgroundIssue(b.bg, name);
    })
    .find(Boolean);
  const automatic =
    new KioskMenu(catalog.data).categories[0]?.items.slice(0, 3) ?? [];
  const picks = l.blocks.filter((b) => b.type === "pick");
  const invalidPick = picks.some((b) => {
    const ids = b.itemIds ?? [];
    return ids.length
      ? new Set(ids).size !== ids.length ||
          ids.some((id) => !items.some((x) => x.itemId === id))
      : !automatic.length;
  });
  const notices = l.blocks.filter((b) => b.type === "notice");
  const firstNotice = notices.find((b) => b.title.trim());
  function focusNotice(id: string) {
    requestAnimationFrame(() =>
      document.getElementById("notice-" + id)?.focus(),
    );
  }
  function reviewLayout() {
    const lines = banners.map((b) => {
      const item = items.find((i) => i.itemId === b.itemId)!;
      return [
        b.title.trim() || b.desc,
        item.name,
        won(item.priceWon) + "부터",
      ].join(" · ");
    });
    return confirm(
      [
        "대기 화면 · " +
          product?.name +
          " · " +
          won(product?.priceWon ?? 0) +
          "부터",
        ...lines,
        ...notices
          .filter((b) => b.title.trim())
          .map(
            (b) =>
              (b === firstNotice ? "대기·메뉴 안내 · " : "메뉴 안내 · ") +
              b.title,
          ),
        ...picks.map((b) =>
          [
            b.title || "추천 메뉴",
            ...(b.itemIds?.length
              ? b.itemIds.map((id) => items.find((x) => x.itemId === id)?.name)
              : automatic.map((x) => x.name)),
          ].join(" · "),
        ),
        "",
        "연결한 메뉴와 표시 가격이 맞나요? 이 배치를 손님 화면에 내보낼까요?",
      ].join("\n"),
    );
  }
  function editPoster(fields: Partial<Layout["poster"]>) {
    change({ poster: { ...poster, ...fields } });
  }
  function update(index: number, b: Block) {
    change({ blocks: l.blocks.map((old, i) => (index === i ? b : old)) });
  }
  function move(i: number, j: number) {
    change({ blocks: arrayMove(l.blocks, i, j) });
  }
  return (
    <>
      <h1>화면 꾸미기</h1>
      {step ? (
        <small>
          미리보기 전용 · 주문과 결제는 처리되지 않아요.
          {editing && " 편집 중인 초안은 유지돼요."}
        </small>
      ) : (
        <>
          <div className="row">
            <small>
              {outdated
                ? "다른 곳에서 바뀌었어요. 변경 취소 후 다시 확인해 주세요."
                : editing
                  ? "저장하지 않은 변경이 있어요"
                  : "초안 버전 " + data.draftRevision}
            </small>
            <div className="actions">
              <button
                disabled={!editing || save.isPending}
                onClick={() => set(undefined)}
              >
                변경 취소
              </button>
              <button
                disabled={
                  outdated ||
                  !editing ||
                  save.isPending ||
                  !!issue ||
                  !!bannerProblem ||
                  invalidPick
                }
                onClick={() =>
                  save.mutate((a) => a.saveLayout(l, data.draftRevision), {
                    onSuccess: () => set(undefined),
                  })
                }
              >
                초안 저장
              </button>
              <button
                className="primary"
                disabled={
                  !!editing ||
                  save.isPending ||
                  !!data.problems.length ||
                  !!issue ||
                  !!bannerProblem ||
                  invalidPick
                }
                onClick={() =>
                  reviewLayout() &&
                  save.mutate((a) => a.publishLayout(data, version))
                }
              >
                손님 화면에 내보내기
              </button>
            </div>
          </div>
          <ErrorBox error={save.error} />
          {save.isSuccess && !editing && (
            <p role="status">서버에 반영했어요.</p>
          )}
        </>
      )}
      <div className="actions" role="group" aria-label="편집 화면">
        <button aria-pressed={idle} onClick={() => onIdle(true)}>
          대기 화면
        </button>
        <button aria-pressed={!idle && !step} onClick={() => onIdle(false)}>
          메뉴 화면
        </button>
        {(Object.keys(screens) as (keyof typeof screens)[]).map((key) => (
          <button
            key={key}
            aria-pressed={
              (step === "cashDone" && key === "done") ||
              step === key ||
              (key === "pay" && (step === "card" || step === "cash"))
            }
            onClick={() => {
              setIdle(false);
              setStep(key);
            }}
          >
            {screens[key]} 화면
          </button>
        ))}
      </div>
      {issue && (
        <p className="danger" role="alert">
          대기 화면 · {issue}
        </p>
      )}
      {invalidPick && (
        <p role="alert" className="danger">
          추천 메뉴를 확인해 주세요. 서로 다른 판매 메뉴를 선택하거나 추천
          영역을 삭제해 주세요.
        </p>
      )}
      {bannerProblem && (
        <p className="danger" role="alert">
          메뉴 화면 · {bannerProblem}
        </p>
      )}
      {!editing &&
        data.problems.map((p) => (
          <p className="warning" key={p.field}>
            {p.message}
          </p>
        ))}
      <div className="grid2">
        <Preview
          idle={idle}
          onIdle={onIdle}
          step={step}
          go={setStep}
          cash={settings.data?.cashEnabled ?? false}
          pickup={settings.data?.pickupLabel?.trim() || "카운터"}
          phone={settings.data?.flags.handoff ?? false}
          camera={settings.data?.flags.camera ?? false}
          baseLevel={settings.data?.baseLevel ?? 1}
          catalog={catalog.data}
          layout={l}
          sold={
            new Set(
              (stock.data?.stock ?? catalog.data.stock ?? [])
                .filter((x) => x.soldOut)
                .map((x) => x.targetKey),
            )
          }
          voice={settings.data?.flags.voice ?? false}
        />
        <section hidden={!!step}>
          <fieldset className="stack notice-editor" disabled={save.isPending}>
            <div className="row">
              <h2>안내 문구</h2>
              <button
                disabled={l.blocks.length >= 5}
                onClick={() => {
                  const id = crypto.randomUUID();
                  change({
                    blocks: [...l.blocks, { type: "notice", id, title: "" }],
                  });
                  focusNotice(id);
                }}
              >
                안내 문구 추가
              </button>
            </div>
            <small>
              첫 번째 문구는 대기 화면에도 보여요. 빈 문구는 화면에 나오지
              않아요.
            </small>
            {notices.map((b, n) => {
              const index = l.blocks.indexOf(b);
              return (
                <div key={b.id} className="notice-line">
                  <div className="row">
                    <label htmlFor={"notice-" + b.id}>안내 {n + 1}</label>
                    <small>
                      {!b.title.trim()
                        ? "표시 안 함"
                        : firstNotice === b
                          ? "대기 · 메뉴"
                          : "메뉴"}{" "}
                      · {Array.from(b.title).length}/28
                    </small>
                  </div>
                  <input
                    id={"notice-" + b.id}
                    value={b.title}
                    maxLength={28}
                    placeholder="예) 일요일은 쉬어요"
                    onChange={(e) =>
                      update(index, { ...b, title: e.target.value })
                    }
                  />
                  <div className="row">
                    <details>
                      <summary>표시 순서</summary>
                      <div className="actions">
                        <button
                          aria-label={`안내 ${n + 1} 위로`}
                          disabled={index === 0}
                          onClick={() => move(index, index - 1)}
                        >
                          <ArrowUp />
                        </button>
                        <small>
                          전체 {l.blocks.length}개 중 {index + 1}번째
                        </small>
                        <button
                          aria-label={`안내 ${n + 1} 아래로`}
                          disabled={index === l.blocks.length - 1}
                          onClick={() => move(index, index + 1)}
                        >
                          <ArrowDown />
                        </button>
                      </div>
                    </details>
                    <button
                      aria-label={`안내 ${n + 1} 삭제`}
                      onClick={() =>
                        change({
                          blocks: l.blocks.filter((x) => x.id !== b.id),
                        })
                      }
                    >
                      삭제
                    </button>
                  </div>
                </div>
              );
            })}
            {l.blocks.length >= 5 && (
              <small>
                화면에 넣을 수 있는 영역은 최대 5개예요. 다른 영역을 지우면
                추가할 수 있어요.
              </small>
            )}
          </fieldset>
          {idle ? (
            <fieldset disabled={save.isPending} className="stack poster-editor">
              <h2>대기 화면 포스터</h2>
              <label>
                작은 문구
                <input
                  value={poster.small}
                  maxLength={16}
                  onChange={(e) => editPoster({ small: e.target.value })}
                />
              </label>
              <label>
                포스터 제목
                <textarea
                  rows={2}
                  value={poster.title}
                  onChange={(e) => editPoster({ title: e.target.value })}
                />
              </label>
              <small>한 줄에 9자, 최대 두 줄까지 입력할 수 있어요.</small>
              <label>
                포스터 설명
                <input
                  value={poster.desc}
                  maxLength={40}
                  onChange={(e) => editPoster({ desc: e.target.value })}
                />
              </label>
              <label>
                포스터 배경색
                <input
                  type="color"
                  value={poster.bg}
                  onChange={(e) => editPoster({ bg: e.target.value })}
                />
              </label>
              <label>
                포스터 연결 메뉴
                <Dropdown
                  value={poster.itemId}
                  onChange={(e) =>
                    editPoster({ itemId: e.target.value, options: undefined })
                  }
                >
                  {!product && (
                    <option value={poster.itemId} disabled>
                      메뉴를 다시 선택해 주세요
                    </option>
                  )}
                  {items.map((i) => (
                    <option key={i.itemId} value={i.itemId}>
                      {i.name} · {won(i.priceWon)}
                    </option>
                  ))}
                </Dropdown>
              </label>
              <small>
                연결 메뉴의 사진을 사용해요. 설명에 적은 가격은 자동으로 바뀌지
                않아요.
              </small>
            </fieldset>
          ) : (
            <>
              <h2>화면 배치</h2>
              <label>
                매장 색
                <input
                  type="color"
                  value={l.color}
                  onChange={(e) => change({ color: e.target.value })}
                />
              </label>
              <label>
                메뉴 배치
                <Dropdown
                  value={l.tpl}
                  onChange={(e) =>
                    change({ tpl: e.target.value as Layout["tpl"] })
                  }
                >
                  <option value="top">위쪽 탭</option>
                  <option value="side">옆쪽 탭</option>
                  <option value="list">목록</option>
                </Dropdown>
              </label>
              <DndContext
                onDragEnd={({ active, over }) => {
                  if (over)
                    move(
                      l.blocks.findIndex((b) => b.id === active.id),
                      l.blocks.findIndex((b) => b.id === over.id),
                    );
                }}
              >
                <SortableContext
                  items={l.blocks}
                  strategy={verticalListSortingStrategy}
                >
                  {l.blocks.map((b, i) => (
                    <SortRow
                      key={b.id}
                      b={b}
                      first={!i}
                      last={i === l.blocks.length - 1}
                      move={(n) => move(i, i + n)}
                    >
                      {b.type !== "menu" && b.type !== "notice" && (
                        <label>
                          문구
                          <input
                            maxLength={16}
                            value={b.title}
                            onChange={(e) =>
                              update(i, { ...b, title: e.target.value })
                            }
                          />
                        </label>
                      )}
                      {b.type === "pick" && (
                        <Picks
                          block={b}
                          items={items}
                          automatic={automatic}
                          update={(next) => update(i, next)}
                          remove={() =>
                            change({
                              blocks: l.blocks.filter((x) => x.id !== b.id),
                            })
                          }
                        />
                      )}
                      {b.type === "notice" && (
                        <div className="row">
                          <span>{b.title.trim() || "빈 안내 문구"}</span>
                          <button onClick={() => focusNotice(b.id)}>
                            안내 수정
                          </button>
                        </div>
                      )}
                      {b.type === "banner" && (
                        <>
                          <label>
                            설명
                            <input
                              maxLength={30}
                              value={b.desc}
                              onChange={(e) =>
                                update(i, { ...b, desc: e.target.value })
                              }
                            />
                          </label>
                          <div className="grid2">
                            <label>
                              배너 크기
                              <Dropdown
                                value={b.size}
                                onChange={(e) =>
                                  update(i, {
                                    ...b,
                                    size: e.target.value === "m" ? "m" : "s",
                                  })
                                }
                              >
                                <option value="m">기본</option>
                                <option value="s">작게</option>
                              </Dropdown>
                            </label>
                            <label>
                              배너 배경색
                              <input
                                type="color"
                                value={b.bg}
                                onChange={(e) =>
                                  update(i, { ...b, bg: e.target.value })
                                }
                              />
                            </label>
                          </div>
                          <label>
                            연결 메뉴
                            <Dropdown
                              value={b.itemId}
                              onChange={(e) =>
                                update(i, {
                                  ...b,
                                  itemId: e.target.value,
                                  options: undefined,
                                })
                              }
                            >
                              {!items.some((x) => x.itemId === b.itemId) && (
                                <option value={b.itemId} disabled>
                                  연결 메뉴 선택
                                </option>
                              )}
                              {items.map((x) => (
                                <option key={x.itemId} value={x.itemId}>
                                  {x.name} · {won(x.priceWon)}
                                </option>
                              ))}
                            </Dropdown>
                          </label>
                          <small>
                            연결 메뉴의 사진을 사용해요. 문구에 적은 가격은 직접
                            확인해 주세요.
                          </small>
                          <button
                            onClick={() =>
                              change({
                                blocks: l.blocks.filter((x) => x.id !== b.id),
                              })
                            }
                          >
                            배너 지우기
                          </button>
                        </>
                      )}
                    </SortRow>
                  ))}
                </SortableContext>
              </DndContext>
              <button
                disabled={l.blocks.length >= 5 || !items.length}
                onClick={() => {
                  const blocks = l.blocks.slice();
                  blocks.splice(
                    blocks.findIndex((x) => x.type === "menu"),
                    0,
                    {
                      id: crypto.randomUUID(),
                      type: "pick",
                      title: "오늘의 추천",
                    },
                  );
                  change({ blocks });
                }}
              >
                추천 메뉴 추가
              </button>
              <button
                disabled={l.blocks.length >= 5 || !items.length}
                onClick={() => {
                  const blocks = l.blocks.slice();
                  blocks.splice(
                    blocks.findIndex((b) => b.type === "menu"),
                    0,
                    {
                      type: "banner",
                      id: crypto.randomUUID(),
                      title: "",
                      desc: "",
                      itemId: "",
                      bg: l.color,
                      size: "m",
                    },
                  );
                  change({ blocks });
                }}
              >
                광고 배너 추가
              </button>
            </>
          )}
        </section>
      </div>
    </>
  );
}
