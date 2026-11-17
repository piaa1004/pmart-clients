// ⚠ 화면 개발·시험용 목 — 수행료·정산(execution `/rider-earnings*`·`/surcharge-requests*`). 실제 서버 동작이 아니다.
// 흉내: 조정 대기 = 산정 불가·조정 전(오래된 것부터), 조정 = 라이더 귀책 미지급(ADJUSTED)·그 밖 수락 당시 금액 확정(CONFIRMED, 수락 금액 모르면 409 FEE_UNKNOWN,
// 한 번만 — 409 NOT_ADJUSTABLE), 추가 배달료 = REQUESTED 만 처리(409 NOT_DECIDABLE), 반려는 메모 필수, 승인은 그 수행료 보상 칸에 금액을 더한다.
// 조치는 RIDER_OPS·OPERATOR_ADMIN 만(CS_AGENT 403), 보기는 CS_AGENT 도. 금액·합계·지급일은 목이 정한 값 — 화면은 받은 그대로 보인다.
// 상태는 테스트마다 resetDb() 뒤 처음 부를 때 씨앗으로 되돌린다(db.idempotent 가 새 Map 이면 다시 만든다).
import { http, HttpResponse, type HttpHandler } from 'msw';

import type { components } from '../api/generated/delivery-execution';
import { API_BASE } from '../api/client';
import { db } from './db';
import { idempotent, operator, problem, unauthorized } from './support';

type Earning = components['schemas']['Earning'];
type SurchargeRequest = components['schemas']['SurchargeRequest'];

const seedEarnings = (): Earning[] => [
  {
    earningId: 'ERN-1',
    riderId: 'RD-7',
    deliveryId: 'DLV-1',
    calculable: false,
    note: '전달 실패 확정(연락 안 됨 외 사유) — 지원센터 조정 필요',
    settlementState: 'ESTIMATED',
    recordedAt: '2026-11-16T01:10:00.000Z',
  },
  {
    earningId: 'ERN-2',
    riderId: 'RD-8',
    deliveryId: 'DLV-9',
    calculable: false,
    note: '수락 금액 모름',
    settlementState: 'ESTIMATED',
    recordedAt: '2026-11-17T03:00:00.000Z',
  },
  {
    earningId: 'ERN-3',
    riderId: 'RD-7',
    deliveryId: 'DLV-3',
    calculable: true,
    baseFee: 3500,
    surcharge: 500,
    compensation: 0,
    deduction: 0,
    total: 4000,
    settlementState: 'CONFIRMED',
    payoutDate: '2026-11-19',
    recordedAt: '2026-11-14T05:30:00.000Z',
  },
  {
    earningId: 'ERN-4',
    riderId: 'RD-7',
    deliveryId: 'DLV-8',
    calculable: true,
    baseFee: 4200,
    total: 4200,
    settlementState: 'PAID',
    payoutDate: '2026-11-12',
    recordedAt: '2026-11-07T05:30:00.000Z',
  },
];

/** 목 전용: 수락 당시 금액(서버가 수락 때 일반 표로 매긴 값). ERN-2 는 모름 → FEE_UNKNOWN */
const acceptedFee: Readonly<Record<string, number>> = { 'ERN-1': 3800 };

const seedSurcharges = (): SurchargeRequest[] => [
  {
    requestId: 'SR-1',
    riderId: 'RD-7',
    deliveryId: 'DLV-3',
    reason: 'ELEVATOR_OUT_OF_ORDER',
    floor: 12,
    amount: 2000,
    evidenceRefs: ['PH-1', 'PH-2'],
    state: 'REQUESTED',
    requestedAt: '2026-11-14T05:40:00.000Z',
  },
  {
    requestId: 'SR-2',
    riderId: 'RD-8',
    deliveryId: 'DLV-3',
    reason: 'ELEVATOR_OUT_OF_ORDER',
    floor: 7,
    amount: 1000,
    evidenceRefs: ['PH-3'],
    state: 'APPROVED',
    requestedAt: '2026-11-13T05:40:00.000Z',
    decidedAt: '2026-11-13T06:00:00.000Z',
    decidedBy: 'OP-rops-1',
  },
];

/** 수행료 한 건 ↔ 추가 배달료(목 연결) */
const surchargeEarning: Readonly<Record<string, string>> = { 'SR-1': 'ERN-3', 'SR-2': 'ERN-3' };

interface State {
  readonly earnings: Earning[];
  readonly surcharges: SurchargeRequest[];
}
let seededFor: object | null = null;
let current: State | null = null;
function state(): State {
  if (!current || seededFor !== db.idempotent) {
    current = { earnings: seedEarnings(), surcharges: seedSurcharges() };
    seededFor = db.idempotent;
  }
  return current;
}

const VIEW = ['RIDER_OPS', 'OPERATOR_ADMIN', 'CS_AGENT'];
const ACT = ['RIDER_OPS', 'OPERATOR_ADMIN'];
const has = (roles: readonly string[], allowed: readonly string[]) => roles.some((r) => allowed.includes(r));

function page<T>(rows: readonly T[], q: URLSearchParams) {
  const size = Number(q.get('size') ?? '20') || 20;
  const skip = Number(q.get('cursor') ?? '0') || 0;
  return { items: rows.slice(skip, skip + size), page: { nextCursor: skip + size < rows.length ? String(skip + size) : null, size } };
}

const seoulDate = (iso: string) => new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 10);
/** 목 지급 예정일(서버는 조정한 날 + 3영업일) — 고정값 */
const MOCK_PAYOUT = '2026-11-20';

export const earningsHandlers: HttpHandler[] = [
  http.get(`${API_BASE}/rider-earnings/adjustment-queue`, ({ request }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    if (!has(who.roles, VIEW)) return problem(403, 'FORBIDDEN');
    const q = new URL(request.url).searchParams;
    const rows = state()
      .earnings.filter((e) => e.calculable === false && e.settlementState !== 'ADJUSTED' && !e.adjustmentRef)
      .filter((e) => !q.get('riderId') || e.riderId === q.get('riderId'))
      .sort((a, b) => (a.recordedAt ?? '').localeCompare(b.recordedAt ?? ''));
    return HttpResponse.json(page(rows, q));
  }),

  http.post(`${API_BASE}/rider-earnings/:earningId/adjustments`, async ({ request, params }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    const body = (await request.clone().json()) as { fault?: string; reason?: string };
    return idempotent(request, () => {
      if (!has(who.roles, ACT)) return problem(403, 'FORBIDDEN');
      const e = state().earnings.find((x) => x.earningId === params['earningId']);
      if (!e) return problem(404, 'NOT_FOUND');
      const reason = (body.reason ?? '').trim();
      if (!['RIDER', 'CUSTOMER', 'STORE', 'PMART'].includes(body.fault ?? '') || reason.length < 2 || reason.length > 300) {
        return problem(400, 'VALIDATION_FAILED', [{ field: body.fault ? 'reason' : 'fault', reason: 'INVALID_FORMAT' }]);
      }
      if (e.calculable !== false || e.adjustmentRef) return problem(409, 'NOT_ADJUSTABLE');
      const fault = body.fault as components['schemas']['EarningFault'];
      const adjustmentId = `ADJ-${e.earningId ?? ''}`;
      if (fault === 'RIDER') {
        Object.assign(e, { settlementState: 'ADJUSTED', total: 0, adjustmentRef: adjustmentId, note: '조정 — 미지급' });
      } else {
        const fee = e.earningId ? acceptedFee[e.earningId] : undefined;
        if (fee === undefined) return problem(409, 'FEE_UNKNOWN');
        Object.assign(e, { settlementState: 'CONFIRMED', calculable: true, baseFee: fee, total: fee, payoutDate: MOCK_PAYOUT, adjustmentRef: adjustmentId, note: '조정 — 수락 당시 금액 지급' });
      }
      return { status: 200, body: { adjustmentId, decision: fault === 'RIDER' ? 'NO_PAY' : 'PAY', fault, earning: e } };
    });
  }),

  http.get(`${API_BASE}/rider-earnings`, ({ request }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    if (!has(who.roles, VIEW)) return problem(403, 'FORBIDDEN');
    const q = new URL(request.url).searchParams;
    const riderId = q.get('riderId');
    if (!riderId) return problem(400, 'VALIDATION_FAILED', [{ field: 'riderId', reason: 'REQUIRED' }]);
    const from = q.get('from');
    const to = q.get('to');
    const rows = state()
      .earnings.filter((e) => e.riderId === riderId)
      .filter((e) => !q.get('settlementState') || e.settlementState === q.get('settlementState'))
      .filter((e) => !from || seoulDate(e.recordedAt ?? '') >= from)
      .filter((e) => !to || seoulDate(e.recordedAt ?? '') <= to)
      .sort((a, b) => (b.recordedAt ?? '').localeCompare(a.recordedAt ?? ''));
    // 목 합계(서버 흉내 — 산정 가능한 것만)
    const sum = (states: readonly string[]) => rows.filter((e) => e.calculable !== false && states.includes(e.settlementState ?? '')).reduce((acc, e) => acc + (e.total ?? 0), 0);
    return HttpResponse.json({ ...page(rows, q), totals: { estimated: sum(['ESTIMATED', 'PENDING_CONFIRMATION']), confirmed: sum(['CONFIRMED', 'PAYING']), paid: sum(['PAID']) } });
  }),

  http.get(`${API_BASE}/surcharge-requests`, ({ request }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    if (!has(who.roles, VIEW)) return problem(403, 'FORBIDDEN');
    const q = new URL(request.url).searchParams;
    const rows = state()
      .surcharges.filter((s) => !q.get('state') || s.state === q.get('state'))
      .filter((s) => !q.get('riderId') || s.riderId === q.get('riderId'))
      .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
    return HttpResponse.json(page(rows, q));
  }),

  http.post(`${API_BASE}/surcharge-requests/:requestId/decisions`, async ({ request, params }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    const body = (await request.clone().json()) as { decision?: string; note?: string };
    return idempotent(request, () => {
      if (!has(who.roles, ACT)) return problem(403, 'FORBIDDEN');
      const s = state().surcharges.find((x) => x.requestId === params['requestId']);
      if (!s) return problem(404, 'NOT_FOUND');
      const note = (body.note ?? '').trim();
      if ((body.decision !== 'APPROVE' && body.decision !== 'REJECT') || (body.decision === 'REJECT' && !note) || note.length > 300) {
        return problem(400, 'VALIDATION_FAILED', [{ field: body.decision === 'REJECT' ? 'note' : 'decision', reason: 'REQUIRED' }]);
      }
      if (s.state !== 'REQUESTED') return problem(409, 'NOT_DECIDABLE');
      const e = state().earnings.find((x) => x.earningId === surchargeEarning[s.requestId]);
      if (e && (e.settlementState === 'PAYING' || e.settlementState === 'PAID')) return problem(409, 'EARNING_NOT_OPEN');
      s.state = body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      s.decidedAt = new Date().toISOString();
      s.decidedBy = who.subject;
      s.decisionNote = note || null;
      if (e && s.state === 'APPROVED') Object.assign(e, { compensation: (e.compensation ?? 0) + s.amount, total: (e.total ?? 0) + s.amount });
      return { status: 200, body: s };
    });
  }),
];
