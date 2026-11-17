import { http } from 'msw';

import { API_BASE } from '../api/client';
import { authHandlers } from './authHandlers';
import { caseHandlers } from './caseHandlers';
import { controlHandlers } from './controlHandlers';
import { deliveryHandlers } from './deliveryHandlers';
import { earningsHandlers } from './earningsHandlers';
import { helpHandlers } from './helpHandlers';
import { riderHandlers } from './riderHandlers';
import { operator, unauthorized } from './support';

/** 게이트웨이 공개 경로(계약 security: []) */
const PUBLIC = [`${API_BASE}/employee-auth/tokens`, `${API_BASE}/employee-auth/tokens/refresh`];

/** 게이트웨이처럼: 공개 경로가 아니면 유효한 access token 이 있어야 한다(없거나 만료·폐기 → 401). */
const gateway = http.all(`${API_BASE}/*`, ({ request }) => {
  const url = request.url.split('?')[0] ?? '';
  if (PUBLIC.includes(url)) return undefined;
  return operator(request) ? undefined : unauthorized();
});

export const handlers = [gateway, ...authHandlers, ...caseHandlers, ...deliveryHandlers, ...riderHandlers, ...controlHandlers, ...helpHandlers, ...earningsHandlers];
