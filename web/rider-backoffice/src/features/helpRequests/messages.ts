// 도움요청 메뉴 문구(execution 0.20.0). 대화 문구는 기본 백오피스 `messages.helpChat` 에서 옮겨 왔다(ADR-0068).

export const helpMessages = {
  title: '도움요청',
  intro: '라이더가 보낸 도움요청이에요. 오래된 것부터 보여요. 30초마다 다시 불러와요.',
  detailTitle: (requestId: string) => `도움요청 ${requestId}`,
  back: '← 도움요청',
  tabs: { OPEN: '접수됨', IN_PROGRESS: '처리 중', RESOLVED: '처리함' },
  filters: {
    category: '유형',
    allCategories: '모든 유형',
    riderId: '라이더 ID',
    mfcId: '센터 ID',
    from: '접수일 부터',
    to: '접수일 까지',
    apply: '찾기',
    reset: '처음으로',
  },
  col: {
    category: '유형',
    stage: '단계',
    createdAt: '접수 시각',
    state: '상태',
    rider: '라이더',
    delivery: '배송',
    caseId: '접수 건',
    photos: '사진 수',
    open: '보기',
  },
  emptyByState: {
    OPEN: '접수된 도움요청이 없어요.',
    IN_PROGRESS: '처리 중인 도움요청이 없어요.',
    RESOLVED: '처리한 도움요청이 없어요.',
  },
  first: '처음',
  next: '다음',
  openRow: (requestId: string) => `도움요청 ${requestId} 보기`,

  /** 상세 */
  info: {
    requestId: '도움요청 ID',
    category: '유형',
    stage: '단계',
    state: '상태',
    delivery: '배송',
    caseId: '접수 건',
    detail: '라이더가 쓴 내용',
    createdAt: '접수 시각',
    resolvedAt: '처리 시각',
    resolvedBy: '처리한 사람',
    resolutionNote: '처리 메모',
    lastRider: '라이더 마지막 메시지',
    lastSupport: '지원센터 마지막 메시지',
  },
  caseLink: (caseId: string) => `접수 건 ${caseId}`,

  /** 증빙 사진(GET …/evidence-photos/{photoRef}) */
  photos: {
    title: (n: number) => `증빙 사진 ${n}장`,
    none: '붙인 사진이 없어요.',
    alt: (i: number) => `증빙 사진 ${i}`,
    open: (i: number) => `증빙 사진 ${i} 크게 보기`,
    close: '닫기',
    unavailable: '사진을 불러오지 못했어요.',
    retry: '다시 시도',
  },

  /** 처리함(POST …/resolutions) — 접수 건이 붙지 않은 도움요청만 */
  resolve: {
    title: '처리함으로 닫기',
    button: '처리함',
    hasCase: '접수 건이 붙은 도움요청이에요. 처리는 접수 건에서 끝내요(여기서 닫으면 서버가 거절해요).',
    resolved: '이미 처리한 도움요청이에요.',
    confirmTitle: '이 도움요청을 처리함으로 닫을까요?',
    confirmBody: '닫으면 라이더 앱에도 처리함으로 보여요. 대화는 닫혀요(접수 건에서 다시 처리하면 이어 쓸 수 있어요).',
    noteLabel: '처리 메모(선택, 300자까지)',
    piiHint: '개인정보(전화번호·주소·출입 비밀번호)는 쓰지 마세요.',
    confirm: '처리함으로 닫기',
    cancel: '취소',
    done: (at: string) => `처리함으로 닫았어요(${at}).`,
  },

  /** 대화 — 기본 백오피스 helpChat 에서 옮김 */
  chat: {
    title: '라이더와 대화',
    intro: '라이더 앱의 도움요청 화면과 같은 대화예요. 여기에 쓴 답장은 라이더에게 보여요. 열어 둔 동안 5초마다 새 메시지를 확인해요.',
    empty: '아직 주고받은 메시지가 없어요.',
    rider: '라이더',
    support: '지원센터',
    photos: (refs: string) => `사진 ${refs}`,
    replyLabel: '라이더에게 답장(1~1,000자)',
    reply: '답장 보내기',
    sent: '보냈어요.',
    piiHint: '고객 전화번호·출입 비밀번호 같은 개인정보는 쓰지 마세요.',
    closed: '처리가 끝난 도움요청이라 대화가 닫혔어요. 다시 처리하면 이어서 쓸 수 있어요.',
    pollFailed: '새 메시지를 확인하지 못했어요 — 아래는 마지막으로 받은 대화예요.',
    readOnly: '보기만 할 수 있어요. 라이더 답장은 지원센터(RIDER_OPS)·관리자가 해요.',
    adminTeamNote: '관리자 팀으로 넘긴 접수 건이면 답장은 관리자만 할 수 있어요(서버가 판단해요).',
    mask: '가리기',
    maskReason: '가리는 사유(2~500자)',
    maskedDone: '가렸어요. 라이더에게도 가려 보여요.',
    maskedLine: (by: string, reason: string) => `관리자가 가린 메시지 — ${by} · ${reason}`,
    cancel: '취소',
  },

  names: {
    helpCategory: {
      CUSTOMER_UNREACHABLE: '고객 연락 안 됨',
      ADDRESS_ISSUE: '주소 문제',
      GOODS_ISSUE: '상품 문제',
      PHOTO_UPLOAD_FAILED: '사진 올리기 실패',
      ACCIDENT: '사고',
      APP_ERROR: '앱 오류',
      STORE_WAITING: '점포 대기',
      STATUS_CORRECTION: '상태 정정',
      OTHER: '기타',
      DELIVERY_FAILURE: '전달 실패',
    } as Readonly<Record<string, string>>,
    helpState: { OPEN: '접수됨', IN_PROGRESS: '처리 중', RESOLVED: '처리함' } as Readonly<Record<string, string>>,
  },

  /** 이 메뉴에서만 나오는 거절 code(문구는 FailureAlert 밖에서 덧붙인다) */
  problem: {
    HELP_REQUEST_CLOSED: '처리가 끝난 도움요청이라 답장할 수 없어요.',
    HELP_REQUEST_HAS_CASE: '접수 건이 붙은 도움요청이라 여기서 닫을 수 없어요. 접수 건에서 처리해 주세요.',
  } as Readonly<Record<string, string>>,
} as const;
