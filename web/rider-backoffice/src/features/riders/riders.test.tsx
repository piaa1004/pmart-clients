// 라이더 목록·상세·계정 제한·제한 검토 — 목(MSW) 기준. 실서버 확인은 아니다.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API_BASE } from '../../api/client';
import { as, renderAt } from '../../test/render';
import { server } from '../../test/server';

const calls = (sent: readonly Request[], method: string, suffix: string) =>
  sent.filter((r) => r.method === method && new URL(r.url).pathname.endsWith(suffix));
const queryOf = (r: Request) => new URL(r.url).searchParams;

describe('라이더 목록', () => {
  it('조건 없이 최근 가입 순, 이름·전화는 가린 값, 상태 배지, 상세 링크', async () => {
    const view = renderAt('/riders', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '라이더 목록' })).toBeInTheDocument();
    const rows = await screen.findAllByTestId('rider-row');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('RD-10'); // 가입 최근
    const rd8 = rows.find((r) => r.textContent?.includes('RD-8'))!;
    expect(rd8).toHaveTextContent('이*연');
    expect(rd8).toHaveTextContent('010****5432');
    expect(rd8).not.toHaveTextContent('01098765432');
    expect(within(rd8).getByTestId('restriction-badge')).toHaveTextContent('배차 제한');
    expect(within(rd8).getByTestId('signup-badge')).toHaveTextContent('승인');
    expect(within(rd8).getByRole('link', { name: 'RD-8' })).toHaveAttribute('href', '/riders/RD-8');
    const q = queryOf(calls(view.sent, 'GET', '/riders')[0]!);
    expect([q.get('sort'), q.get('page'), q.get('size')]).toEqual(['JOINED_DESC', '0', '20']);
  });

  it('거르기·정렬은 URL 쿼리로 보내고, 전화는 숫자만 완전 일치', async () => {
    const view = renderAt('/riders', as.riderOps);
    await screen.findAllByTestId('rider-row');
    await userEvent.selectOptions(screen.getByLabelText('제한 상태'), 'SUSPENDED');
    await userEvent.selectOptions(screen.getByLabelText('정렬'), 'STATE_CHANGED_DESC');
    await userEvent.click(screen.getByRole('button', { name: '찾기' }));
    expect(await screen.findByText('RD-9')).toBeInTheDocument();
    expect(screen.getAllByTestId('rider-row')).toHaveLength(1);
    let q = queryOf(calls(view.sent, 'GET', '/riders').at(-1)!);
    expect([q.get('restriction'), q.get('sort')]).toEqual(['SUSPENDED', 'STATE_CHANGED_DESC']);

    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await userEvent.type(screen.getByLabelText('전화번호(완전 일치)'), '010-12');
    expect(screen.getByText('전화번호는 숫자 10~11자리로 넣어 주세요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '찾기' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('전화번호(완전 일치)'), '34-5678');
    await userEvent.click(screen.getByRole('button', { name: '찾기' }));
    await screen.findByText('RD-7');
    expect(screen.getAllByTestId('rider-row')).toHaveLength(1);
    q = queryOf(calls(view.sent, 'GET', '/riders').at(-1)!);
    expect([q.get('phone'), q.get('restriction')]).toEqual(['01012345678', null]);
  });

  it('다음 쪽은 서버 hasNext 로만', async () => {
    let n = 0;
    server.use(
      http.get(`${API_BASE}/riders`, ({ request }) => {
        n += 1;
        const page = Number(new URL(request.url).searchParams.get('page'));
        return HttpResponse.json({ items: [{ riderId: `RD-P${page}` }], page, size: 20, hasNext: page === 0 });
      }),
    );
    renderAt('/riders', as.riderOps);
    expect(await screen.findByText('RD-P0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이전' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(await screen.findByText('RD-P1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다음' })).toBeDisabled();
    expect(n).toBe(2);
  });

  it('조회 실패는 빈 목록으로 보이지 않는다', async () => {
    server.use(
      http.get(`${API_BASE}/riders`, () =>
        HttpResponse.json({ type: 'about:blank', title: 'INTERNAL_ERROR', status: 500, code: 'INTERNAL_ERROR' }, { status: 500, headers: { 'content-type': 'application/problem+json' } }),
      ),
    );
    renderAt('/riders', as.admin);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('rider-row')).not.toBeInTheDocument();
    expect(screen.queryByText('조건에 맞는 라이더가 없어요.')).not.toBeInTheDocument();
  });
});

describe('라이더 상세 — 기본 정보', () => {
  it('가린 값으로 보이고, 사유를 적어야 원문을 열고, 원문은 화면에만', async () => {
    const view = renderAt('/riders/RD-7', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '라이더 RD-7' })).toBeInTheDocument();
    const basic = await screen.findByTestId('rider-basic');
    expect(screen.getByTestId('rider-name')).toHaveTextContent('김*수');
    expect(screen.getByTestId('rider-phone')).toHaveTextContent('010****5678');
    expect(basic).toHaveTextContent('운행 중');
    expect(basic).toHaveTextContent('자동 승인');
    expect(screen.getByText(/정산계좌 등록 여부·약관 동의 이력은 직원용 API 에 없어/)).toBeInTheDocument();

    const open = screen.getByRole('button', { name: '열람' });
    expect(open).toBeDisabled();
    await userEvent.type(screen.getByLabelText('열람 사유'), '컴플레인 확인 — 연락');
    await userEvent.click(open);
    expect(await screen.findByText('김민수')).toBeInTheDocument();
    expect(screen.getByTestId('rider-phone')).toHaveTextContent('01012345678');
    const post = calls(view.sent, 'POST', '/pii-reveals')[0]!;
    expect(post.headers.get('Idempotency-Key')).toBeTruthy();
    expect(post.headers.get('X-Source-System')).toBe('rider-backoffice-web');
    expect(await post.json()).toEqual({ reason: '컴플레인 확인 — 연락', fields: ['NAME', 'PHONE'] });

    await userEvent.click(screen.getByRole('button', { name: '다시 가리기' }));
    expect(screen.getByTestId('rider-name')).toHaveTextContent('김*수');
  });

  it('없는 라이더는 오류로 보인다', async () => {
    renderAt('/riders/RD-NOPE', as.riderOps);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('RIDER_NOT_FOUND');
  });
});

describe('라이더 상세 — 계정 제한', () => {
  it('정책 안내, 확인 창(취소하면 안 보냄), 보내면 X-Expected-Version·이력 갱신', async () => {
    const view = renderAt('/riders/RD-7?tab=restriction', as.riderOps);
    expect(await screen.findByTestId('rider-current-restriction')).toHaveTextContent('정상');
    expect(screen.getByTestId('restriction-policy')).toHaveTextContent('픽업 전 배정은 풀리고 다시 배차돼요. 픽업한 배송은 끝까지 전달해요.');
    expect(screen.getByText('제한 이력이 없어요.')).toBeInTheDocument();
    // 이 라이더의 열린 제한 검토
    expect(await screen.findByTestId('review-row')).toHaveTextContent('신고');

    const form = screen.getByRole('form', { name: '계정 제한 걸기·바꾸기·풀기' });
    await userEvent.selectOptions(within(form).getByLabelText('바꿀 제한'), 'TERMINATED');
    await userEvent.type(within(form).getByLabelText('사유'), '계약 위반 확인');
    await userEvent.click(within(form).getByRole('button', { name: '제한 보내기' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('정상 → 계약 종료');
    expect(dialog).toHaveTextContent('무기한');
    await userEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(calls(view.sent, 'POST', '/restrictions')).toHaveLength(0);

    await userEvent.click(within(form).getByRole('button', { name: '제한 보내기' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '보내기' }));
    expect(await screen.findByTestId('restriction-result')).toHaveTextContent('반영됐어요. 계약 종료');
    const post = calls(view.sent, 'POST', '/restrictions')[0]!;
    expect(post.headers.get('X-Expected-Version')).toBe('3');
    expect(post.headers.get('Idempotency-Key')).toBeTruthy();
    expect(await post.json()).toEqual({ restriction: 'TERMINATED', reason: '계약 위반 확인' });
    expect(await screen.findByTestId('restriction-row')).toHaveTextContent('계약 종료');
    expect(screen.getByTestId('rider-current-restriction')).toHaveTextContent('계약 종료');
  });

  it('낡은 버전이면 409 VERSION_CONFLICT 를 그대로 보인다', async () => {
    server.use(http.get(`${API_BASE}/riders/:riderId/restrictions`, () => HttpResponse.json({ current: 'NORMAL', version: 1, items: [] })));
    renderAt('/riders/RD-7?tab=restriction', as.riderOps);
    const form = await screen.findByRole('form', { name: '계정 제한 걸기·바꾸기·풀기' });
    await userEvent.selectOptions(within(form).getByLabelText('바꿀 제한'), 'SUSPENDED');
    await userEvent.type(within(form).getByLabelText('사유'), '사고 조사');
    await userEvent.click(within(form).getByRole('button', { name: '제한 보내기' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '보내기' }));
    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveAttribute('data-code', 'VERSION_CONFLICT');
    expect(alert).toHaveTextContent('다른 사람이 먼저 바꿨어요');
  });

  it('제한 권한이 없는 역할(상담원)은 서버 403 을 그대로', async () => {
    renderAt('/riders/RD-7?tab=restriction', as.cs);
    const denied = await screen.findAllByText('이용할 수 없는 화면이에요');
    expect(denied.length).toBeGreaterThan(0);
    expect(denied[0]!.closest('[data-state]')).toHaveAttribute('data-state', 'forbidden');
    expect(screen.queryByRole('form', { name: '계정 제한 걸기·바꾸기·풀기' })).not.toBeInTheDocument();
  });
});

describe('라이더 상세 — 배송 이력·수행료·운행시간', () => {
  it('배송 이력: riderId 로 찾고 배송 상세로 잇는다', async () => {
    const seen: URLSearchParams[] = [];
    server.use(
      http.get(`${API_BASE}/deliveries`, ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json({ items: [{ deliveryId: 'DLV-77', orderId: 'ORD-77', type: 'FORWARD', state: 'COMPLETED', createdAt: '2026-11-17T00:00:00.000Z' }], page: { nextCursor: null } });
      }),
    );
    renderAt('/riders/RD-7?tab=deliveries', as.riderOps);
    const row = await screen.findByTestId('rider-delivery-row');
    expect(row).toHaveTextContent('전달 완료');
    expect(within(row).getByRole('link', { name: 'DLV-77' })).toHaveAttribute('href', '/deliveries/DLV-77');
    expect(seen[0]!.get('riderId')).toBe('RD-7');
  });

  it('수행료: 금액·합계는 서버 값 그대로(화면에서 더하지 않는다)', async () => {
    const seen: URLSearchParams[] = [];
    server.use(
      http.get(`${API_BASE}/rider-earnings`, ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json({
          items: [
            { earningId: 'E-1', deliveryId: 'DLV-1', settlementState: 'CONFIRMED', baseFee: 3000, surcharge: 500, compensation: 0, deduction: 0, total: 3500, payoutDate: '2026-11-20' },
            { earningId: 'E-2', deliveryId: 'DLV-2', settlementState: 'ESTIMATED', calculable: false, note: '요율표 없음' },
          ],
          totals: { estimated: 1234, confirmed: 3500, paid: 0 },
          page: { nextCursor: null },
        });
      }),
    );
    renderAt('/riders/RD-7?tab=earnings&from=2026-11-10&to=2026-11-16', as.riderOps);
    const totals = await screen.findByTestId('earning-totals');
    expect(totals).toHaveTextContent('1,234원'); // 서버 합계(항목 합과 달라도 그대로)
    expect(totals).toHaveTextContent('3,500원');
    const rows = screen.getAllByTestId('earning-row');
    expect(rows[1]).toHaveTextContent('산정 불가');
    expect(rows[1]).toHaveTextContent('요율표 없음');
    expect([seen[0]!.get('riderId'), seen[0]!.get('from'), seen[0]!.get('to')]).toEqual(['RD-7', '2026-11-10', '2026-11-16']);
  });

  it('운행시간: 서버 합계·날짜별, 31일을 넘으면 보내지 않는다', async () => {
    const seen: URLSearchParams[] = [];
    server.use(
      http.get(`${API_BASE}/rider-operating-time`, ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json({ from: '2026-11-15', to: '2026-11-16', totalSeconds: 5400, days: [{ date: '2026-11-15', seconds: 5400 }, { date: '2026-11-16', seconds: 0 }] });
      }),
    );
    renderAt('/riders/RD-7?tab=time&from=2026-10-01&to=2026-11-16', as.riderOps);
    expect((await screen.findAllByText('운행시간은 최대 31일까지 볼 수 있어요.')).length).toBeGreaterThan(0);
    expect(seen).toHaveLength(0);

    await userEvent.clear(screen.getByLabelText('시작일'));
    await userEvent.type(screen.getByLabelText('시작일'), '2026-11-15');
    await userEvent.click(screen.getByRole('button', { name: '보기' }));
    expect(await screen.findByTestId('operating-total')).toHaveTextContent('1시간 30분');
    expect(screen.getAllByTestId('operating-day')).toHaveLength(2);
    expect([seen[0]!.get('riderId'), seen[0]!.get('from'), seen[0]!.get('to')]).toEqual(['RD-7', '2026-11-15', '2026-11-16']);
  });
});

describe('제한 검토', () => {
  it('열린 검토를 기각하면 그 자리에 결과, 상태 탭은 URL', async () => {
    const view = renderAt('/restriction-reviews', as.riderOps);
    expect(await screen.findByRole('heading', { level: 1, name: '제한 검토' })).toBeInTheDocument();
    const row = await screen.findByTestId('review-row');
    expect(row).toHaveTextContent('CP-1');
    expect(within(row).getByRole('link', { name: 'DLV-11' })).toHaveAttribute('href', '/deliveries/DLV-11');
    expect(within(row).getByRole('link', { name: '계정 제한 화면' })).toHaveAttribute('href', '/riders/RD-7?tab=restriction');
    await userEvent.type(within(row).getByLabelText('메모'), '오해로 확인');
    await userEvent.click(within(row).getByRole('button', { name: '기각' }));
    // 닫힌 검토는 서버 응답으로 그 자리에서 바뀐다(결정 버튼 대신 결과)
    expect(await within(row).findByText(/^기각 · .* · OP-rops-1 · 오해로 확인$/)).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: '기각' })).not.toBeInTheDocument();
    const post = calls(view.sent, 'POST', '/decisions')[0]!;
    expect(await post.json()).toEqual({ decision: 'DISMISSED', note: '오해로 확인' });

    await userEvent.click(screen.getByRole('tab', { name: '제한함' }));
    expect(await screen.findByText(/배차 제한 걸고 닫음/)).toBeInTheDocument();
    expect(queryOf(calls(view.sent, 'GET', '/restriction-reviews').at(-1)!).get('state')).toBe('RESTRICTED');
  });
});
