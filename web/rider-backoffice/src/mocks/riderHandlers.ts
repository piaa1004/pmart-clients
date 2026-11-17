// ⚠ 화면 개발·시험용 목 — rider-service 직원용 경로(GET /riders·/riders/{id}, POST …/pii-reveals, GET·POST …/restrictions,
// GET /riders/restriction-reviews, POST …/{reviewId}/decisions). 실제 서버 동작이 아니다. 이름·전화는 지어낸 값.
// 흉내: 이름·전화 가림(목록·상세), 권한(찾기·상세·열람 OPERATOR_ADMIN·RIDER_OPS·CS_AGENT, 제한·검토 OPERATOR_ADMIN·RIDER_OPS — 그 밖 403),
// 없는 라이더 404 RIDER_NOT_FOUND, 낡은 X-Expected-Version 409 VERSION_CONFLICT, 같은 Idempotency-Key 재생,
// 가입 승인 상태(rider 0.9.0 — 지금은 늘 APPROVED·AUTO). 서버처럼 기한 지난 제한은 거르기에서 NORMAL 로 보지는 않는다(목 단순화).
import { http, HttpResponse, type HttpHandler } from 'msw';

import type { components } from '../api/generated/rider';
import { API_BASE } from '../api/client';
import { db } from './db';
import { expectedVersion, idempotent, operator, problem, unauthorized } from './support';

type Restriction = components['schemas']['AccountRestriction'];
type Detail = components['schemas']['StaffRiderDetail'];
type Summary = components['schemas']['StaffRiderSummary'];
type RestrictionRecord = components['schemas']['RiderRestrictionRecord'];
type RestrictionChange = components['schemas']['RiderRestrictionChange'];
type Review = components['schemas']['RestrictionReview'];
type PiiField = components['schemas']['RiderPiiField'];

interface MockRider extends Detail {
  readonly riderId: string;
  readonly name: string;
  readonly phone: string;
  stateChangedAt: string;
  version: number;
}

const VIEW_ROLES = ['OPERATOR_ADMIN', 'RIDER_OPS', 'CS_AGENT'];
const OPS_ROLES = ['OPERATOR_ADMIN', 'RIDER_OPS'];
/** `/riders/{riderId}` 와 겹치는 다른 고정 경로 — 다른 목 파일이 받게 넘긴다 */
const RESERVED = new Set(['stats', 'restriction-reviews', 'signups', 'me', 'bank-codes', 'account-checks', 'license-checks', 'phone-checks']);

const maskName = (n: string) => (n.length <= 1 ? '*' : `${n[0]}${'*'.repeat(Math.max(1, n.length - 2))}${n.length > 2 ? n[n.length - 1] : ''}`);
const maskPhone = (p: string) => `${p.slice(0, 3)}****${p.slice(-4)}`;

function seedRiders(): MockRider[] {
  const rider = (riderId: string, name: string, phone: string, extra: Partial<MockRider>): MockRider => ({
    riderId,
    name,
    phone,
    vehicleType: 'MOTORCYCLE',
    operating: { status: 'OFF_DUTY', newDispatchEnabled: false, activeDeliveryCount: 0 },
    deliveryAreas: [{ mfcId: 'MFC-BSN-01', zoneId: 'Z1' }],
    settings: { dispatchMode: 'NORMAL' },
    restriction: { state: 'NORMAL', reason: null, until: null },
    signupStatus: 'APPROVED',
    signupDecidedBy: 'AUTO',
    lastHeartbeatAt: null,
    joinedAt: '2026-11-01T00:00:00.000Z',
    stateChangedAt: '2026-11-01T00:00:00.000Z',
    version: 3,
    ...extra,
  });
  return [
    rider('RD-7', '김민수', '01012345678', {
      operating: { status: 'ON_DUTY', mfcId: 'MFC-BSN-01', newDispatchEnabled: true, activeDeliveryCount: 1 },
      lastHeartbeatAt: '2026-11-17T01:00:00.000Z',
      joinedAt: '2026-11-10T00:00:00.000Z',
      stateChangedAt: '2026-11-17T00:30:00.000Z',
    }),
    rider('RD-8', '이서연', '01098765432', {
      vehicleType: 'BICYCLE',
      operating: { status: 'ON_DUTY', mfcId: 'MFC-BSN-02', newDispatchEnabled: false, activeDeliveryCount: 0 },
      restriction: { state: 'DISPATCH_RESTRICTED', reason: '컴플레인 3건 확인', until: '2026-11-20T15:00:00.000Z' },
      joinedAt: '2026-11-12T00:00:00.000Z',
      stateChangedAt: '2026-11-16T00:00:00.000Z',
    }),
    rider('RD-9', '박지훈', '01055554444', {
      vehicleType: 'CAR',
      restriction: { state: 'SUSPENDED', reason: '사고 조사 중', until: null },
      joinedAt: '2026-11-14T00:00:00.000Z',
      stateChangedAt: '2026-11-15T00:00:00.000Z',
    }),
    rider('RD-10', '최유진', '01033332222', { vehicleType: 'WALK', joinedAt: '2026-11-16T00:00:00.000Z', stateChangedAt: '2026-11-16T00:00:00.000Z' }),
  ];
}

function seedHistory(): Map<string, RestrictionRecord[]> {
  return new Map([
    [
      'RD-8',
      [
        {
          riderId: 'RD-8',
          previous: 'NORMAL',
          restriction: 'DISPATCH_RESTRICTED',
          until: '2026-11-20T15:00:00.000Z',
          reason: '컴플레인 3건 확인',
          evidenceRefs: ['CASE-1'],
          changedBy: 'OP-rops-1',
          changedAt: '2026-11-16T00:00:00.000Z',
          version: 3,
        },
      ],
    ],
  ]);
}

function seedReviews(): Review[] {
  return [
    {
      reviewId: 'RV-1',
      riderId: 'RD-7',
      complaintType: 'REPORT',
      state: 'OPEN',
      openedAt: '2026-11-17T00:00:00.000Z',
      complaints: [
        { complaintId: 'CP-1', deliveryId: 'DLV-11', recordedAt: '2026-11-12T00:00:00.000Z' },
        { complaintId: 'CP-2', deliveryId: 'DLV-12', recordedAt: '2026-11-14T00:00:00.000Z' },
        { complaintId: 'CP-3', deliveryId: 'DLV-13', recordedAt: '2026-11-16T00:00:00.000Z' },
      ],
    },
    {
      reviewId: 'RV-0',
      riderId: 'RD-8',
      complaintType: 'MISDELIVERY',
      state: 'RESTRICTED',
      openedAt: '2026-11-10T00:00:00.000Z',
      decidedAt: '2026-11-16T00:00:00.000Z',
      decidedBy: 'OP-rops-1',
      note: '배차 제한 걸고 닫음',
      complaints: [{ complaintId: 'CP-0', deliveryId: 'DLV-10', recordedAt: '2026-11-09T00:00:00.000Z' }],
    },
  ];
}

/**
 * 목 상태. db.ts 의 resetDb()(테스트마다)가 db.idempotent 를 새 Map 으로 바꾸면 이 상태도 처음으로 되돌린다
 * (db.ts 는 다른 사람 영역이라 여기서 바꿈을 알아챈다).
 */
let state: { readonly marker: unknown; riders: MockRider[]; history: Map<string, RestrictionRecord[]>; reviews: Review[] } | null = null;
function store() {
  if (!state || state.marker !== db.idempotent) state = { marker: db.idempotent, riders: seedRiders(), history: seedHistory(), reviews: seedReviews() };
  return state;
}

const summary = (r: MockRider): Summary => ({
  riderId: r.riderId,
  nameMasked: maskName(r.name),
  phoneMasked: maskPhone(r.phone),
  vehicleType: r.vehicleType!,
  operatingStatus: r.operating?.status ?? 'OFF_DUTY',
  operatingMfcId: r.operating?.mfcId ?? null,
  newDispatchEnabled: r.operating?.newDispatchEnabled ?? false,
  restriction: r.restriction?.state ?? 'NORMAL',
  restrictionUntil: r.restriction?.until ?? null,
  signupStatus: r.signupStatus!,
  joinedAt: r.joinedAt!,
  stateChangedAt: r.stateChangedAt,
  version: r.version,
});

/** 원문 이름·전화는 내보내지 않는다(계약 StaffRiderDetail 필드만) */
const detail = (r: MockRider): Detail => ({
  riderId: r.riderId,
  nameMasked: maskName(r.name),
  phoneMasked: maskPhone(r.phone),
  vehicleType: r.vehicleType!,
  operating: r.operating!,
  deliveryAreas: r.deliveryAreas ?? [],
  settings: r.settings!,
  restriction: r.restriction!,
  signupStatus: r.signupStatus!,
  signupDecidedBy: r.signupDecidedBy ?? null,
  lastHeartbeatAt: r.lastHeartbeatAt ?? null,
  joinedAt: r.joinedAt!,
  version: r.version,
});

const allowed = (request: Request, roles: readonly string[]) => {
  const who = operator(request);
  if (!who) return 'unauthorized' as const;
  return who.roles.some((x) => roles.includes(x)) ? who : ('forbidden' as const);
};

const RESTRICTIONS: readonly Restriction[] = ['NORMAL', 'DISPATCH_RESTRICTED', 'SUSPENDED', 'TERMINATED'];

export const riderHandlers: HttpHandler[] = [
  http.get(`${API_BASE}/riders`, ({ request }) => {
    const who = allowed(request, VIEW_ROLES);
    if (who === 'unauthorized') return unauthorized();
    if (who === 'forbidden') return problem(403, 'FORBIDDEN');
    const q = new URL(request.url).searchParams;
    const phone = (q.get('phone') ?? '').replace(/\D/g, '');
    if (q.has('phone') && (phone.length < 10 || phone.length > 11)) return problem(400, 'VALIDATION_FAILED', [{ field: 'phone', reason: 'INVALID_FORMAT' }]);
    const size = Math.min(50, Math.max(1, Number(q.get('size') ?? 20) || 20));
    const page = Math.max(0, Number(q.get('page') ?? 0) || 0);
    const sort = q.get('sort') ?? 'JOINED_DESC';
    const rows = store()
      .riders.filter((r) => !q.get('riderId') || r.riderId === q.get('riderId'))
      .filter((r) => !phone || r.phone === phone)
      .filter((r) => !q.get('restriction') || (r.restriction?.state ?? 'NORMAL') === q.get('restriction'))
      .filter((r) => !q.get('operatingStatus') || r.operating?.status === q.get('operatingStatus'))
      .filter((r) => !q.get('operatingMfcId') || r.operating?.mfcId === q.get('operatingMfcId'))
      .filter((r) => !q.get('vehicleType') || r.vehicleType === q.get('vehicleType'))
      .sort((a, b) => (sort === 'STATE_CHANGED_DESC' ? b.stateChangedAt.localeCompare(a.stateChangedAt) : (b.joinedAt ?? '').localeCompare(a.joinedAt ?? '')));
    const items = rows.slice(page * size, page * size + size).map(summary);
    return HttpResponse.json({ items, page, size, hasNext: rows.length > (page + 1) * size });
  }),

  // 고정 경로가 `/riders/{riderId}` 보다 먼저
  http.get(`${API_BASE}/riders/restriction-reviews`, ({ request }) => {
    const who = allowed(request, OPS_ROLES);
    if (who === 'unauthorized') return unauthorized();
    if (who === 'forbidden') return problem(403, 'FORBIDDEN');
    const q = new URL(request.url).searchParams;
    const want = q.get('state') ?? 'OPEN';
    const items = store()
      .reviews.filter((v) => v.state === want)
      .filter((v) => !q.get('riderId') || v.riderId === q.get('riderId'))
      .sort((a, b) => (b.openedAt ?? '').localeCompare(a.openedAt ?? ''));
    return HttpResponse.json({ items });
  }),

  http.post(`${API_BASE}/riders/restriction-reviews/:reviewId/decisions`, async ({ request, params }) => {
    const who = allowed(request, OPS_ROLES);
    if (who === 'unauthorized') return unauthorized();
    if (who === 'forbidden') return problem(403, 'FORBIDDEN');
    const body = (await request.json()) as { decision?: string; note?: string };
    return idempotent(request, () => {
      const review = store().reviews.find((v) => v.reviewId === params.reviewId);
      if (!review) return problem(404, 'NOT_FOUND');
      if (body.decision !== 'RESTRICTED' && body.decision !== 'DISMISSED') return problem(400, 'VALIDATION_FAILED', [{ field: 'decision', reason: 'NOT_ALLOWED' }]);
      if (review.state !== 'OPEN') return problem(409, 'INVALID_STATE');
      review.state = body.decision;
      review.decidedAt = new Date().toISOString();
      review.decidedBy = who.subject;
      if (body.note) review.note = body.note;
      return { status: 200, body: { ...review } };
    });
  }),

  http.get(`${API_BASE}/riders/:riderId`, ({ request, params }) => {
    if (RESERVED.has(String(params.riderId))) return undefined;
    const who = allowed(request, VIEW_ROLES);
    if (who === 'unauthorized') return unauthorized();
    if (who === 'forbidden') return problem(403, 'FORBIDDEN');
    const r = store().riders.find((x) => x.riderId === params.riderId);
    return r ? HttpResponse.json(detail(r)) : problem(404, 'RIDER_NOT_FOUND');
  }),

  http.post(`${API_BASE}/riders/:riderId/pii-reveals`, async ({ request, params }) => {
    const who = allowed(request, VIEW_ROLES);
    if (who === 'unauthorized') return unauthorized();
    if (who === 'forbidden') return problem(403, 'FORBIDDEN');
    const body = (await request.json()) as { reason?: string; fields?: PiiField[] };
    return idempotent(request, () => {
      const r = store().riders.find((x) => x.riderId === params.riderId);
      if (!r) return problem(404, 'RIDER_NOT_FOUND');
      if ((body.reason ?? '').trim().length < 2) return problem(400, 'VALIDATION_FAILED', [{ field: 'reason', reason: 'REQUIRED' }]);
      const fields = body.fields && body.fields.length > 0 ? body.fields : (['NAME', 'PHONE'] as PiiField[]);
      return {
        status: 200,
        body: {
          riderId: r.riderId,
          fields,
          name: fields.includes('NAME') ? r.name : null,
          phone: fields.includes('PHONE') ? r.phone : null,
          piiAccessLogId: `PAL-${db.seq++}`,
          recordedAt: new Date().toISOString(),
        },
      };
    });
  }),

  http.get(`${API_BASE}/riders/:riderId/restrictions`, ({ request, params }) => {
    const who = allowed(request, OPS_ROLES);
    if (who === 'unauthorized') return unauthorized();
    if (who === 'forbidden') return problem(403, 'FORBIDDEN');
    const s = store();
    const r = s.riders.find((x) => x.riderId === params.riderId);
    if (!r) return problem(404, 'RIDER_NOT_FOUND');
    return HttpResponse.json({ current: r.restriction?.state ?? 'NORMAL', version: r.version, items: s.history.get(r.riderId) ?? [] });
  }),

  http.post(`${API_BASE}/riders/:riderId/restrictions`, async ({ request, params }) => {
    const who = allowed(request, OPS_ROLES);
    if (who === 'unauthorized') return unauthorized();
    if (who === 'forbidden') return problem(403, 'FORBIDDEN');
    const body = (await request.json()) as RestrictionChange;
    return idempotent(request, () => {
      const s = store();
      const r = s.riders.find((x) => x.riderId === params.riderId);
      if (!r) return problem(404, 'RIDER_NOT_FOUND');
      if (!RESTRICTIONS.includes(body.restriction)) return problem(400, 'VALIDATION_FAILED', [{ field: 'restriction', reason: 'NOT_ALLOWED' }]);
      if (!body.reason?.trim()) return problem(400, 'VALIDATION_FAILED', [{ field: 'reason', reason: 'REQUIRED' }]);
      if (body.restriction === 'NORMAL' && body.until) return problem(400, 'VALIDATION_FAILED', [{ field: 'until', reason: 'NOT_ALLOWED' }]);
      const expected = expectedVersion(request);
      if (expected !== undefined && expected !== r.version) return problem(409, 'VERSION_CONFLICT');
      const previous = r.restriction?.state ?? 'NORMAL';
      const now = new Date().toISOString();
      r.version += 1;
      r.restriction = { state: body.restriction, reason: body.reason.trim(), until: body.until ?? null };
      if (body.restriction !== 'NORMAL' && r.operating) r.operating = { ...r.operating, newDispatchEnabled: false };
      const record: RestrictionRecord = {
        riderId: r.riderId,
        previous,
        restriction: body.restriction,
        reason: body.reason.trim(),
        changedBy: who.subject,
        changedAt: now,
        version: r.version,
        ...(body.until ? { until: body.until } : {}),
        ...(body.evidenceRefs ? { evidenceRefs: body.evidenceRefs } : {}),
        ...(body.approvalRef ? { approvalRef: body.approvalRef } : {}),
      };
      s.history.set(r.riderId, [record, ...(s.history.get(r.riderId) ?? [])]);
      return { status: 200, body: record };
    });
  }),
];
