// 도움요청(execution 0.20.0) — 대기 목록·상세·대화(기본 백오피스에서 옮김)·증빙 사진·처리함. 목(MSW) 기준, 실서버 확인은 아니다.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { API_BASE } from '../../api/client';
import { resetHelpMock } from '../../mocks/helpHandlers';
import { problem } from '../../mocks/support';
import { as, renderAt } from '../../test/render';
import { server } from '../../test/server';

const queueCalls = (sent: readonly Request[]) => sent.filter((r) => new URL(r.url).pathname.endsWith('/delivery-help-requests')).map((r) => new URL(r.url).searchParams);

let n = 0;
beforeEach(() => {
  resetHelpMock();
  // jsdom 에는 createObjectURL 이 없다
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:mock/${(n += 1)}`), revokeObjectURL: vi.fn() }));
});
afterEach(() => vi.unstubAllGlobals());

describe('도움요청 대기 목록', () => {
  it('접수됨(OPEN)만 오래된 것부터, 배송·접수 건·상세 링크', async () => {
    const view = renderAt('/help-requests', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '도움요청' })).toBeInTheDocument();
    const rows = await screen.findAllByTestId('help-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('고객 연락 안 됨');
    expect(rows[0]).toHaveTextContent('고객 도착');
    expect(within(rows[0]!).getByText('접수됨')).toBeInTheDocument();
    expect(within(rows[0]!).getByRole('link', { name: 'DLV-1' })).toHaveAttribute('href', '/deliveries/DLV-1');
    expect(within(rows[0]!).getByRole('link', { name: '도움요청 HR-1 보기' })).toHaveAttribute('href', '/help-requests/DLV-1/HR-1');
    expect(rows[0]).toHaveTextContent('2'); // 사진 수
    expect(rows[1]).toHaveTextContent('앱 오류');
    const q = queueCalls(view.sent)[0]!;
    expect([q.get('state'), q.get('size'), q.get('category')]).toEqual(['OPEN', '20', null]);
  });

  it('탭·유형·라이더 거르기는 주소와 요청에 남는다, 접수 건이 있으면 접수 건 링크', async () => {
    const view = renderAt('/help-requests', as.riderOps);
    await screen.findAllByTestId('help-row');
    await userEvent.click(screen.getByRole('tab', { name: '처리 중' }));
    const rows = await screen.findAllByTestId('help-row');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByRole('link', { name: '접수 건 CASE-RH-1' })).toHaveAttribute('href', '/cases/CASE-RH-1');
    expect(queueCalls(view.sent).at(-1)!.get('state')).toBe('IN_PROGRESS');

    await userEvent.click(screen.getByRole('tab', { name: '접수됨' }));
    await userEvent.selectOptions(await screen.findByLabelText('유형'), 'APP_ERROR');
    await waitFor(() => expect(screen.getAllByTestId('help-row')).toHaveLength(1));
    expect(queueCalls(view.sent).at(-1)!.get('category')).toBe('APP_ERROR');

    await userEvent.type(screen.getByLabelText('라이더 ID'), 'RD-7');
    await userEvent.click(screen.getByRole('button', { name: '찾기' }));
    expect(await screen.findByText('접수된 도움요청이 없어요.')).toBeInTheDocument();
    const q = queueCalls(view.sent).at(-1)!;
    expect([q.get('riderId'), q.get('category')]).toEqual(['RD-7', 'APP_ERROR']);
  });

  it('불러오기 실패는 빈 목록이 아니라 오류', async () => {
    server.use(http.get(`${API_BASE}/delivery-help-requests`, () => problem(500, 'INTERNAL_ERROR')));
    renderAt('/help-requests', as.riderOps);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-state', 'error');
    expect(screen.queryByText('접수된 도움요청이 없어요.')).not.toBeInTheDocument();
  });

  it('권한 없음(403)은 "권한이 없습니다"', async () => {
    server.use(http.get(`${API_BASE}/delivery-help-requests`, () => problem(403, 'FORBIDDEN')));
    renderAt('/help-requests', as.riderOps);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-state', 'forbidden');
    expect(screen.queryByTestId('help-row')).not.toBeInTheDocument();
  });
});

describe('도움요청 상세', () => {
  it('내용·사진(못 받는 사진은 "불러오지 못함")·대화', async () => {
    const view = renderAt('/help-requests/DLV-1/HR-1', as.riderOps);
    const detail = await screen.findByTestId('help-detail');
    expect(detail).toHaveTextContent('벨을 눌러도 응답이 없어요.');
    expect(within(detail).getByRole('link', { name: 'DLV-1' })).toHaveAttribute('href', '/deliveries/DLV-1');
    const photos = screen.getByRole('region', { name: '증빙 사진 2장' });
    expect(await within(photos).findByAltText('증빙 사진 1')).toHaveAttribute('src', expect.stringMatching(/^blob:mock\//));
    await waitFor(() => expect(within(photos).getByTestId('evidence-photo-error')).toHaveTextContent('사진을 불러오지 못했어요'));
    const fetched = view.sent.filter((r) => new URL(r.url).pathname.includes('/evidence-photos/'));
    expect(fetched[0]!.headers.get('Authorization')).toMatch(/^Bearer /);
    expect(await screen.findByText('고객이 전화를 안 받아요.')).toBeInTheDocument();
  });

  it('답장은 Idempotency-Key·X-Source-System 을 붙여 보내고, 서버가 준 메시지가 대화에 붙는다', async () => {
    const view = renderAt('/help-requests/DLV-1/HR-1', as.riderOps);
    await screen.findByText('고객이 전화를 안 받아요.');
    await userEvent.type(screen.getByLabelText('라이더에게 답장(1~1,000자)'), '고객님께 다시 연락해 볼게요');
    await userEvent.click(screen.getByRole('button', { name: '답장 보내기' }));
    expect(await screen.findByText('보냈어요.')).toBeInTheDocument();
    expect(await screen.findByText('고객님께 다시 연락해 볼게요')).toBeInTheDocument();
    const post = view.sent.find((r) => r.method === 'POST' && new URL(r.url).pathname.endsWith('/help-requests/HR-1/messages'))!;
    expect(post.headers.get('Idempotency-Key')).toMatch(/.+/);
    expect(post.headers.get('X-Source-System')).toBe('rider-backoffice-web');
    expect(await post.json()).toEqual({ body: '고객님께 다시 연락해 볼게요' });
  });

  it('관리자만 가리기 — 가리면 라이더에게도 가려 보인다', async () => {
    renderAt('/help-requests/DLV-1/HR-1', as.admin);
    await screen.findByText('고객이 전화를 안 받아요.');
    await userEvent.click(screen.getByRole('button', { name: '가리기' }));
    await userEvent.type(screen.getByLabelText('가리는 사유(2~500자)'), '전화번호 적힘');
    await userEvent.click(within(screen.getByRole('form', { name: '가리기' })).getByRole('button', { name: '가리기' }));
    expect(await screen.findByTestId('help-message-masked')).toHaveTextContent('전화번호 적힘');
  });

  it('지원센터(RIDER_OPS)에게는 가리기 버튼이 없다', async () => {
    renderAt('/help-requests/DLV-1/HR-1', as.riderOps);
    await screen.findByText('고객이 전화를 안 받아요.');
    expect(screen.queryByRole('button', { name: '가리기' })).not.toBeInTheDocument();
  });

  it('처리함: 확인 창 → 서버가 닫은 결과로 표시, 대화는 닫힌다', async () => {
    const view = renderAt('/help-requests/DLV-1/HR-1', as.riderOps);
    await screen.findByTestId('help-detail');
    await userEvent.click(screen.getByRole('button', { name: '처리함' }));
    const dialog = screen.getByRole('dialog', { name: '이 도움요청을 처리함으로 닫을까요?' });
    await userEvent.type(within(dialog).getByLabelText('처리 메모(선택, 300자까지)'), '고객과 통화함');
    await userEvent.click(within(dialog).getByRole('button', { name: '처리함으로 닫기' }));
    expect(await screen.findByTestId('resolve-done')).toHaveTextContent('처리함으로 닫았어요');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const post = view.sent.find((r) => r.method === 'POST' && new URL(r.url).pathname.endsWith('/resolutions'))!;
    expect(post.headers.get('Idempotency-Key')).toMatch(/.+/);
    expect(await post.json()).toEqual({ note: '고객과 통화함' });
    await waitFor(() => expect(within(screen.getByTestId('help-detail')).getByText('처리함')).toBeInTheDocument());
    expect(await screen.findByTestId('help-chat-closed')).toBeInTheDocument();
  });

  it('확인 창에서 취소하면 보내지 않는다', async () => {
    const view = renderAt('/help-requests/DLV-1/HR-1', as.riderOps);
    await screen.findByTestId('help-detail');
    await userEvent.click(screen.getByRole('button', { name: '처리함' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(view.sent.some((r) => new URL(r.url).pathname.endsWith('/resolutions'))).toBe(false);
  });

  it('접수 건이 붙은 도움요청은 처리함 버튼 대신 접수 건 링크', async () => {
    renderAt('/help-requests/DLV-3/HR-2', as.riderOps);
    expect(await screen.findByTestId('resolve-has-case')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '처리함' })).not.toBeInTheDocument();
  });

  it('처리함이 거절되면(409) 성공으로 보이지 않고 사유를 보인다', async () => {
    server.use(http.post(`${API_BASE}/deliveries/:deliveryId/help-requests/:requestId/resolutions`, () => problem(409, 'HELP_REQUEST_HAS_CASE')));
    renderAt('/help-requests/DLV-1/HR-1', as.riderOps);
    await screen.findByTestId('help-detail');
    await userEvent.click(screen.getByRole('button', { name: '처리함' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '처리함으로 닫기' }));
    expect(await screen.findByTestId('help-problem-hint')).toHaveTextContent('접수 건에서 처리해 주세요');
    expect(screen.queryByTestId('resolve-done')).not.toBeInTheDocument();
  });

  it('없는 도움요청(404)은 빈 화면이 아니라 오류', async () => {
    renderAt('/help-requests/DLV-1/HR-404', as.riderOps);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-state', 'error');
  });

  it('대화 불러오기 실패는 "메시지 없음"이 아니라 오류', async () => {
    server.use(http.get(`${API_BASE}/deliveries/:deliveryId/help-requests/:requestId/messages`, () => problem(503, 'DEPENDENCY_UNAVAILABLE')));
    renderAt('/help-requests/DLV-1/HR-1', as.riderOps);
    const chat = await screen.findByRole('region', { name: '라이더와 대화' });
    expect(await within(chat).findByRole('alert')).toBeInTheDocument();
    expect(within(chat).queryByText('아직 주고받은 메시지가 없어요.')).not.toBeInTheDocument();
  });
});
