// 수행료·정산(조정 대기·추가 배달료 승인·라이더별 수행료) — 목(MSW) 기준. 실서버 확인은 아니다.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import { API_BASE } from '../../api/client';
import { problem } from '../../mocks/support';
import { server } from '../../test/server';
import { as, renderAt } from '../../test/render';

const posts = (sent: readonly Request[], part: string) => sent.filter((r) => r.method === 'POST' && new URL(r.url).pathname.includes(part));

describe('수행료·정산', () => {
  it('제목·안내(서버 값만, 정산계좌 API 없음), 기본 탭은 조정 대기', async () => {
    renderAt('/earnings', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '수행료·정산' })).toBeInTheDocument();
    expect(screen.getByText(/서버 값만 그대로/)).toBeInTheDocument();
    expect(screen.getByText(/정산계좌 등록 여부는 직원용 API 가 없어/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '조정 대기' })).toHaveAttribute('aria-selected', 'true');
    const rows = await screen.findAllByTestId('queue-row');
    expect(rows.map((r) => r.textContent?.includes('ERN-1'))).toEqual([true, false]); // 오래된 것부터
  });

  it('조회 실패는 빈 목록으로 보이지 않는다', async () => {
    server.use(http.get(`${API_BASE}/rider-earnings/adjustment-queue`, () => problem(503, 'DEPENDENCY_UNAVAILABLE')));
    renderAt('/earnings', as.riderOps);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('조정할 수행료가 없어요.')).not.toBeInTheDocument();
  });
});

describe('조정 대기', () => {
  it('귀책·사유만 보내고, 금액·지급일은 서버 결과를 그대로 보인다', async () => {
    const view = renderAt('/earnings?tab=queue', as.riderOps);
    const row = (await screen.findAllByTestId('queue-row')).find((r) => r.textContent?.includes('ERN-1'))!;
    await userEvent.click(within(row).getByRole('button', { name: '조정' }));
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: '조정 보내기' });
    expect(send).toBeDisabled();
    await userEvent.click(within(dialog).getByLabelText('고객'));
    await userEvent.type(within(dialog).getByLabelText('사유(2~300자)'), '고객 부재 확인됨');
    await userEvent.click(send);
    const result = await within(dialog).findByTestId('adjust-result');
    expect(result).toHaveTextContent('지급 · 고객');
    expect(result).toHaveTextContent('3,800');
    expect(result).toHaveTextContent('2026-11-20');
    const [sent] = posts(view.sent, '/adjustments');
    expect(sent!.headers.get('Idempotency-Key')).toBeTruthy();
    expect(sent!.headers.get('X-Source-System')).toBe('rider-backoffice-web');
    expect(await sent!.clone().json()).toEqual({ fault: 'CUSTOMER', reason: '고객 부재 확인됨' });
    // 조정된 것은 대기에서 빠진다(서버 목록 다시 읽기)
    await waitFor(() => expect(screen.getAllByTestId('queue-row')).toHaveLength(1));
  });

  it('수락 금액을 모르면 서버 거절(409 FEE_UNKNOWN)을 그대로', async () => {
    renderAt('/earnings', as.riderOps);
    const row = (await screen.findAllByTestId('queue-row')).find((r) => r.textContent?.includes('ERN-2'))!;
    await userEvent.click(within(row).getByRole('button', { name: '조정' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('점포'));
    await userEvent.type(within(dialog).getByLabelText('사유(2~300자)'), '점포 지연');
    await userEvent.click(within(dialog).getByRole('button', { name: '조정 보내기' }));
    expect(await within(dialog).findByRole('alert')).toHaveAttribute('data-code', 'FEE_UNKNOWN');
    expect(within(dialog).getByTestId('rejected-hint')).toHaveTextContent('수락 당시 금액');
  });

  it('상담원(CS_AGENT)은 보기만 — 조정 버튼이 없다', async () => {
    renderAt('/earnings', as.cs);
    expect(await screen.findAllByTestId('queue-row')).toHaveLength(2);
    expect(screen.getByText(/상담원\(CS_AGENT\)은 보기만/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '조정' })).not.toBeInTheDocument();
  });
});

describe('추가 배달료 승인', () => {
  it('기본은 신청(REQUESTED)만, 승인하면 서버가 돌려준 상태를 보인다', async () => {
    const view = renderAt('/earnings?tab=surcharges', as.riderOps);
    const rows = await screen.findAllByTestId('surcharge-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('12층');
    expect(rows[0]).toHaveTextContent('2,000');
    expect(view.gets('/surcharge-requests')[0] && new URL(view.gets('/surcharge-requests')[0]!.url).searchParams.get('state')).toBe('REQUESTED');
    await userEvent.click(within(rows[0]!).getByRole('button', { name: '승인' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: '승인 보내기' }));
    expect(await within(dialog).findByTestId('surcharge-result')).toHaveTextContent('처리됐어요 — 승인');
    expect(await posts(view.sent, '/decisions')[0]!.clone().json()).toEqual({ decision: 'APPROVE' });
    await waitFor(() => expect(screen.getByText('조건에 맞는 신청이 없어요.')).toBeInTheDocument());
  });

  it('반려는 메모가 있어야 보낸다', async () => {
    const view = renderAt('/earnings?tab=surcharges', as.riderOps);
    const [row] = await screen.findAllByTestId('surcharge-row');
    await userEvent.click(within(row!).getByRole('button', { name: '반려' }));
    const dialog = await screen.findByRole('dialog');
    const send = within(dialog).getByRole('button', { name: '반려 보내기' });
    expect(send).toBeDisabled();
    expect(within(dialog).getByText('반려는 메모가 필요해요.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('메모(최대 300자)'), '사진으로 고장 확인 안 됨');
    await userEvent.click(send);
    expect(await within(dialog).findByTestId('surcharge-result')).toHaveTextContent('반려');
    expect(await posts(view.sent, '/decisions')[0]!.clone().json()).toEqual({ decision: 'REJECT', note: '사진으로 고장 확인 안 됨' });
  });

  it('모든 상태로 넓히면 처리된 것도 보이고, 처리된 신청에는 버튼이 없다', async () => {
    renderAt('/earnings?tab=surcharges', as.riderOps);
    await screen.findAllByTestId('surcharge-row');
    await userEvent.selectOptions(screen.getByLabelText('상태'), 'ALL');
    await waitFor(() => expect(screen.getAllByTestId('surcharge-row')).toHaveLength(2));
    const approved = screen.getAllByTestId('surcharge-row').find((r) => r.textContent?.includes('SR-2'))!;
    expect(within(approved).queryByRole('button')).not.toBeInTheDocument();
    expect(approved).toHaveTextContent('OP-rops-1');
  });

  it('상담원(CS_AGENT)에게는 승인·반려 버튼이 없다', async () => {
    renderAt('/earnings?tab=surcharges', as.cs);
    await screen.findAllByTestId('surcharge-row');
    expect(screen.queryByRole('button', { name: '승인' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '반려' })).not.toBeInTheDocument();
  });
});

describe('라이더별 수행료', () => {
  it('라이더 ID 를 넣기 전에는 부르지 않고, 찾으면 항목·합계를 받은 그대로', async () => {
    const view = renderAt('/earnings?tab=rider', as.riderOps);
    expect(await screen.findByText('라이더 ID 를 넣고 찾아 주세요.')).toBeInTheDocument();
    expect(view.gets('/rider-earnings').filter((r) => new URL(r.url).pathname.endsWith('/rider-earnings'))).toHaveLength(0);
    await userEvent.type(screen.getByLabelText('라이더 ID'), 'RD-7');
    await userEvent.type(screen.getByLabelText('시작일'), '2026-11-10');
    await userEvent.click(screen.getByRole('button', { name: '찾기' }));
    const rows = await screen.findAllByTestId('earning-row');
    expect(rows).toHaveLength(2); // ERN-4(11-07)는 기간 밖
    const totals = screen.getByTestId('earning-totals');
    expect(totals).toHaveTextContent('확정');
    expect(totals).toHaveTextContent('4,000');
    const q = new URL(view.gets('/rider-earnings').at(-1)!.url).searchParams;
    expect([q.get('riderId'), q.get('from'), q.get('to')]).toEqual(['RD-7', '2026-11-10', null]);
    expect(rows.find((r) => r.textContent?.includes('DLV-1'))).toHaveTextContent('산정 불가');
  });
});
