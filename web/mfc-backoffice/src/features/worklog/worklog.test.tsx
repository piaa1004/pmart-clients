// 작업 내역 화면(2026-12-04) — 작업자별 업무 내역(capacity activities)을 센터 전체로 모으기 + PDA 문제 보고 목록(mfc-inbound task-exceptions).
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { renderAt } from '../../test/render';
import { seoulDayRange, seoulToday } from './WorkLogPage';

const pickDate = (d: string) => fireEvent.change(screen.getByLabelText('날짜'), { target: { value: d } });

describe('작업 내역', () => {
  it('서울 하루 [from, to)', () => {
    expect(seoulDayRange('2026-11-17')).toEqual({ from: '2026-11-16T15:00:00.000Z', to: '2026-11-17T15:00:00.000Z' });
    expect(seoulToday(new Date('2026-11-16T15:30:00Z'))).toBe('2026-11-17');
  });

  it('작업자마다 그날 내역을 읽어 한 표로(최근 순) — 거절은 빨갛게, 합계는 서버 값', async () => {
    const view = renderAt('/c/MFC-BJG-01/work-log');
    await screen.findByTestId('worklog-all');
    pickDate('2026-11-17');
    await waitFor(() => expect(screen.getAllByTestId('worklog-row')).toHaveLength(3));
    const rows = screen.getAllByTestId('worklog-row');
    expect(within(rows[0]!).getByText('적치')).toBeInTheDocument();
    expect(rows[1]).toHaveClass('text-error');
    expect(screen.getAllByTestId('worklog-worker')).toHaveLength(1);
    expect(view.gets('/activities').some((r) => new URL(r.url).searchParams.get('date') === '2026-11-17')).toBe(true);
    // 종류를 누르면 그 종류만
    await userEvent.click(within(screen.getAllByTestId('worklog-type').find((r) => r.textContent?.includes('피킹'))!).getByText('피킹'));
    await waitFor(() => expect(screen.getAllByTestId('worklog-row')).toHaveLength(2));
  });

  it('문제 보고 — 그날 보고만, 사유·재고 반영·격리 이동 작업', async () => {
    renderAt('/c/MFC-BJG-01/work-log');
    await userEvent.click(await screen.findByTestId('worklog-tab-exceptions'));
    expect(await screen.findByText('이 날 들어온 문제 보고가 없어요.')).toBeInTheDocument();
    pickDate('2026-11-17');
    const row = await screen.findByTestId('worklog-exception');
    expect(within(row).getByText('변질·소비기한')).toBeInTheDocument();
    expect(within(row).getByText('반영')).toBeInTheDocument();
    expect(within(row).getByText('TSK-QM-1')).toBeInTheDocument();
  });
});
