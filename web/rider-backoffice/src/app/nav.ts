// 메뉴 구조(라이더 백오피스 — PC 5). 묶음(group) 아래 메뉴(item). 앞으로 전체 백오피스로 넓힐 때(주문·상품·재고·배송 관리)
// 묶음을 더하기만 하면 되게 둔다 — 묶음마다 `domain` 으로 어느 업무 영역인지 표시한다(지금은 rider·delivery·support 만).
// 화면을 만들면 그 메뉴의 `ready` 를 true 로. 메뉴 숨김은 편의 — 권한 판정은 서버(API 마다 403).
// 정해진 것(ADR-0068, 2026-11-17): 기본 백오피스의 라이더 운영 화면을 이 앱으로 옮긴다, 관제는 RIDER_OPS·OPERATOR_ADMIN 만,
// 운행 중 라이더의 현재 위치만(이동 이력 없음), 10초마다 다시 불러오기.
import { messages as m } from '../shared/messages';

export type MenuKey = keyof typeof m.menus;
export type GroupKey = keyof typeof m.groups;

/** 업무 영역 — 전체 백오피스로 넓힐 때 order·product·inventory 등을 더한다 */
export type Domain = 'rider' | 'delivery' | 'support';

export interface MenuItem {
  readonly key: MenuKey;
  /** 경로(`/<segment>`) */
  readonly segment: string;
  /** 화면을 만들었다(false 면 "준비 중") */
  readonly ready: boolean;
  /** 서버 API 가 있는 기능 */
  readonly apiReady: readonly string[];
  /** 서버 API 가 아직 없거나 계약만 있는 기능 */
  readonly apiMissing: readonly string[];
}

export interface MenuGroup {
  readonly key: GroupKey;
  readonly domain: Domain;
  readonly items: readonly MenuItem[];
}

const item = (key: MenuKey, segment: string, ready = true): MenuItem => ({ key, segment, ready, apiReady: [], apiMissing: [] });

export const navGroups: readonly MenuGroup[] = [
  {
    key: 'riders',
    domain: 'rider',
    items: [item('dashboard', 'dashboard'), item('signups', 'signups'), item('riders', 'riders'), item('restrictionReviews', 'restriction-reviews')],
  },
  { key: 'deliveries', domain: 'delivery', items: [item('deliveries', 'deliveries')] },
  { key: 'control', domain: 'rider', items: [item('riderMap', 'control')] },
  { key: 'support', domain: 'support', items: [item('helpRequests', 'help-requests'), item('cases', 'cases')] },
  { key: 'settlement', domain: 'rider', items: [item('earnings', 'earnings')] },
];

export const allMenus: readonly MenuItem[] = navGroups.flatMap((g) => g.items);

export const menuPath = (segment = allMenus[0]!.segment) => `/${segment}`;

/** 주소의 첫 마디로 지금 메뉴를 찾는다(상단 제목) */
export const menuOfPath = (pathname: string): MenuItem | undefined => {
  const first = pathname.split('/').filter(Boolean)[0] ?? '';
  return allMenus.find((menu) => menu.segment === first);
};

export const groupOf = (menu: MenuItem): MenuGroup => navGroups.find((g) => g.items.includes(menu))!;

/** 이 앱의 주 역할. 없으면 막지 않고 안내만(판정은 서버, API 마다 403) */
export const RIDER_APP_ROLES: readonly string[] = ['RIDER_OPS', 'OPERATOR_ADMIN'];
export const hasRiderAppRole = (roles: readonly string[]) => roles.some((r) => RIDER_APP_ROLES.includes(r));
