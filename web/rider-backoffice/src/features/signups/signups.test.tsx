// 가입 승인(지금은 가입 즉시 자동 승인 — rider 0.9.0) — 목(MSW) 기준. 실서버 확인은 아니다.
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API_BASE } from '../../api/client';
import { as, renderAt } from '../../test/render';
import { server } from '../../test/server';

describe('가입 승인', () => {
  it('최근 가입 순 목록, 승인 배지, 상세 링크 — 승인·거절 버튼과 상태 거르기는 없다', async () => {
    const view = renderAt('/signups', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '가입 승인' })).toBeInTheDocument();
    const rows = await screen.findAllByTestId('signup-row');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('RD-10');
    expect(within(rows[0]!).getByTestId('signup-badge')).toHaveTextContent('승인');
    expect(within(rows[0]!).getByRole('link', { name: 'RD-10' })).toHaveAttribute('href', '/riders/RD-10');
    const rd9 = rows.find((r) => r.textContent?.includes('RD-9'))!;
    expect(within(rd9).getByTestId('restriction-badge')).toHaveTextContent('일시 중지');
    expect(rd9).toHaveTextContent('자동차');

    expect(screen.getByTestId('signup-policy-note')).toHaveTextContent('승인·거절 버튼과 상태 필터는 정책이 정해지면');
    expect(screen.getByTestId('signup-policy-note')).toHaveTextContent('약관 동의 이력은 직원용 API 가 없어');
    expect(screen.queryByRole('button', { name: /승인|거절/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    const q = new URL(view.gets('/riders')[0]!.url).searchParams;
    expect([q.get('sort'), q.get('page')]).toEqual(['JOINED_DESC', '0']);
    expect(q.has('signupStatus')).toBe(false);
  });

  it('응답에 signupStatus 가 없으면(예전 서버) "승인"이 아니라 "—"', async () => {
    server.use(http.get(`${API_BASE}/riders`, () => HttpResponse.json({ items: [{ riderId: 'RD-OLD', restriction: 'NORMAL' }], page: 0, size: 20, hasNext: false })));
    renderAt('/signups', as.riderOps);
    const row = await screen.findByTestId('signup-row');
    expect(within(row).getByTestId('signup-badge')).toHaveTextContent('—');
    expect(row).not.toHaveTextContent('승인');
  });

  it('조회 실패는 빈 목록으로 보이지 않는다', async () => {
    server.use(
      http.get(`${API_BASE}/riders`, () =>
        HttpResponse.json({ type: 'about:blank', title: 'FORBIDDEN', status: 403, code: 'FORBIDDEN' }, { status: 403, headers: { 'content-type': 'application/problem+json' } }),
      ),
    );
    renderAt('/signups', as.riderOps);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('가입한 라이더가 없어요.')).not.toBeInTheDocument();
    expect(screen.queryByTestId('signup-row')).not.toBeInTheDocument();
  });
});
