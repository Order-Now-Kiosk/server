// 체험용 안내 파일(/ordernow.json). DEMO=on 일 때만 준다.
// 키오스크 화면은 이것이 있으면 등록 번호를 묻지 않고 스스로 등록하고, 모의 카드 단말기를 쓴다
export const guide = {
  api: 'ordernow',
  version: '1.0.0',
  dummy: true,
  transport: 'http',
  crossDevice: true,
  demo: { registrationCodes: { coffee: '11111111', burger: '22222222', korean: '33333333' }, staffPin: '000000' },
}
