// Order-Now-Kiosk/kiosk e29e371 · src/screens/Idle.tsx
import { useState, type CSSProperties } from "react";
import { Btn, Food, Icon, useView } from "./view";
import { T } from "./Text";
/** 카메라를 무엇에 쓰는지 한 줄로 */
export function cameraText({
  camera: { level, qr },
  cameraOn,
}: {
  camera: { level: boolean; qr: boolean };
  cameraOn: boolean;
}): string {
  if (!level && !qr) return "글자 크기는 직접 고르실 수 있어요.";
  if (!cameraOn)
    return "카메라를 쓰지 않아요. 글자 크기는 직접 고르실 수 있어요.";
  const why = !qr
    ? "화면 크기를 추천하려고 카메라를 잠깐 써요."
    : level
      ? "글자 크기 추천과 QR코드 읽기에 카메라를 써요."
      : "앱의 QR코드를 읽으려고 카메라를 써요.";
  return why + " 사진은 저장하지 않아요.";
}

export function Idle({ phone, camera }: { phone: boolean; camera: boolean }) {
  const { s, menu } = useView(),
    p = s.layout!.poster,
    item = menu.item(p.itemId);
  const [cameraOn, toggle] = useState(true);
  const notice = s.layout.blocks.find(
    (b) => b.type === "notice" && b.title.trim(),
  );
  return (
    <>
      <div className="poster pk" style={{ "--pb": p.bg } as CSSProperties}>
        <div className="brand">
          <T>{menu.catalog.name}</T>
        </div>
        <div className="disc" />
        <div className="txt">
          <small>
            <T>{p.small}</T>
          </small>
          <h1>
            <T>{p.title}</T>
          </h1>
          <p>
            <T>{p.desc}</T>
          </p>
        </div>
        <div className="pic">
          {item && <Food item={item} options={p.options} big />}
        </div>
      </div>
      <div className="ask">
        <h2>
          <T>어디서 드세요?</T>
        </h2>
        <div className="dine">
          <Btn a="start" v="DINE_IN">
            <Icon name="seat" />
            <T>먹고 가기</T>
          </Btn>
          <Btn a="start" v="TAKEOUT">
            <Icon name="bag" />
            포장하기
          </Btn>
        </div>
        <div className="quick">
          <Btn a="startbig" className="bigq">
            <Icon name="text" />
            <T>큰 글씨로 주문</T>
          </Btn>
          {s.voice && (
            <Btn a="mic" className={phone ? undefined : "solo"}>
              <Icon name="mic" />
              <T>말로 주문</T>
            </Btn>
          )}
          {phone && (
            <Btn a="nfc" className={s.voice ? undefined : "solo"}>
              <Icon name="phone" />
              <T>휴대폰 주문 받기</T>
            </Btn>
          )}
        </div>

        {notice?.type === "notice" && (
          <div className="notice big1">
            <T>{notice.title}</T>
          </div>
        )}
        <p className="fine">
          <T>
            {cameraText({
              camera: { level: camera, qr: phone && camera },
              cameraOn,
            })}
          </T>
          {camera && (
            <>
              {" "}
              <button type="button" onClick={() => toggle(!cameraOn)}>
                {cameraOn ? "카메라 안 쓰기" : "카메라 쓰기"}
              </button>
            </>
          )}
        </p>
      </div>
    </>
  );
}
