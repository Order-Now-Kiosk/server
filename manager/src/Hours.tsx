import { useState } from "react";
import { type SettingsData, useSave } from "./api";
import { Modal, ErrorBox, koreaTime, paused } from "./common";

export function Pause({ s, now }: { s: SettingsData; now: number }) {
  const [open, setOpen] = useState(false),
    [time, setTime] = useState("");
  const save = useSave(),
    stopped = paused(s, now),
    timed = "pausedUntil" in s;
  const stamp = Date.parse(time + ":00+09:00");
  function apply(stop: boolean) {
    if (
      stop &&
      time &&
      !(stamp > Date.now() && stamp <= Date.now() + 7 * 86400000)
    )
      return;
    save.mutate(
      (a) =>
        a.saveSettings({
          ...s,
          paused: stop,
          ...(timed
            ? {
                pausedUntil:
                  stop && time ? new Date(stamp).toISOString() : null,
              }
            : {}),
        }),
      { onSuccess: () => setOpen(false) },
    );
  }
  return (
    <>
      {stopped && s.pausedUntil && (
        <small>
          중지 해제 예정 ·{" "}
          {koreaTime(Date.parse(s.pausedUntil)).replace("T", " ")} (한국 시각)
        </small>
      )}
      <button
        disabled={save.isPending}
        onClick={() => {
          save.reset();
          setTime(
            stopped && s.pausedUntil
              ? koreaTime(Date.parse(s.pausedUntil))
              : "",
          );
          setOpen(true);
        }}
      >
        {stopped ? "다시 받기" : "잠시 멈추기"}
      </button>
      {open && (
        <Modal
          title={stopped ? "주문 다시 받기" : "매장 전체 주문 멈추기"}
          close={() => {
            if (!save.isPending) setOpen(false);
          }}
        >
          <p>
            이미 받은 주문은 유지돼요. 중지를 해제해도 영업시간에만 주문을
            받아요.
          </p>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              apply(true);
            }}
          >
            {timed && (
              <>
                <label>
                  자동 재개 시각 (선택)
                  <input
                    type="datetime-local"
                    min={koreaTime(now + 60000)}
                    max={koreaTime(now + 7 * 86400000)}
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                  />
                </label>
                <small>
                  한국 시각으로 7일 이내에 설정하세요. 비워 두면 직접 해제할
                  때까지 멈춰요.
                </small>
              </>
            )}
            <ErrorBox error={save.error} />
            {stopped && (
              <button
                type="button"
                disabled={save.isPending}
                className="primary"
                onClick={() => apply(false)}
              >
                지금 중지 해제
              </button>
            )}
            {(!stopped || timed) && (
              <button
                className={stopped ? "" : "primary"}
                disabled={
                  save.isPending ||
                  (!!time && !(stamp > now && stamp <= now + 7 * 86400000))
                }
              >
                {stopped ? "재개 설정 저장" : "새 주문 멈추기"}
              </button>
            )}
          </form>
        </Modal>
      )}
    </>
  );
}

export function SpecialHours({
  s,
  change,
}: {
  s: SettingsData;
  change: (diff: Partial<SettingsData>) => void;
}) {
  const [date, pick] = useState("");
  const list = s.specialHours;
  if (!list) return null;
  const today = koreaTime(Date.now()).slice(0, 10);
  const update = (specialHours: typeof list) => change({ specialHours });
  return (
    <section>
      <h2>날짜별 영업시간</h2>
      <small>
        해당 날짜에만 요일별 시간을 대신해요. 휴무일에는 열지 않아요.
      </small>
      <div className="actions">
        <input
          aria-label="특별 영업일"
          type="date"
          min={today}
          value={date}
          onChange={(e) => pick(e.target.value)}
        />
        <button
          disabled={
            !date ||
            date < today ||
            list.length >= 60 ||
            list.some((x) => x.date === date) ||
            s.closedDates.includes(date)
          }
          onClick={() => {
            update(
              [...list, { date, hours: [["09:00", "21:00"]] }].sort((a, b) =>
                a.date.localeCompare(b.date),
              ),
            );
            pick("");
          }}
        >
          날짜 추가
        </button>
      </div>
      {date && s.closedDates.includes(date) && (
        <small>먼저 휴무일에서 삭제해 주세요.</small>
      )}
      {list.map((x) => {
        const set = (hours: string[][]) =>
          update(list.map((y) => (y === x ? { ...x, hours } : y)));
        return (
          <div key={x.date} className="line">
            <div className="row">
              <b>
                {x.date} {s.closedDates.includes(x.date) && "· 휴무 우선"}
              </b>
              <button onClick={() => update(list.filter((y) => x !== y))}>
                날짜 삭제
              </button>
            </div>
            {x.hours.map((pair, i) => (
              <div className="time" key={i}>
                {pair.map((v, j) => (
                  <input
                    key={j}
                    aria-label={
                      x.date + " " + (i + 1) + (j ? " 마감" : " 시작")
                    }
                    type="time"
                    value={v}
                    onChange={(e) => {
                      if (e.target.value) {
                        const next = structuredClone(x.hours);
                        next[i][j] = e.target.value;
                        set(next);
                      }
                    }}
                  />
                ))}
                {x.hours.length > 1 && (
                  <button
                    onClick={() => set(x.hours.filter((_, n) => n !== i))}
                  >
                    삭제
                  </button>
                )}
              </div>
            ))}
            <button
              disabled={x.hours.length >= 4}
              onClick={() => set([...x.hours, ["18:00", "22:00"]])}
            >
              시간 추가
            </button>
          </div>
        );
      })}
    </section>
  );
}
