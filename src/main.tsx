import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AuthGate } from './components/AuthGate';
import { initRepository } from './data/client';
import { Layout } from './components/Layout';
import { ConfirmProvider } from './components/ui/confirm';
import './index.css';
import { CalendarPage } from './pages/CalendarPage';
import { Dashboard } from './pages/Dashboard';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudentDetail } from './pages/StudentDetail';
import { StudentsPage } from './pages/StudentsPage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: true, retry: 1 } },
});

const routes = [
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Dashboard /> },
      { path: '/students', element: <StudentsPage /> },
      { path: '/students/:id', element: <StudentDetail /> },
      { path: '/calendar', element: <CalendarPage /> },
      { path: '/history', element: <HistoryPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '*', element: <Dashboard /> },
    ],
  },
];
// The single-file demo build has no server (and may run in a sandboxed frame) → in-memory routing.
const router = import.meta.env.MODE === 'demo' ? createMemoryRouter(routes) : createBrowserRouter(routes);

const root = createRoot(document.getElementById('root')!);
root.render(<Splash text="Đang tải dữ liệu…" />);

function Splash({ text, retry }: { text: string; retry?: boolean }) {
  return (
    <div className="grid min-h-dvh place-items-center p-6 text-center text-sm text-slate-500">
      <div>
        <p>{text}</p>
        {retry && (
          <button className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-white" onClick={() => window.location.reload()}>
            Thử lại
          </button>
        )}
      </div>
    </div>
  );
}

initRepository()
  .then(() => root.render(<App />))
  .catch((e) => root.render(<Splash text={e instanceof Error ? e.message : 'Không tải được dữ liệu.'} retry />));

function App() {
  return (
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ConfirmProvider>
        <AuthGate>
          <RouterProvider router={router} />
        </AuthGate>
        <Toaster position="top-center" richColors closeButton />
      </ConfirmProvider>
    </QueryClientProvider>
  </StrictMode>
  );
}
