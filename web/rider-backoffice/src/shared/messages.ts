// 화면 문구(1차 한국어). 컴포넌트에 문구를 흩어 쓰지 않는다. 공통 문구는 @pmart/web-ui.
import { employeeLoginMessages, uiMessages } from '@pmart/web-ui';

export const messages = {
  appTitle: 'PMart 라이더',
  goHome: 'PMart 라이더 백오피스 홈으로',
  mockBadge: '목 데이터',
  ...uiMessages,

  nav: {
    session: '내 세션',
    login: '로그인',
  },

  /** 메뉴 묶음·하위 메뉴(PC 5 — 2026-11-17 라이더 운영) */
  groups: {
    riders: '라이더 운영',
    deliveries: '배송·배차',
    control: '관제',
    support: '지원센터',
    settlement: '정산',
  },
  menus: {
    dashboard: '라이더 대시보드',
    signups: '가입 승인',
    riders: '라이더 목록',
    restrictionReviews: '제한 검토',
    deliveries: '배송·배차 현황',
    riderMap: '위치 모니터링',
    helpRequests: '도움요청',
    cases: '접수 건',
    earnings: '수행료·정산',
  },

  header: {
    roles: '역할',
    mySession: '내 세션',
  },

  /** RIDER_OPS·OPERATOR_ADMIN 이 아닌 역할 — 막지 않고 안내만(판정은 서버, API 마다 403) */
  noRiderRole: '라이더 운영(RIDER_OPS) 권한이 없어요. 서버가 허락하지 않는 화면은 "권한이 없습니다"로 보여요.',

  preparing: {
    title: '화면 준비 중',
    body: '이 메뉴의 화면은 아직 만들지 않았어요.',
    apiMissing: '서버 API 가 아직 없는 기능',
    apiReady: '서버 API 가 있는 기능(다음 차례에 화면을 만들어요)',
  },

  none: '—',
  unavailableSources: '불러오지 못한 곳',

  // 공통(shared/ops·SourceStamps — 기본 백오피스에서 옮겨 온 부품이 쓴다)
  masked: {
    reveal: '보기',
    hide: '가리기',
    note: '응대에 필요할 때만 열어 주세요. 화면 밖으로 옮기지 마세요.',
  },
  notInContract: {
    title: '서버 API 준비 전이에요',
    body: (br: string) => `이 화면이 쓸 서버 API 가 아직 배포되지 않았어요(${br}). 서버가 준비되면 연결돼요.`,
    mockNote: (br: string) => `목 데이터(서버 배포 전 — ${br}). 실제 서버 모양과 다를 수 있어요.`,
  },
  sources: '원천',
  freshness: { CURRENT: '최신', STALE: '지연', UNAVAILABLE: '확인 불가' } as const,
  confidence: { DIRECT: '정본', COPY: '사본', UNKNOWN: '불명' } as const,
  notSet: '미설정',
  save: '저장',
  submit: '제출',
  search: '조회',
  more: '더 보기',
  close: '닫기',
  reasonLabel: '사유',
  reasonRequired: '사유를 입력해 주세요',

  /** 이름표(서버 값 → 화면 말). 없는 값은 그대로 보인다. */
  names: {
    executionState: {
      UNASSIGNED: '미배정',
      ASSIGNED: '배정',
      ARRIVED_AT_STORE: '점포 도착',
      PICKED_UP: '픽업',
      ARRIVED_AT_CUSTOMER: '고객 도착',
      FAILURE_REPORTED: '전달 실패 등록',
      COMPLETED: '전달 완료',
      FAILED: '전달 실패 확정',
      SUSPENDED: '중지',
      RETURN_IN_PROGRESS: '회수 중',
      RETURN_PICKED_UP: '회수 픽업',
      RETURNED_TO_STORE: '점포 반납',
      CANCELLED: '취소',
    } as Readonly<Record<string, string>>,
    dispatchState: {
      CREATED: '생성',
      DISPATCHING: '배차 중',
      ASSIGNED: '배정',
      PICKED_UP: '픽업',
      CANCELLED_BEFORE_PICKUP: '픽업 전 취소',
      DISPATCH_FAILED: '배차 실패',
      CLOSED: '종료',
      BLOCKED: '막힘',
    } as Readonly<Record<string, string>>,
    deliveryType: { FORWARD: '배송', RESHIPMENT: '재배송', RETURN: '회수' } as Readonly<Record<string, string>>,
    purpose: {
      DELIVERY: '배송',
      CLAIM_RETURN: '반품 회수',
      MISDELIVERY_RECOVERY: '오배송 회수',
      MISDELIVERY_RESHIPMENT: '오배송 재발송',
      MISDELIVERY_REDELIVERY: '다시 배송',
      FAILED_DELIVERY_RETURN: '전달 실패 반납',
    } as Readonly<Record<string, string>>,
    actor: { RIDER: '라이더', SYSTEM_EVENT: '시스템', OPERATOR: '운영자' } as Readonly<Record<string, string>>,
    failureReason: {
      CUSTOMER_ABSENT: '고객 부재',
      ADDRESS_ERROR: '주소 오류',
      UNREACHABLE: '연락 안 됨',
      REFUSED: '수령 거부',
      DAMAGED: '상품 파손',
      RIDER_INCIDENT: '라이더 사고',
      OTHER: '기타',
    } as Readonly<Record<string, string>>,
    decision: { CONFIRM: '확정', REJECT: '반려' } as Readonly<Record<string, string>>,
    custody: { RIDER: '라이더가 가짐', STORE: '매장에 있음' } as Readonly<Record<string, string>>,
    caseKind: {
      RIDER_HELP: '라이더 도움요청',
      DELIVERY_INCIDENT: '배송 사고',
      RIDER_LOCATION_STALE: '라이더 위치 끊김',
      MISDELIVERY: '오배송',
      DISPATCH_FAILED: '배차 실패',
      RETURN_RECOVERY_FAILED: '반품 회수 실패',
    } as Readonly<Record<string, string>>,
    caseState: {
      OPEN: '접수됨',
      ASSIGNED: '맡음',
      ACTION_PENDING: '조치 대기',
      MONITORING: '지켜보는 중',
      RESOLUTION_REVIEW: '결과 검토',
      CLOSED: '처리 끝남',
      REOPENED: '다시 처리 중',
    } as Readonly<Record<string, string>>,
    caseAction: { OPENED: '접수', RECURRED: '재발', ASSIGNED: '맡음', CLOSED: '처리 끝냄', REOPENED: '다시 처리', TRANSFERRED: '넘김' } as Readonly<Record<string, string>>,
    resolution: { RESOLVED: '해결', NOT_REPRODUCIBLE: '재현 안 됨', DUPLICATE: '중복', NO_ACTION_REQUIRED: '조치 필요 없음', ESCALATED_EXTERNAL: '외부로 넘김' } as Readonly<Record<string, string>>,
    refType: { deliveryId: '배송', orderId: '주문', riderId: '라이더' } as Readonly<Record<string, string>>,
  },

  /** 접수 건(case — RIDER_OPS 는 배송 쪽 사건만, 서버가 거른다) */
  cases: {
    title: '접수 건',
    intro: '배송 쪽 접수 건(도움요청·배차 실패·위치 끊김·오배송·배송 사고)이에요. 보이는 범위는 서버가 정해요(라이더 운영은 배송 쪽만).',
    tabOpen: '처리 중',
    tabClosed: '처리 끝남',
    kind: '종류',
    allKinds: '모든 종류',
    overdueOnly: '기한 넘긴 것만',
    unassignedOnly: '아무도 안 맡은 것만',
    emptyOpen: '처리 중인 접수 건이 없어요.',
    emptyClosed: '처리 끝난 접수 건이 없어요.',
    col: { priority: '긴급도', kind: '종류', summary: '내용', refs: '관련', sla: '처리 기한', state: '상태', assignee: '담당', openedAt: '접수' },
    overdue: '기한 넘김',
    unassigned: '아직 아무도 안 맡음',
    next: '다음',
    first: '처음으로',
    back: '접수 건 목록',
    detailTitle: (id: string) => `접수 건 ${id}`,
    closure: '처리 결과',
    history: '이력',
    viewOnlyNote: '지금은 보기만 할 수 있어요. 맡기·처리 끝내기는 다음 차례에 붙여요.',
  },

  /** 배송 찾기(execution 직원용 찾기 + 배차 조회) — 개인정보 없음 */
  login: {
    title: '라이더 백오피스 로그인',
    mockAccounts: '목 계정으로 로그인(목 모드에는 Keycloak 이 없어요)',
  },
  employeeLogin: employeeLoginMessages,

  session: {
    title: '내 세션',
    signOut: '로그아웃',
    current: '서버 세션',
    sessionId: '세션 ID',
    subject: '운영자 ID',
    roles: '역할',
    centers: '센터',
    ssoNote: '로그아웃하면 같은 브라우저의 다른 백오피스도 다음에 비밀번호를 다시 물어요(직원 계정 로그인을 함께 써요).',
  },

  /** Problem code → 문구. 분기는 code 로만 한다. 없는 code 는 일반 문구 + code 표시. */
  problem: {
    FORBIDDEN: '권한이 없습니다.',
    VALIDATION_FAILED: '입력값을 확인해 주세요.',
    NOT_FOUND: '찾지 못했어요.',
    INVALID_STATE: '지금 상태에서는 할 수 없는 요청이에요. 새로 불러온 뒤 확인해 주세요.',
    VERSION_CONFLICT: '다른 사람이 먼저 바꿨어요. 새로 고침한 뒤 다시 해 주세요.',
    IDEMPOTENCY_CONFLICT: '같은 요청 번호로 다른 내용이 이미 처리됐어요. 새로 시작해 주세요.',
    RATE_LIMITED: '요청이 많아요. 잠시 후 다시 해 주세요.',
    INTERNAL_ERROR: '서버에서 처리하지 못했어요(서버 오류). 아래 문의 번호를 백엔드에 알려 주세요.',
    TOKEN_INVALID: '세션이 끝났어요. 다시 로그인해 주세요.',
    TOKEN_REUSED: '세션이 끝났어요. 다시 로그인해 주세요.',
    DEPENDENCY_UNAVAILABLE: '다른 서비스 응답을 받지 못해 처리하지 않았어요. 잠시 후 다시 해 주세요.',
  } as Readonly<Record<string, string>>,

  /** 검증 사유 code → 문구(없는 code 는 code 그대로) */
  reason: {
    REQUIRED: '필요한 값이 없어요',
    INVALID_FORMAT: '형식이 맞지 않아요',
    NOT_ALLOWED: '넣을 수 없는 값이에요',
  } as Readonly<Record<string, string>>,
} as const;
