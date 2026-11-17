// 가입 승인 화면 문구.

export const signupMessages = {
  title: '가입 승인',
  intro: '최근 가입한 라이더예요(가입 최근 순). 지금은 가입하면 바로 자동 승인돼요.',
  policyNote:
    '승인·거절 버튼과 상태 필터는 정책이 정해지면 붙여요(현재 가입 즉시 자동 승인). 약관 동의 이력은 직원용 API 가 없어 보여 주지 않아요. 승인 주체는 라이더 상세에서 볼 수 있어요.',
  col: {
    joinedAt: '가입',
    riderId: '라이더 ID',
    name: '이름',
    vehicle: '수단',
    mfc: '운행 센터',
    restriction: '제한 상태',
    signupStatus: '가입 승인',
  },
  empty: '가입한 라이더가 없어요.',
} as const;
