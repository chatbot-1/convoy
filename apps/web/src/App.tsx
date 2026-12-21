import { lazy, Suspense, useEffect } from 'react';
import { Outlet, ScrollRestoration, useLocation, useRouteError, type RouteObject } from 'react-router';
import { Notifications } from './components/Notifications';
import { Spinner, ButtonLink } from './components/ui';
import { Mark } from './components/Logo';
import Home from './pages/Home';

const NewRide = lazy(() => import('./pages/NewRide'));
const Join = lazy(() => import('./pages/Join'));
const RidePage = lazy(() => import('./pages/RidePage'));
const Record = lazy(() => import('./pages/Record'));
const ReplayPage = lazy(() => import('./pages/ReplayPage'));

function Shell() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.documentElement.dataset.route = pathname.split('/')[1] || 'home';
  }, [pathname]);
  return (
    <>
      <Suspense fallback={<PageLoading />}>
        <Outlet />
      </Suspense>
      <Notifications />
      <ScrollRestoration />
    </>
  );
}

export function PageLoading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="grid min-h-dvh place-items-center" role="status">
      <span className="flex items-center gap-3 text-fog">
        <Spinner />
        {label}
      </span>
    </div>
  );
}

export function NotFound({ title = 'Nothing on this road', body = 'The link may be mistyped, or the ride was deleted by its organizer.' }: { title?: string; body?: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-start justify-center gap-6 px-6">
      <Mark size={44} />
      <h1 className="display text-5xl font-extrabold text-stone">{title}</h1>
      <p className="text-lg text-mist">{body}</p>
      <ButtonLink to="/" variant="primary" size="lg">
        Go to your rides
      </ButtonLink>
    </main>
  );
}

function RouteError() {
  const err = useRouteError() as Error | undefined;
  return <NotFound title="This page hit a pothole" body={err?.message ? `${err.message}. Reload to try again.` : 'Reload the page to try again.'} />;
}

export const routes: RouteObject[] = [
  {
    element: <Shell />,
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/new', element: <NewRide /> },
      { path: '/join/:code', element: <Join /> },
      { path: '/r/:id', element: <RidePage /> },
      { path: '/r/:id/record', element: <Record /> },
      { path: '/r/:id/replay', element: <ReplayPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];
