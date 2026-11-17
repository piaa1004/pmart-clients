// 라이더 백오피스 뼈대(2026-11-17, PC 1): 직원 로그인·세션·메뉴 자리. 메뉴 화면(관제 등)은 delivery 영역(PC 5)이 채운다.
import { UiTextProvider } from '@pmart/web-ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createBrowserRouter, createMemoryRouter, Link, Navigate, NavLink, Outlet, RouterProvider, useLocation } from 'react-router';

import { env } from '../env';
import { CasesMenu } from '../features/cases/CasePages';
import { ControlMenu } from '../features/control/ControlPage';
import { DashboardMenu } from '../features/dashboard/DashboardPage';
import { DeliveriesMenu } from '../features/deliveries/DeliveryPages';
import { EarningsMenu } from '../features/earnings/EarningsPages';
import { HelpRequestsMenu } from '../features/helpRequests/HelpRequestPages';
import { PreparingPage } from '../features/menus/PreparingPage';
import { RestrictionReviewsMenu } from '../features/riders/RestrictionReviewPage';
import { RidersMenu } from '../features/riders/RiderPages';
import { LoginCallbackPage, LoginPage } from '../features/session/LoginPage';
import { SessionPage } from '../features/session/SessionPage';
import { SignupsMenu } from '../features/signups/SignupPages';
import { messages as m } from '../shared/messages';
import { allMenus, groupOf, hasRiderAppRole, menuOfPath, menuPath, navGroups, type MenuItem } from './nav';
import { RequireSession, SessionProvider, useSession } from './SessionContext';

/**
 * 공통 레이아웃(전체 백오피스로 넓힐 때 그대로 쓰는 틀): 왼쪽 메뉴(묶음 → 메뉴), 위쪽 머리줄(지금 위치 · 운영자 · 역할 · 내 세션),
 * 본문. 좁은 화면에서는 왼쪽 메뉴가 위로 올라간다.
 */
function Layout() {
  const { session } = useSession();
  const { pathname } = useLocation();
  const current = menuOfPath(pathname);
  return (
    <div className="flex min-h-screen flex-col bg-base-200 md:flex-row">
      <aside className="shrink-0 bg-base-100 shadow-sm md:w-56">
        <div className="p-4">
          <Link to="/" className="text-lg font-bold" aria-label={m.goHome}>
            {m.appTitle}
          </Link>
          {env.isMock && <span className="badge badge-outline ml-2">{m.mockBadge}</span>}
        </div>
        <ul className="menu w-full">
          {!session && (
            <li>
              <NavLink to="/login">{m.nav.login}</NavLink>
            </li>
          )}
          {session &&
            navGroups.map((g) => (
              <li key={g.key}>
                <details open>
                  <summary>{m.groups[g.key]}</summary>
                  <ul>
                    {g.items.map((menu) => (
                      <li key={menu.key}>
                        <NavLink to={menuPath(menu.segment)}>{m.menus[menu.key]}</NavLink>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
        </ul>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {session && (
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-base-300 bg-base-100 px-6 py-3">
            <p className="text-sm opacity-70" data-testid="page-title">
              {current ? `${m.groups[groupOf(current).key]} › ${m.menus[current.key]}` : m.appTitle}
            </p>
            <div className="flex items-center gap-3 text-sm">
              <span className="font-mono" data-testid="operator">
                {session.subject}
              </span>
              <span className="badge badge-ghost badge-sm" title={m.header.roles}>
                {session.roles.join(', ')}
              </span>
              <NavLink className="link text-xs" to="/session">
                {m.header.mySession}
              </NavLink>
            </div>
          </header>
        )}
        <main className="min-w-0 flex-1 space-y-4 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** 메뉴 하나. 주 역할(RIDER_OPS·OPERATOR_ADMIN)이 없으면 막지 않고 안내만 — 판정은 서버 */
function MenuScope({ menu }: { readonly menu: MenuItem }) {
  const { session } = useSession();
  if (!session) return null;
  return (
    <>
      {!hasRiderAppRole(session.roles) && (
        <p role="note" className="alert alert-warning text-sm">
          {m.noRiderRole}
        </p>
      )}
      <MenuPage menu={menu} />
    </>
  );
}

/** 메뉴 → 화면. 아직 만들지 않은 메뉴는 "준비 중" */
function MenuPage({ menu }: { readonly menu: MenuItem }) {
  if (!menu.ready) return <PreparingPage menu={menu} />;
  switch (menu.key) {
    case 'dashboard':
      return <DashboardMenu menuKey={menu.key} />;
    case 'signups':
      return <SignupsMenu menuKey={menu.key} />;
    case 'riders':
      return <RidersMenu menuKey={menu.key} />;
    case 'restrictionReviews':
      return <RestrictionReviewsMenu menuKey={menu.key} />;
    case 'deliveries':
      return <DeliveriesMenu />;
    case 'riderMap':
      return <ControlMenu menuKey={menu.key} />;
    case 'helpRequests':
      return <HelpRequestsMenu menuKey={menu.key} />;
    case 'cases':
      return <CasesMenu />;
    case 'earnings':
      return <EarningsMenu menuKey={menu.key} />;
  }
}

const guarded = (element: ReactNode) => <RequireSession>{element}</RequireSession>;

const routes = [
  { path: '/login', element: <LoginPage /> },
  // employee-auth 복귀 주소(백엔드 허용 목록의 <출처>/auth/callback)
  { path: '/auth/callback', element: <LoginCallbackPage /> },
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: guarded(<Navigate to={menuPath()} replace />) },
      { path: 'session', element: guarded(<SessionPage />) },
      // 메뉴 아래 화면(목록·상세)은 메뉴 화면이 자기 Routes 로 나눈다
      ...allMenus.map((menu) => ({ path: `${menu.segment}/*`, element: guarded(<MenuScope menu={menu} />) })),
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

/** 재시도는 pmartFetch(429·retryable) 규칙만 따른다. TanStack Query 의 자동 재시도는 끈다. */
export function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

export function App({
  queryClient = createQueryClient(),
  memory = false,
  initialPath = '/',
  initialToken,
}: {
  readonly queryClient?: QueryClient;
  readonly memory?: boolean;
  readonly initialPath?: string;
  /** 테스트에서 바로 세션을 시작한다. */
  readonly initialToken?: string;
}) {
  const router = memory ? createMemoryRouter(routes, { initialEntries: [initialPath] }) : createBrowserRouter(routes);
  return (
    <QueryClientProvider client={queryClient}>
      <UiTextProvider problem={m.problem} reason={m.reason}>
        <SessionProvider {...(initialToken ? { initialToken } : {})}>
          <RouterProvider router={router} />
        </SessionProvider>
      </UiTextProvider>
    </QueryClientProvider>
  );
}
