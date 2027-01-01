# 백엔드 작업 목록

원본은 `OrderNow.pdf`(기술 설계 101~134쪽, 요구사항 46~68쪽)와 `contracts/`입니다.
계약이 PDF보다 조금 새것입니다: API 97개(PDF 94), 자료 모양 51개(46), 실시간 이벤트 21개(20, `accepting.changed` 추가).

## 끝난 것

- [x] 계약 파일 가져오기, 계약에서 타입과 검사 만들기
- [x] 메인 흐름 33개 API (목록은 [FRONTEND.md](FRONTEND.md))
- [x] 결제 결과 모름, 늦은 승인, 겹친 승인을 적어 두기 (`payment_conflicts`)
- [x] 실시간 알림, 끊긴 뒤 이어 받기
- [x] 시험 63개, 키오스크 화면 시험으로 확인

## 다음에 할 것 (이 순서를 권합니다)

1. **점주 로그인과 기기 등록 번호** `/v1/auth/phone*`, `createDeviceCode`. 이것이 있어야 체험용 번호 없이 기기를 등록할 수 있습니다. 문자는 모의로 시작합니다. 등록 번호를 마구 눌러 보는 것을 막는 제한(`RATE_LIMITED`)도 같이 만듭니다
2. **환불과 확인 필요한 결제** `refundOrder`, `reportRefundResult`, `listUnresolved`, `resolvePayment`, `resolveConflict`. 지금은 맞지 않는 승인을 적어 두기만 하고 돌려줄 방법이 없습니다. **진짜 돈을 받기 전에 꼭 있어야 합니다**
3. 매장 설정, 기기 관리, 일일 보고. 영업시간이 바뀌는 순간 알리기(`accepting.changed`)
4. 지난 주문을 D1 로 옮기기 (Queues). 지금은 StoreHub 에 계속 쌓입니다
5. 메뉴판과 배치 편집, 사진 올리기 (R2)
6. 말로 주문 (2차), 휴대폰 이어서 주문, 휴대폰 앱과 알림 (3차)

