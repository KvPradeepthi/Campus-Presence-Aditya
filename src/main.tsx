import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { Toaster } from 'sonner';
import App from './App';
import { AuthProvider } from '@/contexts/AuthContext';
import { supabaseConfigured } from '@/lib/supabase';
import './styles/index.css';
import { startLiquidPointer } from '@/lib/liquidPointer';
import { startSmoothScroll } from '@/lib/smoothScroll';

startLiquidPointer();
startSmoothScroll();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 30_000 } },
});

function MissingConfig() {
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 560, margin: '80px auto', padding: 24 }}>
      <h1 style={{ fontSize: 22, fontWeight: 700 }}>Campus Presence is not configured</h1>
      <p style={{ marginTop: 8, color: '#6B6A5E' }}>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> (see <code>.env.example</code>) and rebuild.</p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {supabaseConfigured ? (
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="user">
          <AuthProvider>
            <App />
            <Toaster position="top-center" richColors closeButton toastOptions={{ style: { fontFamily: "'Jost Variable', sans-serif", backdropFilter: 'blur(18px) saturate(180%)', WebkitBackdropFilter: 'blur(18px) saturate(180%)', borderRadius: 16, boxShadow: '0 12px 36px -12px rgb(0 0 0 / 0.18)' } }} />
          </AuthProvider>
        </MotionConfig>
      </QueryClientProvider>
    ) : (
      <MissingConfig />
    )}
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
