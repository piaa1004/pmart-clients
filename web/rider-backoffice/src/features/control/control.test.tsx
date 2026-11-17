// 위치 모니터링(tracking 0.8.0 rider-locations) — 목(MSW) 기준. 실서버 확인은 아니다.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { as, renderAt } from '../../test/render';

const locationCalls = (sent: readonly Request[]) => sent.filter((r) => new URL(r.url).pathname.endsWith('/rider-locations')).map((r) => new URL(r.url).searchParams);

describe('위치 모니터링', () => {
  it('센터를 고르기 전에는 부르지 않고 안내, 고르면 그 센터만(주소에 남음)', async () => {
    const view = renderAt('/control', as.riderOps);
    expect(await screen.findByText(/센터를 고르면/)).toBeInTheDocument();
    expect(locationCalls(view.sent)).toHaveLength(0);
    await screen.findByRole('option', { name: 'PMart 부산진구지점' });
    await userEvent.selectOptions(screen.getByLabelText('센터'), 'MFC-BSJ-01');
    expect(await screen.findAllByTestId('control-row')).toHaveLength(3);
    expect(locationCalls(view.sent).at(-1)!.get('mfcId')).toBe('MFC-BSJ-01');
  });

  it('위치 상태는 서버 값으로만: 정상·끊김(지난 시간)·위치 없음, 진행 중 배송은 배송 상세로', async () => {
    renderAt('/control?mfcId=MFC-BSJ-01', as.riderOps);
    const rows = await screen.findAllByTestId('control-row');
    const ok = rows.find((r) => r.textContent?.includes('RD-7'))!;
    expect(within(ok).getByText('정상')).toBeInTheDocument();
    expect(within(ok).getByRole('link', { name: 'DLV-1' })).toHaveAttribute('href', '/deliveries/DLV-1');
    expect(within(ok).getByText(/고객에게 이동/)).toBeInTheDocument();
    const stale = rows.find((r) => r.textContent?.includes('RD-8'))!;
    expect(within(stale).getByText('끊김 · 5분 5초 전')).toBeInTheDocument();
    const none = rows.find((r) => r.textContent?.includes('RD-9'))!;
    expect(within(none).getByText('위치 없음')).toBeInTheDocument();
    expect(within(none).getByText('DISPATCH_RESTRICTED')).toBeInTheDocument();
    // 지도 키가 없는 시험 환경 — 지도 대신 안내, 표는 그대로
    expect(screen.getByTestId('map-unavailable')).toBeInTheDocument();
  });

  it('배송 중·위치 끊김으로 거른다', async () => {
    renderAt('/control?mfcId=MFC-BSJ-01', as.riderOps);
    await screen.findAllByTestId('control-row');
    await userEvent.click(screen.getByRole('tab', { name: '배송 중' }));
    expect(await screen.findAllByTestId('control-row')).toHaveLength(1);
    await userEvent.click(screen.getByRole('tab', { name: '위치 끊김' }));
    expect(await screen.findAllByTestId('control-row')).toHaveLength(2);
  });

  it('운행 중 라이더가 없으면 없다고(실패와 구분)', async () => {
    renderAt('/control?mfcId=MFC-HUD-01', as.riderOps);
    expect(await screen.findByText('이 센터에 운행 중인 라이더가 없어요.')).toBeInTheDocument();
  });

  it('CS_AGENT 는 403 — 빈 화면이 아니라 권한 없음', async () => {
    renderAt('/control?mfcId=MFC-BSJ-01', as.cs);
    expect(await screen.findByText('이용할 수 없는 화면이에요')).toBeInTheDocument();
  });
});
