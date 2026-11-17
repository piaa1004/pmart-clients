// ⚠ 화면 개발·시험용 목 — 위치 모니터링·대시보드. 실제 서버 동작이 아니다.
// - tracking `GET /rider-locations?mfcId=`(0.8.0): RIDER_OPS·OPERATOR_ADMIN 만(그 밖 403), mfcId 필수(없으면 400).
// - center-master `GET /centers?type=MFC`, bff `GET /views/live-delivery`(끝나지 않은 배송).
import { http, HttpResponse } from 'msw';

import { API_BASE } from '../api/client';
import type { components as Tracking } from '../api/generated/delivery-tracking';
import { operator, problem, unauthorized } from './support';

type ControlRider = Tracking['schemas']['ControlRider'];

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export const mockCenters = [
  { centerId: 'MFC-BSJ-01', name: 'PMart 부산진구지점', type: 'MFC', state: 'ACTIVE', coordinates: { lat: 35.1577, lng: 129.0594 } },
  { centerId: 'MFC-HUD-01', name: 'PMart 해운대지점', type: 'MFC', state: 'ACTIVE', coordinates: { lat: 35.1631, lng: 129.1636 } },
];

export const mockControlRiders: Record<string, ControlRider[]> = {
  'MFC-BSJ-01': [
    {
      riderId: 'RD-7',
      nameMasked: '김*수',
      vehicleType: 'MOTORCYCLE',
      newDispatchEnabled: true,
      restriction: 'NORMAL',
      location: { lat: 35.1565, lng: 129.0665, accuracyM: 8, quality: 'GOOD', recordedAt: minutesAgo(0.2), receivedAt: minutesAgo(0.1) },
      stale: false,
      staleSinceSeconds: 6,
      activeDeliveries: [{ deliveryId: 'DLV-1', stage: 'TO_CUSTOMER', pickedUp: true, etaPickup: null, etaDrop: minutesAgo(-12) }],
    },
    {
      riderId: 'RD-8',
      nameMasked: '이*희',
      vehicleType: 'BICYCLE',
      newDispatchEnabled: true,
      restriction: 'NORMAL',
      location: { lat: 35.1525, lng: 129.043, accuracyM: 40, quality: 'LOW_ACCURACY', recordedAt: minutesAgo(5), receivedAt: minutesAgo(5) },
      stale: true,
      staleSinceSeconds: 305,
      activeDeliveries: [],
    },
    {
      riderId: 'RD-9',
      nameMasked: '박*민',
      vehicleType: 'CAR',
      newDispatchEnabled: false,
      restriction: 'DISPATCH_RESTRICTED',
      location: null,
      stale: true,
      staleSinceSeconds: null,
      activeDeliveries: [],
    },
  ],
  'MFC-HUD-01': [],
};

const RIDER_OPS_ROLES = ['RIDER_OPS', 'OPERATOR_ADMIN'];

export const controlHandlers = [
  http.get(`${API_BASE}/rider-locations`, ({ request }) => {
    const who = operator(request);
    if (!who) return unauthorized();
    if (!who.roles.some((r) => RIDER_OPS_ROLES.includes(r))) return problem(403, 'FORBIDDEN');
    const mfcId = new URL(request.url).searchParams.get('mfcId');
    if (!mfcId) return problem(400, 'VALIDATION_FAILED', [{ field: 'mfcId', reason: 'REQUIRED' }]);
    return HttpResponse.json({ asOf: new Date().toISOString(), items: mockControlRiders[mfcId] ?? [] });
  }),
  http.get(`${API_BASE}/centers`, ({ request }) => {
    if (!operator(request)) return unauthorized();
    return HttpResponse.json({ items: mockCenters, page: { nextCursor: null, size: mockCenters.length } });
  }),
  http.get(`${API_BASE}/backoffice/views/live-delivery`, ({ request }) => {
    if (!operator(request)) return unauthorized();
    const mfcId = new URL(request.url).searchParams.get('mfcId');
    const items = mfcId === 'MFC-HUD-01' ? [] : [{ deliveryId: 'DLV-1' }, { deliveryId: 'DLV-2' }];
    return HttpResponse.json({ composedAt: new Date().toISOString(), items, truncated: false, unavailableSources: [] });
  }),
];
