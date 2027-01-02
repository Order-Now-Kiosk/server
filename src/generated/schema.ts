// contracts/openapi.yaml 에서 만든 파일입니다. 손으로 고치지 않습니다. `npm run contract`

/** 모든 오류의 모양은 이것 하나 */
export type ErrorBody = {
  /** errors.json 의 코드 */
  code: string
  /** 손님에게 보여도 되는 문장. errors.json 의 screen. 빈 글이면 화면에 아무것도 띄우지 않는다 */
  message: string
  requestId: string
  /** 409 일 때 지금 버전 */
  currentRevision?: number
  retryAfterSec?: number
  diffs?: Array<LineDiff>
  errors?: Array<{
    /** 예: options.temp, blocks[2].title */
    field: string
    code: string
    message?: string
  }>
}

export type LineDiff = {
  lineId: string
  itemId: string
  reason: "PRICE_CHANGED" | "SOLD_OUT" | "OPTION_UNAVAILABLE" | "ITEM_REMOVED"
  /** 확인했던 줄 금액 */
  beforeWon: number
  /** 지금 줄 금액. 못 사면 null */
  afterWon: number | null
  /** 품절된 선택지의 묶음 */
  groupId?: string
  optionId?: string
}

/** 지점의 짧은 이름. 예: coffee */
export type StoreId = string

/** 고른 것. 묶음 번호 → 선택지 번호 배열. 적지 않은 묶음은 기본값. 같은 선택지를 두 번 적으면 INVALID_REQUEST */
export type Options = Record<string, Array<string>>

export type Selection = {
  itemId: string
  options: Options
  /** 한 줄에 1~20 */
  quantity: number
}

/** 모두 맞아야 보인다. 이 상품에 없는 묶음을 가리키는 조건은 보지 않는다 */
export type VisibleWhen = Array<{
  groupId: string
  optionIds: Array<string>
}>

export type OptionGroup = {
  groupId: string
  /** 원래 이름 */
  name: string
  /** 쉬운 이름 */
  easyName: string
  /** 천천히와 말로 주문에서 묻는 말 */
  question: string | null
  /** 1이면 꼭 골라야 한다 */
  min: number
  max: number
  /** min 이 0 이면 안 고른 것과 같다. min 이 1 이면 ‘기본’ 단계에서만 미리 골라 둔다 */
  defaultOptionId: string | null
  visibleWhen?: VisibleWhen
  options: Array<{
    optionId: string
    /** 선택지에 붙이는 사진(콜라, 피클). 없으면 이 선택지를 골랐을 때의 상품 사진을 쓰고, 그것도 같으면 글자만 보인다 */
    photoId: string | null
    name: string
    easyName: string
    /** 말로 고를 때 쓰는 말. ‘피클 빼’처럼 띄어 쓴 낱말은 모두 들려야 한다. 매장이 더할 수 있다. 넣어도 되는지는 alias.mjs 가 정한다 */
    aliases?: Array<string>
    /** 담은 메뉴에 적는 말. ‘보통으로’처럼 따로 떼어 놓으면 뜻을 알 수 없는 것에만 둔다. 예: 보통 맵기. 없으면 easyName */
    summaryName?: string
    /** 직원 주문서에만 덧붙이는 말. 예: 세트에 든 감자튀김 */
    ticketNote?: string
    /** 더 내는 돈 */
    priceDeltaWon: number
    /** 470 mL, 대두 같은 사실 */
    note: string | null
    visibleWhen?: VisibleWhen
  }>
}

export type Item = {
  itemId: string
  /** 메뉴판 이름 */
  name: string
  /** 쉬운 이름. 같으면 하나만 보인다 */
  easyName: string
  /** 말로 주문할 때 알아듣는 다른 이름. 두 메뉴가 같은 이름을 쓰면 어느 것인지 묻는다. 넣어도 되는지는 alias.mjs 가 정한다 */
  aliases: Array<string>
  /** 가장 싼 선택의 값 */
  priceWon: number
  /** 잔, 개, 그릇, 냄비 */
  unit: string
  /** 1인분 · 공깃밥 포함, 8조각 */
  serving: string | null
  /** 쓴 커피, 매워요 */
  note: string | null
  /** 신메뉴, 겨울 한정 */
  tag: string | null
  /** true 면 수량 단추를 숨긴다. 전골처럼 인원으로 양을 고르는 상품 */
  hideQuantity: boolean
  /** 한 줄에 담을 수 있는 개수. 넘으면 QUANTITY_LIMIT. 화면은 이 수에서 ＋를 끈다 */
  maxQuantity: number
  /** 기본 사진. Catalog.photos 의 번호. 없으면 사진 자리에 이름만 크게 쓴다 */
  photoId: string | null
  /** 고른 것에 따라 바뀌는 사진. 위에서부터 처음 맞는 것을 쓰고, 맞는 것이 없으면 photoId. 계산은 photo.mjs */
  photoWhen: Array<{
    when: VisibleWhen
    /** 뒤에서 앞으로 겹쳐 그린다. 세트는 감자튀김, 고른 음료, 버거 */
    layers: Array<{
      photoId?: string
      /** 이 묶음에서 고른 선택지의 사진. 아직 안 골랐으면 첫 선택지 */
      groupId?: string
    }>
  }>
  /** 보여 줄 순서대로 */
  groupIds: Array<string>
  /** 이 상품만 묶음의 defaultOptionId 와 다르게 시작할 때. 유자차와 녹차는 온도가 ‘따뜻하게’부터이고 기본 사진도 따뜻한 컵이다 */
  defaultOptions?: Options
  /** 손님이 물으면 답하는 사실. 없는 값은 짐작하지 않는다 */
  facts: {
    /** 0 안 매움, 1 조금, 2 매움. null 이면 모른다고 답하고 직원을 부른다 */
    hot: number | null
    rice: "IN_DISH" | "BOWL_INCLUDED" | "SEPARATE" | null
    coffee: boolean | null
  }
  active: boolean
}

export type Category = {
  categoryId: string
  name: string
  easyName: string
  itemIds: Array<string>
}

/** 우리 매장에 없는 메뉴를 말했을 때 권할 것. 매장이 등록한 것만 쓴다 */
export type Alternative = {
  names: Array<string>
  itemId: string
  options?: Options
  title: string
  /** 다른 점 */
  note: string
}

export type Catalog = {
  schemaVersion: 1
  storeId: StoreId
  name: string
  branch: string
  catalogVersion: number
  categories: Array<Category>
  groups: Array<OptionGroup>
  items: Array<Item>
  /** 이 메뉴판이 쓰는 사진 전부. 누구나 읽을 수 있는 R2 공개 주소이고, 파일 이름에 내용 해시가 있어 바뀌면 주소도 바뀐다. 기기는 메뉴판을 받을 때 모두 내려받아 둔다 */
  photos: Array<{
    photoId: string
    /** 긴 변 400 px. 목록과 장바구니 */
    url400: string
    /** 긴 변 1,200 px. 옵션과 광고 */
    url1200: string
    /** 있으면 한 줄에 놓인 컵끼리 이 비율로 높이를 맞추고 바닥을 맞춘다. 폭은 따로 늘리지 않는다. 없으면 자리에 꽉 차게 그린다 */
    cupHeightMm: number | null
  }>
  /** 낱개로 파는 것이 떨어지면 함께 막히는 선택지. 콜라 → 세트 음료 콜라, 감자튀김 → 세트와 라지 세트. 서버가 setStock 을 받을 때 같이 켜고 끈다 */
  stockLinks?: Array<{
    itemId: string
    targetKeys: Array<string>
  }>
  alternatives: Array<Alternative>
  /** 조회한 때의 품절. 이후는 stock.changed 로 온다 */
  stock?: Array<Stock>
}

export type Stock = {
  /** item:{itemId} 또는 option:{groupId}:{optionId} (이 지점의 모든 상품) */
  targetKey: string
  soldOut: boolean
  /** 이때 다시 판다. null 이면 직원이 켤 때까지 */
  until: string | null
}

/** 매장 배치. ‘기본’과 ‘편안하게’만 쓴다. ‘크게’와 ‘천천히’는 안내 문구만 보이고 모양은 어느 매장이나 같다 */
export type Layout = {
  schemaVersion: 1
  layoutVersion: number
  tpl: "top" | "side" | "list"
  /** 매장 색. 흰 글자와 대비 4.5:1 이상 */
  color: string
  /** 첫 화면 광고 */
  poster: {
    small: string
    /** 한 줄에 9자, 두 줄까지. 줄은 \n 으로 나눈다 */
    title: string
    desc: string
    itemId: string
    options?: Options
    bg: string
  }
  /** 위에서 아래 순서. menu 는 꼭 하나 */
  blocks: Array<{
    id: string
    type: "menu"
  } | {
    id: string
    type: "banner"
    size: "m" | "s"
    title: string
    desc: string
    itemId: string
    options?: Options
    bg: string
  } | {
    id: string
    type: "pick"
    title: string
    itemIds?: Array<string>
  } | {
    id: string
    type: "notice"
    title: string
  }>
}

/** 이 기기에서 지금 새 주문을 받는지. 서버가 한 곳에서 정하고 StoreSummary.open, startSession, createOrder 도 같은 답을 쓴다. 위에서부터 먼저 맞는 것이 까닭이다. STORE_PAUSED 매장을 멈췄다(settings.paused), CLOSED_DATE 따로 정한 쉬는 날(closedDates), OUT_OF_HOURS 영업시간 밖(hours), DEVICE_PAUSED 이 키오스크만 멈췄다. 날짜와 시간은 한국 시각(Asia/Seoul)으로 본다. DEVICE_PAUSED 는 그 키오스크의 startSession 만 막는다 */
export type Accepting = {
  open: boolean
  reason: "STORE_PAUSED" | "CLOSED_DATE" | "OUT_OF_HOURS" | "DEVICE_PAUSED" | null
  /** 다음에 여는 시각. 사람이 멈췄고 다시 열 시각(settings.pausedUntil)을 정하지 않았으면 null */
  nextOpenAt: string | null
}

export type Capabilities = {
  voice: boolean
  handoff: boolean
  /** 이 지점의 키오스크가 휴대폰 주문을 받는 방법. 앱은 휴대폰이 못 하는 것을 빼고 맨 앞의 것부터 보인다. 둘이 남으면 다른 방법으로 바꾸는 단추를 둔다. 하나도 없으면 ‘매장에서 카드로 낼게요’를 감춘다. 서버가 reportHealth 의 nfc, qr 로 정한다. 모든 키오스크에서 되는 방법이 앞이고, 둘 다 그러면 NFC 가 앞이다. 어느 것도 모두에서 되지는 않으면 QR 이 앞이다. 멈춘 키오스크는 세지 않는다. handoff 가 false 면 비어 있다 */
  handoffWays: Array<"NFC" | "QR">
  camera: boolean
  newLayout: boolean
  /** 매장 밖에서 미리 주문하고 낼 수 있다 */
  preorder: boolean
  /** 매장 안에서 앱에 등록한 카드로 낼 수 있다 */
  appPayment: boolean
  cash: boolean
}

export type Timers = {
  idleSec: number
  /** 끝나기 몇 초 전에 묻는지 */
  idleWarnSec: number
  cardWaitSec: number
  /** 카드 화면이 열리고 이만큼 지나면 ‘카드가 안 들어가나요?’를 묻는다 */
  cardHelpSec: number
  /** 카드를 읽고 결과를 기다리는 시간 */
  resultWaitSec: number
  /** 카드와 번호표를 모두 챙긴 뒤 */
  doneSec: number
  /** 안 챙겼을 때 */
  doneUntakenSec: number
  doneReadAloudSec: number
  cardLeftRemindSec: number
  cardLeftStaffSec: number
  handoffSec: number
}

export type Session = {
  sessionId: string
  storeId: StoreId
  channel: "KIOSK" | "APP"
  cartId: string
  cartRevision: number
  catalogVersion: number
  layoutVersion: number
  catalogUrl: string
  layoutUrl: string
  capabilities: Capabilities
  timers: Timers
  /** 30분 동안 쓰지 않으면 끝난다. 명령을 보낼 때마다 늘어난다 */
  expiresAt: string
}

export type CartLine = {
  lineId: string
  itemId: string
  name: string
  easyName: string
  options: Options
  /** 원래 이름. 주문서에 찍는다 */
  optionLabels: Array<string>
  /** 손님 화면 */
  easyOptionLabels: Array<string>
  quantity: number
  /** 원 */
  unitPriceWon: number
  /** 원 */
  lineAmountWon: number
  soldOut: boolean
}

/** ‘취소’와 ‘아니, 중간 걸로’가 가리키는 것 */
export type LastChange = {
  actionId: string
  lineId: string | null
  /** 이 행동이 늘린 수량. 줄였거나 고쳤으면 0 */
  addedQuantity: number
}

/** 서버는 품절됐다고 줄을 스스로 빼지 않는다. 그 줄의 soldOut 을 켜고, 합계에는 그대로 둔다. 키오스크는 REMOVE 를 보내 그 줄을 빼고 “방금 다 팔렸어요. 담은 메뉴에서 뺐어요”라고 알린다. 앱은 줄을 남기고 손님이 뺄 때까지 주문하기를 막는다. */
export type Cart = {
  cartId: string
  storeId: StoreId
  revision: number
  fulfillment: "DINE_IN" | "TAKEOUT" | null
  lines: Array<CartLine>
  itemCount: number
  /** 원 */
  totalWon: number
  lastChange: LastChange | null
  /** 키오스크로 넘긴 동안. 앱에서는 고치거나 결제할 수 없다 */
  lockedByHandoffId: string | null
}

export type CartCommand = {
  op: "ADD"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
  lines: Array<Selection>
} | {
  op: "SET_OPTIONS"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
  lineId: string
  options: Options
  /** 이만큼만 떼어 바꾼다. 없으면 줄 전체 */
  applyQuantity?: number
} | {
  op: "SET_QUANTITY"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
  lineId: string
  /** 0 이면 뺀다 */
  quantity: number
} | {
  op: "REMOVE"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
  lineId: string
} | {
  op: "CLEAR"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
} | {
  op: "UNDO"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
  undoOf: string
} | {
  op: "SET_FULFILLMENT"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
  fulfillment: "DINE_IN" | "TAKEOUT"
} | {
  op: "MANY"
  /** 누를 때마다 하나. 같은 값이 다시 오면 한 번만 한다 */
  actionId: string
  expectedRevision: number
  source: "TOUCH" | "VOICE" | "KEYPAD" | "APP"
  commands: Array<CartStep>
}

export type CartStep = {
  op: "ADD"
  lines: Array<Selection>
} | {
  op: "SET_OPTIONS"
  lineId: string
  options: Options
  /** 이만큼만 떼어 바꾼다. 떼고 남은 것이 원래 lineId 를 갖는다 */
  applyQuantity?: number
} | {
  op: "SET_QUANTITY"
  lineId: string
  quantity: number
} | {
  op: "REMOVE"
  lineId: string
} | {
  op: "CLEAR"
} | {
  op: "SET_FULFILLMENT"
  fulfillment: "DINE_IN" | "TAKEOUT"
}

/** 말한 차례대로. 못 알아들었으면 빈 목록 */
export type VoiceOps = Array<{
  op: "ADD"
  itemId: string | null
  /** 손님이 부른 메뉴 이름 그대로 */
  name: string
  quantity: number | null
  /** 말한 선택만 */
  choices: Array<{
    groupId: string
    optionIds: Array<string>
    /** 이 선택을 말한 부분 */
    said: string
  }>
  /** 말했지만 이 메뉴에서 고를 수 없는 것. 손님 말 그대로. 예: “양상추 빼고” */
  unsupported: Array<string>
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "MORE"
  lineId: string | null
  /** 더 담을 개수. “하나 더”면 1 */
  count: number
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "CHANGE"
  lineId: string | null
  itemId: string | null
  applyTo: number | null
  quantity: number | null
  /** 새로 고른 것 */
  choices: Array<{
    groupId: string
    optionIds: Array<string>
    /** 이 선택을 말한 부분 */
    said: string
  }>
  /** 골랐던 것을 거두기. “치즈 추가한 거 취소” */
  without: Array<{
    groupId: string
    optionIds: Array<string>
    /** 이 선택을 말한 부분 */
    said: string
  }>
  /** 말했지만 이 메뉴에서 고를 수 없는 것. 손님 말 그대로. 예: “양상추 빼고” */
  unsupported: Array<string>
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "REMOVE"
  lineId: string | null
  name: string | null
  count: number | null
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "CLEAR"
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "UNDO"
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "ANSWER"
  /** 입력의 pending.questionId 그대로 */
  questionId: string
  accepted: boolean | null
  /** 고른 것. 두 가지를 함께 답하면 둘 다 */
  choices: Array<{
    groupId: string
    optionIds: Array<string>
    /** 이 선택을 말한 부분 */
    said: string
  }>
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "ASK"
  /** 무엇을 묻는지 */
  topic: "PRICE" | "TOTAL" | "SIZE" | "SPICY" | "RICE" | "COFFEE" | "SET" | "AVAILABLE" | "RECOMMEND" | "PAY_METHOD" | "PICKUP" | "INGREDIENT" | "PLACE" | "OTHER"
  itemId: string | null
  name: string | null
  /** 함께 말한 선택 */
  choices: Array<{
    groupId: string
    optionIds: Array<string>
    /** 이 선택을 말한 부분 */
    said: string
  }>
  quantity: number | null
  filter: "SPICY" | "NOT_SPICY" | "NO_COFFEE" | "DECAF" | null
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "GUIDE"
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "PAY"
  /** 말한 결제 방법. 말하지 않았으면 ANY */
  method: "CARD" | "PHONE" | "CASH" | "ANY"
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "FULFILLMENT"
  /** 포장이면 TAKEOUT, 먹고 가면 DINE_IN */
  fulfillment: "DINE_IN" | "TAKEOUT"
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
} | {
  op: "STAFF"
  /** 손님 말에서 이 일을 시킨 부분을 그대로 옮긴 것. 글에 없는 말을 쓰면 서버가 버린다 */
  said: string
}>

export type VoiceContext = {
  sessionId: string
  cartId: string
  expectedRevision: number
  utteranceId: string
  /** 카드 화면에서는 마이크를 끄므로 CARD 가 없다 */
  screen: "IDLE" | "KINDS" | "MENU" | "OPTION" | "MORE" | "REVIEW" | "PAY" | "CASH" | "DONE"
  catalogVersion: number
  /** 고르고 있던 메뉴 */
  focus: {
    itemId: string
    options: Options
  } | null
  /** 지금 떠 있는 물음 */
  pending: {
    questionId: string
    groupId: string | null
    optionIds: Array<string>
  } | null
  lastChange: LastChange | null
  /** 받아 적고 메뉴 이름까지 바로잡은 글. 음성을 올리면 비운다 */
  text?: string
  /** 소리가 비슷했지만 고치지 않은 메뉴. 못 알아들었을 때만 “○○ 말씀이세요?”로 권한다 */
  similar?: string | null
  /** 키오스크 해석기가 낸 할 일 목록. 없으면 null 이고 서버가 GPT 로 채운다 */
  ops: VoiceOps | null
  /** 받아 적은 모델과 판. 기록과 비교에 쓴다 */
  stt: string | null
  /** 해석한 모델과 판. 서버가 해석하면 null */
  nlu: string | null
}

/** 함께 말한 나머지. “라떼 하나 주고 화장실 어디예요?”면 담은 뒤에 이것을 차례로 보인다. 되묻는 중이면 답을 다 들은 뒤에 보인다 */
export type VoiceThen = Array<{
  next: "TELL" | "POINT" | "OPEN_PAYMENT" | "STAFF" | "RETRY"
  speak: string
  title?: string
  text?: string
  staffSuggested?: boolean
  target?: "PAY_BUTTON" | "CARD_SLOT" | "ORDER_NUMBER" | "MENU"
  screen?: "REVIEW" | "PAY" | "CARD" | "CASH"
}>

export type VoiceLine = {
  selection: Selection
  label: string
  detail: string
  /** 원 */
  lineAmountWon: number
}

export type VoiceResult = {
  next: "ADD"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  actionId: string
  lines: Array<VoiceLine>
  /** 원 */
  totalAmountWon: number
  then?: VoiceThen
} | {
  next: "CHANGE"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  actionId: string
  commands: Array<CartStep>
  /** 무엇이 바뀌었는지. ‘아메리카노 한 잔만 얼음 없이’ */
  label: string
  then?: VoiceThen
} | {
  next: "UNDO"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  actionId: string
  undoOf: string
} | {
  next: "ASK"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  questionId: string
  itemId: string
  easyName: string
  groupId: string
  question: string
  options: Array<{
    optionId: string
    easyName: string
    note: string | null
    /** 원 */
    priceDeltaWon: number
    soldOut: boolean
  }>
  /** 이 물음 뒤에 남은 물음 수 */
  remaining: number
  then?: VoiceThen
} | {
  next: "OFFER"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  questionId: string
  /** HEARD_SIMILAR 는 “○○ 말씀이세요?” */
  reason: "NOT_SOLD" | "SOLD_OUT" | "OPTION_UNAVAILABLE" | "HEARD_SIMILAR"
  title: string
  /** 원래 말한 것과 다른 점 */
  difference: string
  line: VoiceLine
  then?: VoiceThen
} | {
  next: "TELL"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  title: string
  text: string
  /** 같이 보여 줄 상품 */
  items?: Array<string>
  addable?: Selection | null
  /** true 면 ‘직원 부르기’를 함께 보인다 */
  staffSuggested: boolean
  then?: VoiceThen
} | {
  next: "POINT"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  target: "PAY_BUTTON" | "CARD_SLOT" | "ORDER_NUMBER" | "MENU"
} | {
  next: "OPEN_PAYMENT"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  screen: "REVIEW" | "PAY" | "CARD" | "CASH"
} | {
  next: "STAFF"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  askedText: string
} | {
  /** 못 알아들었다. 화면에는 창도 안내 말도 내지 않고 떠 있던 것을 그대로 둔다. 소리로 주문하는 손님에게만 speak 를 읽는다. title 과 text 는 보이지 않는다 */
  next: "RETRY"
  utteranceId: string
  /** 화면에 보여 줄, 들은 말 */
  heardText: string
  expectedRevision: number
  /** 소리로 읽을 말 */
  speak: string
  reason: "NOT_UNDERSTOOD" | "LOW_CONFIDENCE" | "STALE_QUESTION"
  title: string
  text: string
}

export type ConnectRef = {
  connectRef: string
  /** NFC 태그에 싣는다 */
  url: string
  expiresAt: string
}

export type HandoffCode = {
  /** 128비트 난수. 한 번만 쓴다 */
  code: string
  /** QR코드에 담을 글. ON1/지점/code */
  qrText: string
  expiresAt: string
}

export type Handoff = {
  handoffId: string
  status: "PENDING" | "CLAIMED" | "COMPLETED" | "RELEASED" | "DECLINED" | "EXPIRED" | "CANCELLED"
  storeId: StoreId
  deviceId: string
  deviceLabel: string
  /** createHandoff 나 createHandoffCode 가 받은 값. 키오스크만 쓴다 */
  textLevel?: number | null
  cart: Cart
  editableBy: "APP" | "KIOSK" | null
  currentOrderId: string | null
  currentOrderStatus: OrderStatus | null
  expiresAt: string
}

export type OrderStatus = "PAYMENT_PENDING" | "ACCEPTANCE_PENDING" | "ACCEPTED" | "READY" | "PICKED_UP" | "CANCELLED"

export type PaymentStatus = "AWAITING_CARD" | "AWAITING_CASH" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "UNKNOWN" | "CANCELLED"

export type OrderLine = {
  lineNo: number
  itemId: string
  name: string
  easyName: string
  options: Options
  optionLabels: Array<string>
  easyOptionLabels: Array<string>
  quantity: number
  /** 원 */
  unitPriceWon: number
  /** 원 */
  lineAmountWon: number
}

export type PaymentAttempt = {
  attemptId: string
  orderId: string
  method: "TERMINAL_CARD" | "APP_CARD" | "CASH"
  status: PaymentStatus
  /** 원 */
  amountWon: number
  terminalId: string | null
  approvalNo: string | null
  cardName: string | null
  maskedPan: string | null
  declineCode: string | null
  createdAt: string
  finishedAt: string | null
  /** UNKNOWN 일 때 결제한 키오스크가 다시 물을 때. 앱 결제는 서버가 묻는다 */
  nextInquiryAt: string | null
}

export type Refund = {
  refundId: string
  orderId: string
  attemptId: string
  /** 원 */
  amountWon: number
  status: "PENDING" | "SUCCEEDED" | "FAILED"
  reason: string
  createdAt: string
  finishedAt: string | null
}

/** 이미 끝난 시도나 다른 주문에 온 승인. 저절로 고치지 않고 매니저가 정한다 */
export type PaymentConflict = {
  conflictId: string
  orderId: string
  attemptId: string
  /** DUPLICATE_TX 거래번호가 다른 주문에 있음, LATE_APPROVAL 취소하거나 실패로 끝낸 뒤 온 승인, TERMINAL_MISMATCH 다른 단말기에서 온 승인, AMOUNT_MISMATCH 금액이 다름 */
  kind: "DUPLICATE_TX" | "LATE_APPROVAL" | "TERMINAL_MISMATCH" | "AMOUNT_MISMATCH"
  /** 단말기가 승인한 금액 */
  amountWon: number
  /** 승인한 단말기. 매니저가 이 단말기의 매출 내역을 본다 */
  terminalId: string
  terminalTxId: string | null
  approvalNo: string | null
  deviceLabel: string
  status: "OPEN" | "CLOSED"
  receivedAt: string
}

/** 영수증에 찍는 것. device-bridge.json 의 printer.receipt 와 같은 모양 */
export type Receipt = {
  orderId: string
  storeName: string
  businessNo: string
  lines: Array<{
    label: string
    quantity: number
    amountWon: number
  }>
  totalWon: number
  /** 부가세를 뺀 값. 총액 ÷ 1.1 을 반올림 */
  supplyWon: number
  /** 총액 − supplyWon */
  vatWon: number
  /** 현금이면 null */
  cardName: string | null
  maskedPan: string | null
  approvalNo: string | null
  /** 매장 시간대로 YYYY-MM-DD HH:mm */
  approvedAt: string | null
}

export type Order = {
  orderId: string
  storeId: StoreId
  storeLabel: string
  channel: "KIOSK" | "APP"
  fulfillment: "DINE_IN" | "TAKEOUT"
  status: OrderStatus
  revision: number
  lines: Array<OrderLine>
  /** 원 */
  totalWon: number
  payment: PaymentAttempt | null
  refund: Refund | null
  /** 매장이 받은 뒤에만 있다 */
  ticket: {
    number: number
    /** ‘2번 창구’. 가져다 달라는 주문(BRING)이면 ‘3번 키오스크 옆’. 없으면 ‘카운터’ */
    counter: string | null
  } | null
  recallCount: number
  deviceLabel: string | null
  createdAt: string
  paidAt: string | null
  acceptedAt: string | null
  readyAt: string | null
}

export type HelpRequest = {
  helpId: string
  kind: "HELP" | "CASH" | "BRING" | "CARD_LEFT"
  deviceId: string
  deviceLabel: string
  status: "NEW" | "COMING" | "DONE"
  /** 막힌 화면 */
  step: string | null
  /** 손님이 한 말. 직원에게만 보이고 끝나면 지운다 */
  askedText: string | null
  /** 원 */
  amountWon: number | null
  itemCount: number
  orderId: string | null
  assigneeName: string | null
  /** 부른 손님의 세션이 끝났다. 직원 화면에 ‘손님이 첫 화면으로 갔어요’를 붙인다 */
  customerLeft: boolean
  createdAt: string
}

/** 번호와 받을 곳만 준다. 이름, 메뉴, 금액은 없다. 가져다 달라는 주문은 counter 가 ‘3번 키오스크 옆’이다 */
export type Board = {
  preparing: Array<number>
  ready: Array<{
    number: number
    counter: string | null
    readyAt: string
  }>
  /** 부른 지 10분이 지난 번호. ‘아직 안 찾아가셨어요’ */
  waiting: Array<number>
}

export type Tokens = {
  accessToken: string
  expiresAt: string
  /** 앱과 점주·매니저 화면만. 한 번 쓰면 새것을 준다. 손님 90일, 점주·매니저 30일 */
  refreshToken?: string
}

export type Me = {
  userId: string | null
  guest: boolean
  screenLevel: number | null
  memberships: Array<{
    storeId: StoreId
    storeLabel: string
    staffId: string
    role: StaffRole
  }>
}

export type StaffRole = "STAFF" | "MANAGER" | "OWNER"

export type StoreSummary = {
  storeId: StoreId
  name: string
  branch: string
  address: string | null
  distanceM: number | null
  open: boolean
  nextOpenAt: string | null
  preorder: boolean
}

export type Device = {
  deviceId: string
  storeId: StoreId
  kind: "KIOSK" | "STAFF_TABLET" | "DISPLAY"
  label: string
  /** 놓은 자리. ‘입구 왼쪽’ */
  place: string | null
  terminalId: string | null
  appVersion: string | null
  lastSeenAt: string | null
  /** 멈춘 기기도 그대로 알린다 */
  problem: "NONE" | "OFFLINE" | "TERMINAL" | "PRINTER" | "PAPER_OUT" | "PAPER_LOW" | "NFC" | "QR"
  /** 이 키오스크만 새 주문을 받지 않는다. 키오스크가 아니면 늘 false */
  paused: boolean
}

export type PaymentMethod = {
  paymentMethodId: string
  cardName: string
  last4: string
  isDefault: boolean
}

export type Usual = {
  selection: Selection
  easyName: string
  easyOptionLabels: Array<string>
  /** 최근 90일 동안 찾아간 주문 수 */
  count: number
  lastOrderedAt: string
  /** 원 */
  lastPriceWon: number
  /** 지금 못 사면 null */
  currentPriceWon: number | null
  availability: "OK" | "PRICE_CHANGED" | "SOLD_OUT" | "REMOVED"
}

export type LayoutDraft = {
  storeId: StoreId
  draftRevision: number
  baseLayoutVersion: number
  layout: Layout
  problems: Array<{
    field: string
    code: string
    message: string
  }>
  updatedAt: string
  updatedByName: string | null
}

export type AiKey = {
  registered: boolean
  /** 키의 끝 네 자리 */
  last4: string | null
  updatedAt: string | null
}

export type EasyLabel = {
  /** item:latte, category:latte, option:size:l */
  sourceKey: string
  sourceName: string
  label: string | null
  aliases: Array<string>
  proposedLabel: string | null
  origin: "AI" | "MANUAL"
  reviewStatus: "NEEDS_REVIEW" | "APPROVED" | "CONFLICT"
  conflictsWith: Array<string>
  revision: number
}

/** 하루에 여는 시간들. 한 칸이 [여는 시각, 닫는 시각]이다. 닫는 시각이 여는 시각보다 이르거나 같으면 다음 날까지 연다. ["18:00", "02:00"]은 저녁 6시부터 다음 날 새벽 2시, ["00:00", "00:00"]은 하루 내내다. 쉬는 시간이 있으면 두 칸으로 적는다 */
export type OpenHours = Array<Array<string>>

export type StoreProfile = {
  name: string
  /** 지점이 하나뿐이면 빈 글 */
  branch: string
  address: string | null
  addressDetail: string | null
  lat: number | null
  lng: number | null
  /** 손님이 매장에 거는 번호 */
  phone: string | null
  /** 사업자등록번호. 000-00-00000 으로 돌려준다 */
  businessNo: string
  revision: number
}

export type StoreSettings = {
  businessDayStart: string
  /** 요일마다 여는 시간들. 없는 요일은 쉰다. 한국 시각(Asia/Seoul)이고 시간대를 고르는 칸은 없다 */
  hours: {
    mon?: OpenHours
    tue?: OpenHours
    wed?: OpenHours
    thu?: OpenHours
    fri?: OpenHours
    sat?: OpenHours
    sun?: OpenHours
  }
  /** 따로 쉬는 날. 한국 날짜. 그날 0시부터 24시까지 쉬고, 그날 저녁에 열어 다음 날 새벽까지 하는 영업도 쉰다. 어제보다 앞선 날짜는 저장할 때 지운다 */
  closedDates: Array<string>
  /** 그날만 다르게 여는 시간. 한국 날짜. 요일의 시간(hours) 대신 쓰므로 쉬는 요일이어도 연다. closedDates 에도 있으면 쉰다. 같은 날짜는 한 번만 적는다. 어제보다 앞선 날짜는 저장할 때 지운다. 요청에서 빼면 지금 값을 그대로 둔다. 답에는 늘 있다 */
  specialHours?: Array<{
    date: string
    hours: OpenHours
  }>
  /** ‘2번 창구’ */
  pickupLabel: string | null
  flags: {
    voice: boolean
    handoff: boolean
    camera: boolean
    newLayout: boolean
  }
  /** 매장 밖에서 미리 주문. 3차 뒤 */
  preorderEnabled: boolean
  /** 매장 안에서 앱에 등록한 카드로 내기. 3차부터 */
  appPaymentEnabled: boolean
  cashEnabled: boolean
  /** 키오스크가 새 손님에게 여는 단계. 1 기본, 2 편안하게, 3 크게, 4 천천히 */
  baseLevel: number
  /** 매장 전체가 주문을 잠깐 받지 않는다. 키오스크 한 대만이면 updateDevice */
  paused: boolean
  /** 멈춘 매장을 저절로 다시 여는 시각. 7일 안이어야 한다. null 이면 직접 켤 때까지 멈춘다. 그 시각이 지나면 paused 는 false, 이 값은 null 로 답하고 revision 은 그대로다. 요청에서 빼면 지금 값을 그대로 둔다. 답에는 늘 있다 */
  pausedUntil?: string | null
  revision: number
}

export type Photo = {
  photoId: string
  status: "UPLOADING" | "PROCESSING" | "READY" | "REJECTED"
  url400: string | null
  url1200: string | null
  cupHeightMm: number | null
  rejectReason: string | null
}

/** errors.json 의 코드 */
export type ErrorCode = "INVALID_REQUEST" | "UNAUTHENTICATED" | "FORBIDDEN" | "DEVICE_REVOKED" | "PIN_REJECTED" | "CODE_REJECTED" | "NOT_FOUND" | "CART_CHANGED" | "CART_LOCKED" | "UNDO_CONFLICT" | "EMPTY_CART" | "OPTION_REQUIRED" | "OPTION_UNAVAILABLE" | "QUANTITY_LIMIT" | "SOLD_OUT" | "QUOTE_CHANGED" | "MENU_CHANGED" | "STORE_CLOSED" | "PREORDER_UNAVAILABLE" | "SESSION_EXPIRED" | "DEVICE_BUSY" | "DEVICE_MISMATCH" | "HANDOFF_EXPIRED" | "HANDOFF_CLOSED" | "PAYMENT_IN_PROGRESS" | "ALREADY_PAID" | "CARD_ALREADY_READ" | "PAYMENT_DECLINED" | "PAYMENT_METHOD_UNAVAILABLE" | "ORDER_STATE" | "ALREADY_CLAIMED" | "REFUND_CLOSED" | "REFUND_IN_PROGRESS" | "LAYOUT_CHANGED" | "DRAFT_CHANGED" | "PROTECTED_AREA" | "LAYOUT_INVALID" | "LABEL_CONFLICT" | "AI_KEY_REQUIRED" | "PHOTO_REJECTED" | "KEY_REUSED" | "RATE_LIMITED" | "UPGRADE_REQUIRED" | "VOICE_TIMEOUT" | "VOICE_UNAVAILABLE" | "PROVIDER_ERROR" | "INTERNAL"
