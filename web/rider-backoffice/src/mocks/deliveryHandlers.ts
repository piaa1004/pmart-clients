// ⚠ 화면 개발·시험용 목 — 배송 찾기(execution GET /deliveries·/deliveries/{id}), 전달 실패 확정·반려(failure-decisions),
// 운영자 상태 정정(status-corrections), 배차 조회·취소(dispatch …/dispatch·assignment-cancellations), 도착 예정(tracking …/eta).
// 실제 서버 동작이 아니다. 흉내: 주문 ID·주문번호·라이더 완전 일치, 상태·종류 거르기, NEWEST/OLDEST, size 를 넘으면 nextCursor(건너뛸 수),
// 같은 Idempotency-Key = 저장된 응답 재생, X-Expected-Version 이 다르면 409 VERSION_CONFLICT.
// 목 전용: DLV-4 는 배차 조회가 404(배차 기록 없음 — 수행만 있는 배송). 배차 취소는 202 접수 → 짝 조회 첫 번은 PENDING, 그다음 결과.
// 상태는 테스트마다 resetDb() 뒤 처음 부를 때 씨앗으로 되돌린다(db.idempotent 가 새 Map 이면 다시 만든다).
import { http, HttpResponse } from 'msw';

import type { components as DispatchC } from '../api/generated/delivery-dispatch';
import type { components as ExecC } from '../api/generated/delivery-execution';
import type { components as TrackC } from '../api/generated/delivery-tracking';
import { API_BASE } from '../api/client';
import { db } from './db';
import { expectedVersion, idempotent, keyOf, operator, problem, unauthorized } from './support';

type Execution = ExecC['schemas']['DeliveryExecution'];
type ExecutionState = ExecC['schemas']['ExecutionState'];
type Dispatch = DispatchC['schemas']['Delivery'];
type Eta = TrackC['schemas']['DeliveryEta'];

export const mockDeliveries: Execution[] = [
  {
    deliveryId: 'DLV-1',
    orderId: 'ORD-1',
    orderNumber: '48213075',
    type: 'FORWARD',
    purpose: 'DELIVERY',
    state: 'FAILURE_REPORTED',
    riderId: 'RD-7',
    mfcId: 'MFC-BSJ-01',
    mfcName: 'PMart 부산진구지점',
    assignedAt: '2026-11-17T00:40:00.000Z',
    failure: { reason: 'UNREACHABLE', reportedAt: '2026-11-17T01:00:00.000Z', goodsLocation: '라이더 보관', contactAttempts: 3 },
    orderSummary: { orderNumber: '48213075', items: [{ name: '그릭요거트 플레인 400g', qty: 3, lineAmount: 17940 }] },
    history: [
      { state: 'ASSIGNED', actor: 'SYSTEM_EVENT', occurredAt: '2026-11-17T00:40:00.000Z' },
      { state: 'PICKED_UP', actor: 'RIDER', occurredAt: '2026-11-17T00:50:00.000Z' },
      { state: 'FAILURE_REPORTED', actor: 'RIDER', occurredAt: '2026-11-17T01:00:00.000Z' },
    ],
    version: 4,
  },
  {
    deliveryId: 'DLV-2',
    orderId: 'ORD-2',
    type: 'FORWARD',
    purpose: 'DELIVERY',
    state: 'UNASSIGNED',
    mfcId: 'MFC-BSJ-01',
    history: [],
    version: 1,
  },
  {
    deliveryId: 'DLV-3',
    orderId: 'ORD-3',
    orderNumber: '30217788',
    type: 'FORWARD',
    purpose: 'DELIVERY',
    state: 'COMPLETED',
    riderId: 'RD-8',
    mfcId: 'MFC-BSJ-01',
    assignedAt: '2026-11-16T05:00:00.000Z',
    completedAt: '2026-11-16T05:30:00.000Z',
    version: 6,
  },
  {
    deliveryId: 'DLV-4',
    orderId: 'ORD-1',
    type: 'RETURN',
    purpose: 'FAILED_DELIVERY_RETURN',
    state: 'ASSIGNED',
    riderId: 'RD-7',
    mfcId: 'MFC-BSJ-01',
    version: 1,
  },
  {
    deliveryId: 'DLV-5',
    orderId: 'ORD-5',
    orderNumber: '55501234',
    type: 'FORWARD',
    purpose: 'DELIVERY',
    state: 'ASSIGNED',
    riderId: 'RD-9',
    mfcId: 'MFC-BSJ-01',
    mfcName: 'PMart 부산진구지점',
    assignedAt: '2026-11-17T02:10:00.000Z',
    history: [{ state: 'ASSIGNED', actor: 'SYSTEM_EVENT', occurredAt: '2026-11-17T02:10:00.000Z' }],
    version: 2,
  },
];

const created = (d: Execution) => d.assignedAt ?? '2026-11-17T00:00:00.000Z';

const summary = (d: Execution): ExecC['schemas']['StaffDeliverySummary'] => ({
  deliveryId: d.deliveryId ?? '',
  orderId: d.orderId ?? null,
  ...(d.type ? { type: d.type } : {}),
  state: d.state ?? 'UNASSIGNED',
  riderId: d.riderId ?? null,
  mfcId: d.mfcId ?? null,
  createdAt: created(d),
  assignedAt: d.assignedAt ?? null,
  completedAt: d.completedAt ?? null,
  version: d.version ?? 0,
});

const PICKED: readonly ExecutionState[] = ['PICKED_UP', 'ARRIVED_AT_CUSTOMER', 'FAILURE_REPORTED'];

const dispatchOf = (d: Execution): Dispatch => {
  const picked = PICKED.includes(d.state ?? 'UNASSIGNED');
  const state: Dispatch['state'] =
    d.state === 'UNASSIGNED' ? 'DISPATCH_FAILED' : d.state === 'COMPLETED' || d.state === 'FAILED' ? 'CLOSED' : picked ? 'PICKED_UP' : 'ASSIGNED';
  return {
    deliveryId: d.deliveryId ?? '',
    orderId: d.orderId ?? '',
    mfcId: d.mfcId ?? '',
    state,
    ...(d.riderId
      ? {
          assignment: {
            riderId: d.riderId,
            state: picked ? 'PICKED_UP' : state === 'CLOSED' ? 'COMPLETED' : 'ASSIGNED',
            ...(d.assignedAt ? { assignedAt: d.assignedAt } : {}),
            ...(picked ? { pickedUpAt: '2026-11-17T00:50:00.000Z' } : {}),
            vehicleType: 'MOTORCYCLE',
          },
        }
      : {}),
    attempts:
      d.state === 'UNASSIGNED'
        ? [1, 2, 3].map((i) => ({ attemptId: `ATT-${d.deliveryId}-${i}`, trigger: i === 1 ? 'AUTO' : 'RETRY', state: 'FAILED', failureReason: 'NO_RIDER', retryCount: i - 1, offers: [] }))
        : [
            {
              attemptId: `ATT-${d.deliveryId}-1`,
              trigger: 'AUTO',
              state: 'ASSIGNED',
              currentRadiusKm: 3,
              retryCount: 0,
              ...(d.assignedAt ? { startedAt: d.assignedAt } : {}),
              offers: [
                { offerId: `OF-${d.deliveryId}-1`, riderId: 'RD-2', state: 'REJECTED', ...(d.assignedAt ? { sentAt: d.assignedAt } : {}) },
                ...(d.riderId ? [{ offerId: `OF-${d.deliveryId}-2`, riderId: d.riderId, state: 'ACCEPTED' as const, ...(d.assignedAt ? { sentAt: d.assignedAt } : {}) }] : []),
              ],
            },
          ],
    arrivalWindow: { date: '2026-11-17', start: '10:00', end: '11:00' },
    version: 1,
  };
};

const STAGE: Partial<Record<ExecutionState, Eta['stage']>> = {
  UNASSIGNED: 'UNASSIGNED',
  ASSIGNED: 'TO_STORE',
  ARRIVED_AT_STORE: 'AT_STORE',
  PICKED_UP: 'TO_CUSTOMER',
  ARRIVED_AT_CUSTOMER: 'AT_CUSTOMER',
  FAILURE_REPORTED: 'AT_CUSTOMER',
};

const etaOf = (d: Execution): Eta => {
  const stage = STAGE[d.state ?? 'UNASSIGNED'] ?? 'DONE';
  const asOf = { asOf: '2026-11-17T02:20:00.000Z', freshness: 'CURRENT' as const };
  if (stage === 'DONE') {
    return { deliveryId: d.deliveryId ?? '', stage, outcome: d.state === 'COMPLETED' ? 'COMPLETED' : d.state === 'CANCELLED' ? 'CANCELLED' : 'FAILED', dropEta: { status: 'FINAL' }, asOf };
  }
  if (stage === 'UNASSIGNED') return { deliveryId: d.deliveryId ?? '', stage, pickupEta: { status: 'ETA_PENDING' }, dropEta: { status: 'ETA_PENDING' }, riderLocation: null, asOf };
  const toStore = stage === 'TO_STORE' || stage === 'AT_STORE';
  return {
    deliveryId: d.deliveryId ?? '',
    stage,
    pickupEta: toStore ? { status: 'AVAILABLE', etaAt: '2026-11-17T02:30:00.000Z', remainingSeconds: 600, remainingDistanceM: 2100 } : { status: 'FINAL' },
    dropEta: { status: 'AVAILABLE', etaAt: '2026-11-17T02:55:00.000Z', remainingSeconds: 2100, remainingDistanceM: 5400, ...(toStore ? {} : { delayedBySeconds: 300 }) },
    riderLocation: { lat: 35.16, lng: 129.05, recordedAt: '2026-11-17T02:19:30.000Z', staleSeconds: 30 },
    riderLocationQuality: 'GOOD',
    arrivalWindow: { date: '2026-11-17', start: '10:00', end: '11:00' },
    asOf,
  };
};

// ── 테스트마다 되돌리는 목 상태 ──
interface State {
  readonly deliveries: Execution[];
  readonly dispatch: Map<string, Dispatch>;
  readonly cancellations: Map<string, { deliveryId: string; polls: number; reassign: boolean }>;
}
let seededFor: object | null = null;
let current: State | null = null;
function state(): State {
  if (!current || seededFor !== db.idempotent) {
    const deliveries = structuredClone(mockDeliveries);
    current = { deliveries, dispatch: new Map(deliveries.map((d) => [d.deliveryId ?? '', dispatchOf(d)])), cancellations: new Map() };
    seededFor = db.idempotent;
  }
  return current;
}
const find = (id: unknown) => state().deliveries.find((x) => x.deliveryId === id);
const now = () => new Date().toISOString();
const applied = (key: string, version: number) => ({ status: 200, body: { status: 'APPLIED', requestId: key, version, occurredAt: now() } });

type DecisionBody = { decision?: string; custody?: 'RIDER' | 'STORE'; returnBy?: string; note?: string; reason?: string };
type CorrectionBody = { targetState?: ExecutionState; reason?: string };
type CancelBody = { reason?: string; requestedBy?: string; reassign?: boolean; approvalRef?: string; reasonDetail?: string };

/** 계약 status-corrections 설명의 바꿀 수 있는 쌍 */
const CORRECTABLE: Partial<Record<ExecutionState, ExecutionState>> = {
  ASSIGNED: 'ARRIVED_AT_STORE',
  ARRIVED_AT_STORE: 'ASSIGNED',
  PICKED_UP: 'ARRIVED_AT_CUSTOMER',
  ARRIVED_AT_CUSTOMER: 'PICKED_UP',
};

const isRiderOps = (roles: readonly string[]) => roles.includes('RIDER_OPS') || roles.includes('OPERATOR_ADMIN');

export const deliveryHandlers = [
  http.get(`${API_BASE}/deliveries`, ({ request }) => {
    if (!operator(request)) return unauthorized();
    const q = new URL(request.url).searchParams;
    const orderNumber = q.get('orderNumber');
    if (orderNumber !== null && !/^\d{8}$/.test(orderNumber)) return problem(400, 'VALIDATION_FAILED', [{ field: 'orderNumber', reason: 'INVALID_FORMAT' }]);
    const size = Number(q.get('size') ?? '20') || 20;
    const skip = Number(q.get('cursor') ?? '0') || 0;
    const rows = state()
      .deliveries.filter((d) => !q.get('orderId') || d.orderId === q.get('orderId'))
      // 주문번호는 배정 때 실린 값 — 배정 전 배송은 없다(계약)
      .filter((d) => !orderNumber || (d.orderNumber === orderNumber && d.state !== 'UNASSIGNED'))
      .filter((d) => !q.get('riderId') || d.riderId === q.get('riderId'))
      .filter((d) => !q.get('state') || d.state === q.get('state'))
      .filter((d) => !q.get('type') || d.type === q.get('type'))
      .sort((a, b) => (q.get('sort') === 'OLDEST' ? 1 : -1) * created(a).localeCompare(created(b)));
    const items = rows.slice(skip, skip + size).map(summary);
    const nextCursor = skip + size < rows.length ? String(skip + size) : null;
    return HttpResponse.json({ items, page: { nextCursor, size } });
  }),

  http.post(`${API_BASE}/deliveries/:deliveryId/failure-decisions`, async ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    const body = (await request.clone().json()) as DecisionBody;
    return idempotent(request, () => {
      const d = find(params['deliveryId']);
      if (!d) return problem(404, 'NOT_FOUND');
      const v = expectedVersion(request);
      if (v !== undefined && v !== d.version) return problem(409, 'VERSION_CONFLICT');
      if (d.state !== 'FAILURE_REPORTED' || !d.failure) return problem(409, 'INVALID_STATE');
      if (body.decision !== 'CONFIRM' && body.decision !== 'REJECT') return problem(400, 'VALIDATION_FAILED', [{ field: 'decision', reason: 'REQUIRED' }]);
      const at = now();
      if (body.decision === 'CONFIRM') {
        const custody = body.custody ?? 'RIDER';
        d.state = 'FAILED';
        d.failure = { ...d.failure, decision: 'CONFIRM', decidedAt: at, custody, returnDeliveryId: null };
        d.history = [...(d.history ?? []), { state: 'FAILED', actor: 'OPERATOR', occurredAt: at }];
      } else {
        const before = [...(d.history ?? [])].reverse().find((h) => h.state !== 'FAILURE_REPORTED')?.state ?? 'PICKED_UP';
        d.state = before;
        d.failure = { ...d.failure, decision: 'REJECT', decidedAt: at };
        d.history = [...(d.history ?? []), { state: before, actor: 'OPERATOR', occurredAt: at }];
      }
      d.version = (d.version ?? 0) + 1;
      return applied(keyOf(request), d.version);
    });
  }),

  http.post(`${API_BASE}/deliveries/:deliveryId/status-corrections`, async ({ request, params }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    const body = (await request.clone().json()) as CorrectionBody;
    return idempotent(request, () => {
      if (!isRiderOps(who.roles)) return problem(403, 'FORBIDDEN');
      const d = find(params['deliveryId']);
      if (!d) return problem(404, 'NOT_FOUND');
      const reason = (body.reason ?? '').trim();
      if (reason.length < 2 || reason.length > 500) return problem(400, 'VALIDATION_FAILED', [{ field: 'reason', reason: 'INVALID_FORMAT' }]);
      const v = expectedVersion(request);
      if (v !== undefined && v !== d.version) return problem(409, 'VERSION_CONFLICT');
      const target = d.type === 'RETURN' || !d.state ? undefined : CORRECTABLE[d.state];
      if (!target || target !== body.targetState) return problem(422, 'CORRECTION_NOT_ALLOWED');
      const at = now();
      d.state = target;
      d.history = [...(d.history ?? []), { state: target, actor: 'OPERATOR', occurredAt: at, sourceRef: keyOf(request) }];
      d.version = (d.version ?? 0) + 1;
      return applied(keyOf(request), d.version);
    });
  }),

  http.post(`${API_BASE}/deliveries/:deliveryId/assignment-cancellations`, async ({ request, params }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    const body = (await request.clone().json()) as CancelBody;
    return idempotent(request, () => {
      if (!isRiderOps(who.roles)) return problem(403, 'FORBIDDEN');
      const id = String(params['deliveryId']);
      const p = state().dispatch.get(id);
      const d = find(id);
      if (!p || !d || id === 'DLV-4') return problem(404, 'NOT_FOUND');
      const v = expectedVersion(request);
      if (v !== undefined && v !== p.version) return problem(409, 'VERSION_CONFLICT');
      if (body.reason === 'OPERATOR' && !body.approvalRef?.trim()) return problem(422, 'APPROVAL_REQUIRED');
      if (p.state === 'PICKED_UP') return problem(422, 'PICKED_UP_CASE_REQUIRED');
      if (p.state !== 'ASSIGNED') return problem(409, 'INVALID_STATE');
      const key = keyOf(request);
      state().cancellations.set(key, { deliveryId: id, polls: 0, reassign: body.reassign ?? true });
      return { status: 202, body: { status: 'ACCEPTED', requestId: key, nextAction: 'QUERY_RESULT' } };
    });
  }),

  http.get(`${API_BASE}/deliveries/:deliveryId/assignment-cancellations/:requestId`, ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    const c = state().cancellations.get(String(params['requestId']));
    if (!c || c.deliveryId !== params['deliveryId']) return problem(404, 'NOT_FOUND');
    c.polls += 1;
    if (c.polls === 1) return HttpResponse.json({ requestId: String(params['requestId']), state: 'PENDING' });
    const d = find(c.deliveryId);
    const p = state().dispatch.get(c.deliveryId);
    if (d && p && p.state === 'ASSIGNED') {
      // 반영: 배정 해제 + (다시 배차면) 배차 대기
      state().dispatch.set(c.deliveryId, { ...p, state: c.reassign ? 'DISPATCHING' : 'CANCELLED_BEFORE_PICKUP', assignment: { ...p.assignment, state: 'CANCELLED', cancelledAt: now() }, version: (p.version ?? 0) + 1 });
      delete d.riderId;
      d.state = c.reassign ? 'UNASSIGNED' : 'CANCELLED';
      d.version = (d.version ?? 0) + 1;
    }
    return HttpResponse.json({
      requestId: String(params['requestId']),
      state: 'CANCELLED_BEFORE_PICKUP',
      ...(c.reassign ? { reassignAttemptId: `ATT-${c.deliveryId}-R1` } : {}),
    });
  }),

  http.get(`${API_BASE}/deliveries/:deliveryId/dispatch`, ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    const id = String(params['deliveryId']);
    const p = state().dispatch.get(id);
    if (!p || id === 'DLV-4') return problem(404, 'NOT_FOUND');
    return HttpResponse.json(p);
  }),

  http.get(`${API_BASE}/deliveries/:deliveryId/eta`, ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    const d = find(params['deliveryId']);
    return d ? HttpResponse.json(etaOf(d)) : problem(404, 'NOT_FOUND');
  }),

  http.get(`${API_BASE}/deliveries/:deliveryId`, ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    const d = find(params['deliveryId']);
    return d ? HttpResponse.json(d) : problem(404, 'NOT_FOUND');
  }),
];
