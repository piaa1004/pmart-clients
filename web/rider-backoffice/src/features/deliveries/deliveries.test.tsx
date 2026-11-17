// 배송 찾기(execution 0.4.0 + 주문번호)·상세(수행 + 배차 + 도착 예정)·조치(전달 실패 확정·반려, 배차 취소, 운영자 상태 정정) — 목(MSW) 기준. 실서버 확인은 아니다.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pollConfig } from '@pmart/web-core';
import { API_BASE } from '../../api/client';
import { problem } from '../../mocks/support';
import { server } from '../../test/server';
import { as, renderAt } from '../../test/render';

const searchCalls = (sent: readonly Request[]) => sent.filter((r) => new URL(r.url).pathname.endsWith('/deliveries')).map((r) => new URL(r.url).searchParams);
const posts = (sent: readonly Request[], part: string) => sent.filter((r) => r.method === 'POST' && new URL(r.url).pathname.includes(part));

const saved = { ...pollConfig };
beforeEach(() => {
  pollConfig.sleep = () => Promise.resolve();
  pollConfig.maxAttempts = 3;
});
afterEach(() => {
  Object.assign(pollConfig, saved);
});

/** 확인 창의 "보내기" */
async function confirmSend() {
  const dialog = await screen.findByRole('dialog');
  await userEvent.click(within(dialog).getByRole('button', { name: '보내기' }));
}

describe('배송 찾기', () => {
  it('비워 두면 최근 배송부터, 행을 누르면 상세', async () => {
    const view = renderAt('/deliveries', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '배송·배차 현황' })).toBeInTheDocument();
    const rows = await screen.findAllByTestId('delivery-row');
    expect(rows).toHaveLength(5);
    const failed = rows.find((r) => r.textContent?.includes('DLV-1'))!;
    expect(within(failed).getByText('전달 실패 등록')).toBeInTheDocument();
    expect(within(failed).getByRole('link', { name: 'DLV-1' })).toHaveAttribute('href', '/deliveries/DLV-1');
    const unassigned = rows.find((r) => r.textContent?.includes('DLV-2'))!;
    expect(within(unassigned).getByText('배정 전')).toBeInTheDocument();
    const q = searchCalls(view.sent)[0]!;
    expect([q.get('orderId'), q.get('state'), q.get('sort'), q.get('size')]).toEqual([null, null, null, '20']);
  });

  it('주문 ID 완전 일치·상태로 거르고 주소에 남긴다, 없으면 "없어요"(실패와 구분)', async () => {
    const view = renderAt('/deliveries', as.riderOps);
    await screen.findAllByTestId('delivery-row');
    await userEvent.type(screen.getByLabelText('주문 ID'), 'ORD-1');
    await userEvent.click(screen.getByRole('button', { name: '찾기' }));
    expect(await screen.findAllByTestId('delivery-row')).toHaveLength(2); // 원래 배송 + 반납 배송
    expect(searchCalls(view.sent).at(-1)!.get('orderId')).toBe('ORD-1');

    await userEvent.selectOptions(screen.getByLabelText('수행 상태'), 'COMPLETED');
    expect(await screen.findByText('조건에 맞는 배송이 없어요.')).toBeInTheDocument();
    const q = searchCalls(view.sent).at(-1)!;
    expect([q.get('orderId'), q.get('state')]).toEqual(['ORD-1', 'COMPLETED']);
  });

  it('주문번호 8자리로 찾는다 — 8자리가 아니면 보내지 않는다', async () => {
    const view = renderAt('/deliveries', as.riderOps);
    await screen.findAllByTestId('delivery-row');
    const input = screen.getByLabelText('주문번호');
    await userEvent.type(input, '5550');
    expect(screen.getByText('주문번호는 숫자 8자리예요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '찾기' })).toBeDisabled();

    await userEvent.type(input, '1234');
    await userEvent.click(screen.getByRole('button', { name: '찾기' }));
    await waitFor(() => expect(searchCalls(view.sent).at(-1)!.get('orderNumber')).toBe('55501234'));
    const rows = await screen.findAllByTestId('delivery-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('DLV-5');
  });

  it('전달 실패 확정 대기 = FAILURE_REPORTED + 오래된 것부터', async () => {
    const view = renderAt('/deliveries', as.riderOps);
    await screen.findAllByTestId('delivery-row');
    await userEvent.click(screen.getByRole('button', { name: '전달 실패 확정 대기' }));
    await waitFor(() => {
      const q = searchCalls(view.sent).at(-1)!;
      expect([q.get('state'), q.get('sort')]).toEqual(['FAILURE_REPORTED', 'OLDEST']);
    });
    expect(await screen.findAllByTestId('delivery-row')).toHaveLength(1);
  });
});

describe('배송 상세', () => {
  it('수행·배차·도착 예정을 따로 — 전달 실패 사유, 주문 품목, 수행 이력, 배차 시도·제안', async () => {
    renderAt('/deliveries/DLV-1', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '배송 DLV-1' })).toBeInTheDocument();
    const exec = await screen.findByTestId('execution-detail');
    expect(exec).toHaveTextContent('전달 실패 등록');
    expect(exec).toHaveTextContent('48213075');
    expect(exec).toHaveTextContent('PMart 부산진구지점');
    expect(screen.getByTestId('failure-detail')).toHaveTextContent('연락 안 됨');
    expect(screen.getByTestId('order-items')).toHaveTextContent('그릭요거트 플레인 400g × 3');
    expect(screen.getByTestId('execution-history')).toHaveTextContent('픽업 · 라이더');
    const dispatch = await screen.findByTestId('dispatch-detail');
    expect(dispatch).toHaveTextContent('배정');
    expect(dispatch).toHaveTextContent('RD-7');
    const attempt = (await screen.findAllByTestId('dispatch-attempt'))[0]!;
    expect(attempt).toHaveTextContent('RD-2 · 거절');
    expect(attempt).toHaveTextContent('RD-7 · 수락');
    expect(await screen.findByTestId('eta-detail')).toHaveTextContent('고객 도착');
    // 실패 등록 배송: 확정·반려 폼만(픽업 뒤라 배차 취소 없음, 실패 등록은 정정 대상 아님). "보기만" 안내는 없다.
    expect(screen.getByRole('form', { name: '전달 실패 확정·반려' })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: '배차 취소' })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: '운영자 상태 정정' })).not.toBeInTheDocument();
    expect(screen.queryByText(/보기만/)).not.toBeInTheDocument();
  });

  it('배차를 못 읽어도 수행은 보이고, 배차 칸만 오류(0·빈 값으로 바꾸지 않음)', async () => {
    renderAt('/deliveries/DLV-4', as.riderOps);
    const exec = await screen.findByTestId('execution-detail');
    expect(exec).toHaveTextContent('전달 실패 반납');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('dispatch-detail')).not.toBeInTheDocument();
  });

  it('도착 예정을 못 읽으면 그 칸만 오류', async () => {
    server.use(http.get(`${API_BASE}/deliveries/:deliveryId/eta`, () => problem(404, 'NOT_FOUND')));
    renderAt('/deliveries/DLV-5', as.riderOps);
    expect(await screen.findByTestId('execution-detail')).toBeInTheDocument();
    expect(await screen.findByTestId('dispatch-detail')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('eta-detail')).not.toBeInTheDocument();
  });
});

describe('전달 실패 확정·반려', () => {
  it('확인 창을 거쳐 보낸다 — 키·출처·기대 버전, 반영되면 수행을 다시 읽는다', async () => {
    const view = renderAt('/deliveries/DLV-1', as.riderOps);
    const form = await screen.findByRole('form', { name: '전달 실패 확정·반려' });
    await userEvent.click(within(form).getByLabelText('실패 확정'));
    await userEvent.selectOptions(within(form).getByLabelText('상품이 있는 곳(확정 때)'), 'RIDER');
    await userEvent.selectOptions(within(form).getByLabelText('반납할 사람(상품이 라이더 손일 때)'), 'OTHER_RIDER');
    await userEvent.click(within(form).getByRole('button', { name: '결정 보내기' }));
    // 확인 창에서 돌아가면 보내지 않는다
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '돌아가기' }));
    expect(posts(view.sent, '/failure-decisions')).toHaveLength(0);

    await userEvent.click(within(form).getByRole('button', { name: '결정 보내기' }));
    expect(screen.getByTestId('confirm-summary')).toHaveTextContent('근처 다른 라이더(회수 제안)');
    await confirmSend();
    expect(await within(form).findByTestId('decision-result')).toHaveTextContent('반영됐어요.');
    const [sent] = posts(view.sent, '/failure-decisions');
    expect(sent!.headers.get('Idempotency-Key')).toBeTruthy();
    expect(sent!.headers.get('X-Source-System')).toBe('rider-backoffice-web');
    expect(sent!.headers.get('X-Expected-Version')).toBe('4');
    expect(await sent!.clone().json()).toEqual({ decision: 'CONFIRM', custody: 'RIDER', returnBy: 'OTHER_RIDER' });
    await waitFor(() => expect(screen.getByTestId('execution-detail')).toHaveTextContent('전달 실패 확정'));
  });

  it('ACCEPTED 는 완료로 그리지 않는다', async () => {
    server.use(http.post(`${API_BASE}/deliveries/:deliveryId/failure-decisions`, ({ request }) => HttpResponse.json({ status: 'ACCEPTED', requestId: request.headers.get('Idempotency-Key') ?? '' })));
    renderAt('/deliveries/DLV-1', as.riderOps);
    const form = await screen.findByRole('form', { name: '전달 실패 확정·반려' });
    await userEvent.click(within(form).getByLabelText('반려'));
    await userEvent.click(within(form).getByRole('button', { name: '결정 보내기' }));
    await confirmSend();
    expect(await within(form).findByTestId('decision-result')).toHaveTextContent('접수됐어요. 반영은 배송 상태를 다시 읽어 확인해 주세요.');
  });

  it('결과 불명(5xx)이면 같은 키로 다시 확인한다', async () => {
    let calls = 0;
    server.use(
      http.post(`${API_BASE}/deliveries/:deliveryId/failure-decisions`, ({ request }) => {
        calls += 1;
        return calls === 1 ? problem(503, 'DEPENDENCY_UNAVAILABLE') : HttpResponse.json({ status: 'APPLIED', requestId: request.headers.get('Idempotency-Key') ?? '' });
      }),
    );
    const view = renderAt('/deliveries/DLV-1', as.riderOps);
    const form = await screen.findByRole('form', { name: '전달 실패 확정·반려' });
    await userEvent.click(within(form).getByLabelText('반려'));
    await userEvent.click(within(form).getByRole('button', { name: '결정 보내기' }));
    await confirmSend();
    await userEvent.click(await within(form).findByRole('button', { name: '같은 요청으로 결과 확인' }));
    expect(await within(form).findByTestId('decision-result')).toHaveTextContent('반영됐어요.');
    const keys = posts(view.sent, '/failure-decisions').map((r) => r.headers.get('Idempotency-Key'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });
});

describe('배차 취소', () => {
  it('픽업 전 — 202 접수 뒤 짝 조회(같은 requestId)로 결과를 확인한다', async () => {
    const view = renderAt('/deliveries/DLV-5', as.riderOps);
    const form = await screen.findByRole('form', { name: '배차 취소' });
    await userEvent.selectOptions(within(form).getByLabelText('사유'), 'OPERATOR');
    expect(within(form).getByRole('button', { name: '배차 취소 보내기' })).toBeDisabled(); // 승인 번호 필요(계약)
    await userEvent.type(within(form).getByLabelText('승인 번호'), 'APR-1');
    await userEvent.click(within(form).getByRole('button', { name: '배차 취소 보내기' }));
    await confirmSend();
    const result = await within(form).findByTestId('cancel-result');
    expect(result).toHaveTextContent('픽업 전 배차를 취소했어요.');
    expect(result).toHaveTextContent('재배차 시도 ATT-DLV-5-R1');
    const [sent] = posts(view.sent, '/assignment-cancellations');
    const key = sent!.headers.get('Idempotency-Key')!;
    expect(sent!.headers.get('X-Expected-Version')).toBe('1');
    expect(await sent!.clone().json()).toEqual({ requestedBy: 'OPERATOR', reason: 'OPERATOR', reassign: true, approvalRef: 'APR-1' });
    expect(view.gets(`/assignment-cancellations/${key}`).length).toBeGreaterThanOrEqual(2); // PENDING → 결과
  });

  it('픽업 뒤 — 서버 결과(422 PICKED_UP_CASE_REQUIRED)를 그대로 보인다', async () => {
    server.use(http.post(`${API_BASE}/deliveries/:deliveryId/assignment-cancellations`, () => problem(422, 'PICKED_UP_CASE_REQUIRED')));
    renderAt('/deliveries/DLV-5', as.riderOps);
    const form = await screen.findByRole('form', { name: '배차 취소' });
    await userEvent.selectOptions(within(form).getByLabelText('사유'), 'RIDER_UNABLE');
    await userEvent.click(within(form).getByRole('button', { name: '배차 취소 보내기' }));
    await confirmSend();
    expect(await within(form).findByRole('alert')).toHaveAttribute('data-code', 'PICKED_UP_CASE_REQUIRED');
    expect(within(form).getByTestId('rejected-hint')).toHaveTextContent('지원센터');
  });

  it('짝 조회가 REJECTED_PICKED_UP 이면 지원센터 접수 건을 보인다', async () => {
    server.use(
      http.post(`${API_BASE}/deliveries/:deliveryId/assignment-cancellations`, ({ request }) =>
        HttpResponse.json({ status: 'ACCEPTED', requestId: request.headers.get('Idempotency-Key') ?? '' }, { status: 202 }),
      ),
      http.get(`${API_BASE}/deliveries/:deliveryId/assignment-cancellations/:requestId`, () => HttpResponse.json({ state: 'REJECTED_PICKED_UP', caseId: 'CASE-9' })),
    );
    renderAt('/deliveries/DLV-5', as.riderOps);
    const form = await screen.findByRole('form', { name: '배차 취소' });
    await userEvent.selectOptions(within(form).getByLabelText('사유'), 'NO_SHOW');
    await userEvent.click(within(form).getByRole('button', { name: '배차 취소 보내기' }));
    await confirmSend();
    const result = await within(form).findByTestId('cancel-result');
    expect(result).toHaveTextContent('이미 픽업해서 취소되지 않았어요');
    expect(result).toHaveTextContent('지원센터 접수 건 CASE-9');
  });

  it('짝 조회가 끝까지 PENDING 이면 불명 — 실패로 확정하지 않고 같은 키로 다시 확인', async () => {
    server.use(
      http.post(`${API_BASE}/deliveries/:deliveryId/assignment-cancellations`, ({ request }) =>
        HttpResponse.json({ status: 'ACCEPTED', requestId: request.headers.get('Idempotency-Key') ?? '' }, { status: 202 }),
      ),
      http.get(`${API_BASE}/deliveries/:deliveryId/assignment-cancellations/:requestId`, () => HttpResponse.json({ state: 'PENDING' })),
    );
    const view = renderAt('/deliveries/DLV-5', as.riderOps);
    const form = await screen.findByRole('form', { name: '배차 취소' });
    await userEvent.selectOptions(within(form).getByLabelText('사유'), 'STORE_REQUEST');
    await userEvent.click(within(form).getByRole('button', { name: '배차 취소 보내기' }));
    await confirmSend();
    const unknown = await within(form).findByText('취소됐는지 확인하지 못했어요. 같은 요청으로 결과를 확인해 주세요(새로 보내지 않아요).');
    expect(unknown).toBeInTheDocument();
    expect(within(form).queryByTestId('cancel-result')).not.toBeInTheDocument();
    await userEvent.click(within(form).getByRole('button', { name: '같은 요청으로 결과 확인' }));
    await waitFor(() => expect(posts(view.sent, '/assignment-cancellations')).toHaveLength(2));
    const keys = posts(view.sent, '/assignment-cancellations').map((r) => r.headers.get('Idempotency-Key'));
    expect(keys[0]).toBe(keys[1]);
  });
});

describe('운영자 상태 정정', () => {
  it('계약의 쌍(배정 → 점포 도착)으로 근거와 함께 보내고, 이력에 운영자로 남는다', async () => {
    const view = renderAt('/deliveries/DLV-5', as.riderOps);
    const form = await screen.findByRole('form', { name: '운영자 상태 정정' });
    expect(within(form).getByTestId('correction-change')).toHaveTextContent('배정 → 점포 도착');
    const send = within(form).getByRole('button', { name: '정정 보내기' });
    await userEvent.type(within(form).getByLabelText('확인 근거(2~500자)'), '가');
    expect(send).toBeDisabled();
    await userEvent.type(within(form).getByLabelText('확인 근거(2~500자)'), ' 점포 CCTV 로 도착 확인');
    await userEvent.click(send);
    await confirmSend();
    expect(await within(form).findByTestId('correction-result')).toHaveTextContent('반영됐어요.');
    const [sent] = posts(view.sent, '/status-corrections');
    expect(sent!.headers.get('X-Expected-Version')).toBe('2');
    expect(await sent!.clone().json()).toEqual({ targetState: 'ARRIVED_AT_STORE', reason: '가 점포 CCTV 로 도착 확인' });
    await waitFor(() => expect(screen.getByTestId('execution-history')).toHaveTextContent('점포 도착 · 운영자'));
  });

  it('서버가 거절하면(422 CORRECTION_NOT_ALLOWED) 그대로 보인다', async () => {
    server.use(http.post(`${API_BASE}/deliveries/:deliveryId/status-corrections`, () => problem(422, 'CORRECTION_NOT_ALLOWED')));
    renderAt('/deliveries/DLV-5', as.riderOps);
    const form = await screen.findByRole('form', { name: '운영자 상태 정정' });
    await userEvent.type(within(form).getByLabelText('확인 근거(2~500자)'), '확인함');
    await userEvent.click(within(form).getByRole('button', { name: '정정 보내기' }));
    await confirmSend();
    expect(await within(form).findByRole('alert')).toHaveAttribute('data-code', 'CORRECTION_NOT_ALLOWED');
    expect(within(form).getByTestId('rejected-hint')).toHaveTextContent('정정할 수 없다');
  });

  it('상담원(CS_AGENT)에게는 배차 취소·상태 정정 폼이 없다(안내만)', async () => {
    renderAt('/deliveries/DLV-5', as.cs);
    expect(await screen.findByTestId('execution-detail')).toBeInTheDocument();
    await screen.findByTestId('dispatch-detail');
    expect(screen.getByText('배차 취소·상태 정정은 라이더 운영(RIDER_OPS)·운영 관리자만 할 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: '배차 취소' })).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: '운영자 상태 정정' })).not.toBeInTheDocument();
  });
});
