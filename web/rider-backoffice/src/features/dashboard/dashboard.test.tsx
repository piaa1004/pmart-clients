// 라이더 대시보드 — 목(MSW) 기준. 실서버 확인은 아니다. 다른 메뉴 목이 가진 경로(/riders/stats·/delivery-help-requests)는 시험마다 server.use.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API_BASE } from '../../api/client';
import { REFRESH_MS } from '../control/ControlPage';
import { as, renderAt } from '../../test/render';
import { server } from '../../test/server';

const stats = {
  total: 128,
  onDuty: 31,
  onDutyAcceptingNew: 27,
  byRestriction: { NORMAL: 120, DISPATCH_RESTRICTED: 3, SUSPENDED: 4, TERMINATED: 1 },
  joinedToday: 2,
  asOf: '2026-11-17T05:00:00.000Z',
};
const helpQueue = {
  items: [{ deliveryId: 'DLV-1', requestId: 'req-1', category: 'CUSTOMER_UNREACHABLE', state: 'OPEN', createdAt: '2026-11-17T04:00:00.000Z' }],
  page: { nextCursor: null, size: 50 },
};

const useServer = (opts: { statsStatus?: number } = {}) =>
  server.use(
    http.get(`${API_BASE}/riders/stats`, () =>
      opts.statsStatus
        ? HttpResponse.json({ type: 'about:blank', status: opts.statsStatus, code: opts.statsStatus === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR' }, { status: opts.statsStatus, headers: { 'content-type': 'application/problem+json' } })
        : HttpResponse.json(stats),
    ),
    http.get(`${API_BASE}/delivery-help-requests`, () => HttpResponse.json(helpQueue)),
  );

describe('라이더 대시보드', () => {
  it('라이더 수·제한 단계별·진행 중 배송·도움요청·기한 넘긴 접수 건을 출처와 함께, 승인 대기는 "해당 없음(자동 승인)"', async () => {
    useServer();
    renderAt('/dashboard', as.riderOps);
    expect(await within(await screen.findByTestId('card-total')).findByText('128')).toBeInTheDocument();
    expect(screen.getByTestId('card-on-duty')).toHaveTextContent('31');
    expect(screen.getByTestId('card-SUSPENDED')).toHaveTextContent('4');
    expect(screen.getByTestId('card-TERMINATED')).toHaveTextContent('계약 종료');
    expect(screen.getByTestId('card-pending-signup')).toHaveTextContent('자동 승인');
    expect(await within(screen.getByTestId('card-active-deliveries')).findByText('2')).toBeInTheDocument();
    expect(await within(screen.getByTestId('card-open-help')).findByText('1')).toBeInTheDocument();
    expect(await within(screen.getByTestId('card-overdue-cases')).findByText('1')).toBeInTheDocument();
    expect(screen.getByTestId('card-total')).toHaveTextContent('출처: rider /riders/stats');
    // 운영 알림: 도움요청은 그 상세로
    expect(await screen.findByRole('link', { name: /CUSTOMER_UNREACHABLE/ })).toHaveAttribute('href', '/help-requests/DLV-1/req-1');
  });

  it('집계 API 가 아직 배포 전(404)이면 "서버 배포 전", 실패(500)면 "불러오지 못함" — 0 으로 보이지 않는다', async () => {
    useServer({ statsStatus: 404 });
    const view = renderAt('/dashboard', as.riderOps);
    expect(await within(await screen.findByTestId('card-total')).findByText('서버 배포 전')).toBeInTheDocument();
    view.unmount();
    useServer({ statsStatus: 500 });
    renderAt('/dashboard', as.riderOps);
    expect(await within(await screen.findByTestId('card-total')).findByText('불러오지 못함')).toBeInTheDocument();
    expect(screen.getByTestId('card-total')).not.toHaveTextContent(/^0/);
  });

  it('센터를 고르면 그 센터 운행·배송 중·위치 끊김(서버 stale), 끊긴 라이더 알림', async () => {
    useServer();
    renderAt('/dashboard', as.riderOps);
    expect(await screen.findAllByText('센터를 고르면 그 센터의 운행·배송·위치 끊김 수가 보여요.')).not.toHaveLength(0);
    await screen.findByRole('option', { name: 'PMart 부산진구지점' });
    await userEvent.selectOptions(screen.getByLabelText('센터'), 'MFC-BSJ-01');
    expect(await within(await screen.findByTestId('card-center-riders')).findByText('3')).toBeInTheDocument();
    expect(screen.getByTestId('card-center-delivering')).toHaveTextContent('1');
    expect(screen.getByTestId('card-center-stale')).toHaveTextContent('2');
    expect(await screen.findByRole('link', { name: /RD-8/ })).toHaveAttribute('href', '/riders/RD-8');
  });

  it('위치 모니터링은 10초마다 다시 불러온다(ADR-0068)', () => {
    expect(REFRESH_MS).toBe(10_000);
  });
});
