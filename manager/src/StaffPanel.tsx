import { useDirty, discard } from "./dirty";
import { Dropdown } from "./Dropdown";
import { useRef, useState, type FormEvent } from "react";
import { UserPlus, Users } from "lucide-react";
import {
  api,
  logout,
  queries,
  session,
  useData,
  useShop,
  type StaffInput,
  type StaffChange,
} from "./api";
import { Modal, ErrorBox, Wait } from "./common";
type Person = Awaited<
  ReturnType<ReturnType<typeof api>["staff"]>
>["staff"][number];
const roles = { STAFF: "직원", MANAGER: "매니저", OWNER: "점주" };
const help = {
  STAFF: "직원 화면에서 주문을 처리할 수 있어요.",
  MANAGER: "매장관리 웹에서 메뉴, 기기와 환불을 관리할 수 있어요.",
  OWNER: "직원 권한과 매장 설정까지 변경할 수 있어요.",
};
const titles = {
  add: "직원 추가",
  edit: "이름·권한 수정",
  pin: "PIN 변경",
  remove: "직원 비활성화",
};
type Task =
  | { mode: "add"; person?: undefined }
  | { mode: "edit" | "pin" | "remove"; person: Person };

export function StaffPanel() {
  const shop = useShop();
  const q = useData("staff", (a) => a.staff());
  const [task, open] = useState<Task>(),
    [message, show] = useState("");
  if (!q.data) return <Wait list={[q]} />;
  const people = q.data.staff;
  const owner =
    shop.role === "OWNER" &&
    people.some((x) => x.staffId === shop.staffId && x.role === "OWNER");
  function start(t: Task) {
    show("");
    open(t);
  }
  return (
    <section aria-label="직원 관리">
      <div className="row">
        <h2 className="actions">
          <Users />
          직원 관리 · {people.length}명
        </h2>
        {owner && (
          <button
            disabled={!!q.error}
            className="primary"
            onClick={() => start({ mode: "add" })}
          >
            <UserPlus />
            직원 추가
          </button>
        )}
      </div>
      <small>
        {owner
          ? "활동 중인 직원만 보여요. 여기서 변경한 내용은 바로 적용돼요."
          : "활동 중인 직원만 보여요. 점주만 직원을 추가하거나 변경할 수 있어요."}
      </small>
      <ErrorBox error={q.error} />
      {message && <p role="status">{message}</p>}
      {people.map((person) => (
        <div className="line row" key={person.staffId}>
          <div>
            <b>{person.displayName}</b>{" "}
            {person.staffId === shop.staffId && <small> (나)</small>}{" "}
            <span className="staff-role">{roles[person.role]}</span>
            {people.some(
              (x) => x !== person && x.displayName === person.displayName,
            ) && (
              <div>
                <small>{person.staffId}</small>
              </div>
            )}
          </div>
          {owner && (
            <div className="actions">
              {(["edit", "pin", "remove"] as const).map((mode) => (
                <button
                  key={mode}
                  disabled={!!q.error}
                  className={mode === "remove" ? "danger" : ""}
                  aria-label={person.displayName + " " + titles[mode]}
                  onClick={() => start({ mode, person })}
                >
                  {mode === "remove" ? "비활성화" : titles[mode]}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {task && owner && (
        <StaffForm
          task={task}
          close={() => open(undefined)}
          done={(text) => {
            show(text);
            open(undefined);
          }}
        />
      )}
    </section>
  );
}
function StaffForm({
  task,
  close,
  done,
}: {
  task: Task;
  close: () => void;
  done: (text: string) => void;
}) {
  const shop = useShop(),
    { mode, person } = task;
  const [role, setRole] = useState<Person["role"]>(person?.role ?? "STAFF");
  const [name, setName] = useState(person?.displayName ?? "");
  const [error, fail] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [unknown, uncertain] = useState(false);
  const adding = mode === "add",
    removing = mode === "remove",
    pinOnly = mode === "pin";
  const [typed, mark] = useState(false);
  const roleChanged = role !== person?.role;
  const dirty = typed || (!removing && role !== (person?.role ?? "STAFF"));
  useDirty(dirty);
  const cancel = () => {
    if (!lock.current && discard(dirty)) close();
  };
  const losesAccess =
    person?.staffId === shop.staffId && (removing || roleChanged);
  const confirmChange =
    removing || (roleChanged && (!adding || role !== "STAFF"));
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current || unknown) return;
    const form = e.currentTarget,
      values = new FormData(form);
    const pin = String(values.get("pin") ?? ""),
      phone = String(values.get("phone") ?? "").replace(/[\s-]/g, "");
    const displayName = name.trim();
    if ((adding || mode === "edit") && !displayName)
      return fail(Error("직원 이름을 입력해 주세요."));
    if (phone && !/^01[0-9]{8,9}$/.test(phone))
      return fail(Error("휴대폰 번호를 확인해 주세요."));
    if ((adding || pinOnly) && pin !== values.get("repeat"))
      return fail(Error("입력한 PIN이 서로 달라요."));
    lock.current = true;
    setBusy(true);
    fail(null);
    form
      .querySelectorAll<HTMLInputElement>('input[type="password"]')
      .forEach((el) => (el.value = ""));
    const client = api(shop.storeId);
    let sent = false;
    try {
      const { staff } = await client.staff();
      const current = session.getState().current;
      if (
        current?.storeId !== shop.storeId ||
        current.staffId !== shop.staffId ||
        !staff.some((x) => x.staffId === shop.staffId && x.role === "OWNER")
      )
        throw Error("매장이나 권한이 바뀌었어요. 다시 로그인해 주세요.");
      if (person) {
        const latest = staff.find((x) => x.staffId === person.staffId);
        if (
          !latest ||
          latest.role !== person.role ||
          latest.displayName !== person.displayName
        )
          throw Error("직원 정보가 변경됐어요. 창을 닫고 다시 확인해 주세요.");
        const body: StaffChange = removing
          ? { active: false }
          : pinOnly
            ? { pin }
            : {
                ...(displayName !== person.displayName ? { displayName } : {}),
                ...(roleChanged ? { role } : {}),
              };
        if (!Object.keys(body).length) return;
        sent = true;
        await client.updateStaff(person.staffId, body);
      } else {
        const body: StaffInput = {
          displayName,
          role,
          pin,
          ...(phone ? { phone } : {}),
        };
        sent = true;
        await client.addStaff(body);
      }
      if (losesAccess) {
        logout();
        return;
      }
      done(displayName + " · " + titles[mode] + " 완료");
    } catch (err) {
      if (sent && err instanceof TypeError) {
        uncertain(true);
        fail(
          Error(
            "응답이 끊겼어요. 다시 요청하기 전에 직원 목록을 확인해 주세요.",
          ),
        );
      } else
        fail(
          err instanceof TypeError
            ? Error("직원 목록을 다시 불러와 주세요.")
            : (err as Error),
        );
    } finally {
      await queries.invalidateQueries({ queryKey: [shop.storeId, "staff"] });
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal title={titles[mode]} close={cancel}>
      <small>
        {shop.storeLabel}
        {person && " · " + person.displayName + " · " + roles[person.role]}
      </small>
      {person && <small>{person.staffId}</small>}
      <form
        onInput={(e) => {
          if ((e.target as HTMLInputElement).type !== "checkbox") mark(true);
        }}
        className="stack"
        onSubmit={submit}
        autoComplete="off"
      >
        <fieldset className="stack" disabled={busy || unknown}>
          {(adding || mode === "edit") && (
            <>
              <label>
                직원 이름
                <input
                  required
                  maxLength={20}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                권한
                <Dropdown
                  value={role}
                  onChange={(e) => setRole(e.target.value as Person["role"])}
                >
                  {Object.entries(roles).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </Dropdown>
              </label>
              <small>{help[role]}</small>
              {adding ? (
                <>
                  <label>
                    휴대폰 번호 (선택)
                    <input name="phone" type="tel" maxLength={16} />
                  </label>
                  <small>
                    매장관리 웹은 번호를 등록한 매니저와 점주만 이용할 수
                    있어요. 번호는 추가할 때만 입력할 수 있어요.
                  </small>
                </>
              ) : (
                roleChanged && (
                  <small>
                    웹 로그인에는 등록할 때 입력한 휴대폰 번호가 필요해요.
                  </small>
                )
              )}
            </>
          )}
          {pinOnly && <p>새 PIN으로 바꾸면 잘못 입력해 잠긴 PIN도 풀려요.</p>}
          {(adding || pinOnly) && (
            <div className="staff-pins">
              {["pin", "repeat"].map((key, i) => (
                <label key={key}>
                  {i ? "PIN 확인" : "새 PIN (숫자 6자리)"}
                  <input
                    name={key}
                    type="password"
                    autoComplete="new-password"
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                  />
                </label>
              ))}
            </div>
          )}
          {removing && (
            <p className="warning">
              이 매장의 직원 목록에서 사라지고 이 매장에 접근할 수 없게 돼요. 이
              화면에서는 다시 활성화할 수 없어요.
            </p>
          )}
          {losesAccess && (
            <p className="warning">
              {removing ? "내 계정을 비활성화하면" : "내 권한을 변경하면"} 저장
              후 로그아웃돼요. 로그인할 수 있는 점주가 한 명은 남아야 해요.
            </p>
          )}
          {confirmChange && (
            <label key={role} className="staff-confirm">
              <input type="checkbox" required />
              {removing
                ? "이 직원을 비활성화할게요."
                : roles[role] + " 권한을 부여할게요."}
            </label>
          )}
        </fieldset>
        <ErrorBox error={error} />
        <div className="actions">
          <button type="button" onClick={cancel} disabled={busy}>
            취소
          </button>
          <button
            className={removing ? "staff-remove" : "primary"}
            disabled={
              busy ||
              unknown ||
              (mode === "edit" &&
                !roleChanged &&
                name.trim() === person.displayName)
            }
          >
            {busy
              ? "처리 중…"
              : removing
                ? "비활성화 확인"
                : adding
                  ? "직원 등록"
                  : "변경 저장"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
