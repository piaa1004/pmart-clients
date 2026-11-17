// ⚠ 화면 개발·시험용 목 — 도움요청(delivery-execution 0.20.0). 실제 서버 동작이 아니다.
// 경로: GET /delivery-help-requests, GET /deliveries/:id/help-requests/:requestId, GET·POST …/messages, POST …/maskings,
//       POST …/resolutions, GET /deliveries/:id/evidence-photos/:photoRef.
// 흉내: 목록은 state(기본 OPEN)·category·riderId·mfcId 로 거르고 오래된 것부터, size 를 넘으면 nextCursor(건너뛸 수).
//       답장은 RIDER_OPS·OPERATOR_ADMIN 만(아니면 403), RESOLVED 면 409 HELP_REQUEST_CLOSED. 가리기는 OPERATOR_ADMIN 만.
//       처리함은 caseId 가 있으면 409 HELP_REQUEST_HAS_CASE, 이미 RESOLVED 면 409 INVALID_STATE. 같은 Idempotency-Key 는 같은 응답.
//       사진은 PH-MISSING 이면 404, 나머지는 1×1 PNG.
import { http, HttpResponse } from 'msw';
import type { HttpHandler } from 'msw';

import type { components } from '../api/generated/delivery-execution';
import { API_BASE } from '../api/client';
import { idempotent, operator, problem, unauthorized } from './support';

type HelpRequest = components['schemas']['HelpRequest'];
type HelpMessage = components['schemas']['HelpMessage'];
type Summary = components['schemas']['StaffHelpRequestSummary'];

interface MockHelp extends HelpRequest {
  readonly requestId: string;
  readonly deliveryId: string;
  riderId: string;
  mfcId: string;
  orderId: string;
  messages: HelpMessage[];
}

const STAFF = ['RIDER_OPS', 'OPERATOR_ADMIN', 'CS_AGENT'];

function seed(): MockHelp[] {
  return [
    {
      requestId: 'HR-1',
      deliveryId: 'DLV-1',
      incidentId: 'DLV-1:HR-1',
      caseId: null,
      state: 'OPEN',
      category: 'CUSTOMER_UNREACHABLE',
      stage: 'ARRIVED_AT_CUSTOMER',
      detail: '벨을 눌러도 응답이 없어요.',
      evidenceRefs: ['PH-1', 'PH-MISSING'],
      createdAt: '2026-11-17T01:00:00.000Z',
      resolvedAt: null,
      resolvedBy: null,
      resolutionNote: null,
      lastRiderMessageAt: '2026-11-17T01:01:00.000Z',
      lastSupportMessageAt: null,
      riderId: 'RD-7',
      mfcId: 'MFC-1',
      orderId: 'ORD-1',
      messages: [
        { messageId: 'MSG-1', seq: 1, senderType: 'RIDER', senderId: 'RD-7', body: '고객이 전화를 안 받아요.', masked: false, photoRefs: [], createdAt: '2026-11-17T01:01:00.000Z' },
      ],
    },
    {
      requestId: 'HR-2',
      deliveryId: 'DLV-3',
      incidentId: 'DLV-3:HR-2',
      caseId: 'CASE-RH-1',
      state: 'IN_PROGRESS',
      category: 'STORE_WAITING',
      stage: 'ARRIVED_AT_STORE',
      detail: '포장이 아직 안 됐어요.',
      evidenceRefs: [],
      createdAt: '2026-11-17T02:00:00.000Z',
      resolvedAt: null,
      resolvedBy: null,
      resolutionNote: null,
      lastRiderMessageAt: null,
      lastSupportMessageAt: null,
      riderId: 'RD-8',
      mfcId: 'MFC-1',
      orderId: 'ORD-3',
      messages: [],
    },
    {
      requestId: 'HR-3',
      deliveryId: 'DLV-4',
      incidentId: 'DLV-4:HR-3',
      caseId: null,
      state: 'OPEN',
      category: 'APP_ERROR',
      stage: 'PICKED_UP',
      detail: null,
      evidenceRefs: [],
      createdAt: '2026-11-17T03:00:00.000Z',
      resolvedAt: null,
      resolvedBy: null,
      resolutionNote: null,
      lastRiderMessageAt: null,
      lastSupportMessageAt: null,
      riderId: 'RD-9',
      mfcId: 'MFC-2',
      orderId: 'ORD-4',
      messages: [],
    },
    {
      requestId: 'HR-0',
      deliveryId: 'DLV-0',
      incidentId: 'DLV-0:HR-0',
      caseId: null,
      state: 'RESOLVED',
      category: 'OTHER',
      stage: 'COMPLETED',
      detail: '확인 부탁드려요.',
      evidenceRefs: [],
      createdAt: '2026-11-16T09:00:00.000Z',
      resolvedAt: '2026-11-16T09:30:00.000Z',
      resolvedBy: 'OP-rops-1',
      resolutionNote: '안내함',
      lastRiderMessageAt: null,
      lastSupportMessageAt: null,
      riderId: 'RD-7',
      mfcId: 'MFC-1',
      orderId: 'ORD-0',
      messages: [],
    },
  ];
}

let helps = seed();
/** 시험마다 처음 상태로 */
export const resetHelpMock = () => {
  helps = seed();
};

const find = (deliveryId: unknown, requestId: unknown) => helps.find((h) => h.deliveryId === deliveryId && h.requestId === requestId);

/** 응답 모양(계약 HelpRequest) — 목 안쪽 값(messages·riderId·mfcId·orderId)은 빼고 */
const view = (h: MockHelp): HelpRequest => ({
  requestId: h.requestId,
  deliveryId: h.deliveryId,
  incidentId: h.incidentId ?? '',
  caseId: h.caseId ?? null,
  state: h.state ?? 'OPEN',
  category: h.category ?? 'OTHER',
  ...(h.stage ? { stage: h.stage } : {}),
  detail: h.detail ?? null,
  evidenceRefs: [...(h.evidenceRefs ?? [])],
  createdAt: h.createdAt ?? '',
  resolvedAt: h.resolvedAt ?? null,
  resolvedBy: h.resolvedBy ?? null,
  resolutionNote: h.resolutionNote ?? null,
  lastRiderMessageAt: h.lastRiderMessageAt ?? null,
  lastSupportMessageAt: h.lastSupportMessageAt ?? null,
});

const summary = (h: MockHelp): Summary => ({
  incidentId: h.incidentId ?? '',
  requestId: h.requestId,
  deliveryId: h.deliveryId,
  orderId: h.orderId,
  mfcId: h.mfcId,
  riderId: h.riderId,
  category: h.category ?? 'OTHER',
  ...(h.stage ? { stage: h.stage } : {}),
  state: h.state ?? 'OPEN',
  caseId: h.caseId ?? null,
  photoCount: (h.evidenceRefs ?? []).length,
  createdAt: h.createdAt ?? '',
  resolvedAt: h.resolvedAt ?? null,
});

// 1×1 투명 PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='), (c) => c.charCodeAt(0));

export const helpHandlers: HttpHandler[] = [
  http.get(`${API_BASE}/delivery-help-requests`, ({ request }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    if (!who.roles.some((r) => STAFF.includes(r))) return problem(403, 'FORBIDDEN');
    const q = new URL(request.url).searchParams;
    const state = q.get('state') ?? 'OPEN';
    const size = Number(q.get('size') ?? 20);
    const skip = Number(q.get('cursor') ?? 0);
    const from = q.get('from');
    const to = q.get('to');
    const all = helps
      .filter((h) => h.state === state)
      .filter((h) => !q.get('category') || h.category === q.get('category'))
      .filter((h) => !q.get('riderId') || h.riderId === q.get('riderId'))
      .filter((h) => !q.get('mfcId') || h.mfcId === q.get('mfcId'))
      .filter((h) => !from || Date.parse(h.createdAt ?? '') >= Date.parse(from))
      .filter((h) => !to || Date.parse(h.createdAt ?? '') < Date.parse(to))
      .sort((a, b) => Date.parse(a.createdAt ?? '') - Date.parse(b.createdAt ?? ''));
    const items = all.slice(skip, skip + size).map(summary);
    const next = skip + size < all.length ? String(skip + size) : null;
    return HttpResponse.json({ items, page: { size, nextCursor: next } });
  }),

  http.get(`${API_BASE}/deliveries/:deliveryId/help-requests/:requestId`, ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    const h = find(params.deliveryId, params.requestId);
    return h ? HttpResponse.json(view(h)) : problem(404, 'NOT_FOUND');
  }),

  http.get(`${API_BASE}/deliveries/:deliveryId/help-requests/:requestId/messages`, ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    const h = find(params.deliveryId, params.requestId);
    if (!h) return problem(404, 'NOT_FOUND');
    const after = new URL(request.url).searchParams.get('after');
    const items = h.messages.filter((x) => after === null || x.seq > Number(after)).slice(0, 200);
    return HttpResponse.json({ items, helpState: h.state ?? 'OPEN' });
  }),

  http.post(`${API_BASE}/deliveries/:deliveryId/help-requests/:requestId/messages`, async ({ request, params }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    const body = (await request.clone().json()) as { body?: string };
    return idempotent(request, () => {
      if (!who.roles.some((r) => r === 'RIDER_OPS' || r === 'OPERATOR_ADMIN')) return problem(403, 'FORBIDDEN');
      const h = find(params.deliveryId, params.requestId);
      if (!h) return problem(404, 'NOT_FOUND');
      const text = (body.body ?? '').trim();
      if (text.length < 1 || text.length > 1000) return problem(400, 'VALIDATION_FAILED', [{ field: 'body', reason: 'REQUIRED' }]);
      if (h.state === 'RESOLVED') return problem(409, 'HELP_REQUEST_CLOSED');
      const seq = (h.messages.at(-1)?.seq ?? 0) + 1;
      const msg: HelpMessage = { messageId: `MSG-${h.requestId}-${seq}`, seq, senderType: 'SUPPORT', senderId: who.subject, body: text, masked: false, photoRefs: [], createdAt: new Date().toISOString() };
      h.messages.push(msg);
      h.lastSupportMessageAt = msg.createdAt;
      return { status: 201, body: msg };
    });
  }),

  http.post(`${API_BASE}/deliveries/:deliveryId/help-requests/:requestId/messages/:messageId/maskings`, async ({ request, params }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    const body = (await request.clone().json()) as { reason?: string };
    return idempotent(request, () => {
      if (!who.roles.includes('OPERATOR_ADMIN')) return problem(403, 'FORBIDDEN');
      const h = find(params.deliveryId, params.requestId);
      const i = h?.messages.findIndex((x) => x.messageId === params.messageId) ?? -1;
      if (!h || i < 0) return problem(404, 'NOT_FOUND');
      const reason = (body.reason ?? '').trim();
      if (reason.length < 2 || reason.length > 500) return problem(400, 'VALIDATION_FAILED', [{ field: 'reason', reason: 'INVALID_FORMAT' }]);
      const old = h.messages[i]!;
      const masked: HelpMessage = old.masked ? old : { ...old, body: null, masked: true, maskedAt: new Date().toISOString(), maskedBy: who.subject, maskReason: reason };
      h.messages[i] = masked;
      return { status: 200, body: masked };
    });
  }),

  http.post(`${API_BASE}/deliveries/:deliveryId/help-requests/:requestId/resolutions`, async ({ request, params }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    const body = (await request.clone().json()) as { note?: string };
    return idempotent(request, () => {
      if (!who.roles.some((r) => STAFF.includes(r))) return problem(403, 'FORBIDDEN');
      const h = find(params.deliveryId, params.requestId);
      if (!h) return problem(404, 'NOT_FOUND');
      if (h.caseId) return problem(409, 'HELP_REQUEST_HAS_CASE');
      if (h.state === 'RESOLVED') return problem(409, 'INVALID_STATE');
      h.state = 'RESOLVED';
      h.resolvedAt = new Date().toISOString();
      h.resolvedBy = who.subject;
      h.resolutionNote = body.note ?? null;
      return { status: 200, body: view(h) };
    });
  }),

  http.get(`${API_BASE}/deliveries/:deliveryId/evidence-photos/:photoRef`, ({ request, params }) => {
    if (!operator(request)) return unauthorized();
    if (params.photoRef === 'PH-MISSING') return problem(404, 'NOT_FOUND');
    return new HttpResponse(PNG, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store, private' } });
  }),
];
