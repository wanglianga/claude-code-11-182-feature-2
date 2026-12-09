import { useEffect, useState } from 'react';
import { LangProvider, SessionProvider, StoreProvider, useSession, useLang } from './state/store';
import Header from './components/Header';
import LoginPage from './pages/LoginPage';
import CustomerPage from './pages/CustomerPage';
import StaffPage from './pages/StaffPage';
import DispatcherPage from './pages/DispatcherPage';
import CrossWorkbench from './cross/CrossWorkbench';
import { isCrossHash } from './cross/router';

function FooterNote() {
  const { t } = useLang();
  return (
    <footer className="footer-note" data-testid="footer-note">
      {t('common.demoNote')}
    </footer>
  );
}

function Shell() {
  const { session } = useSession();
  const [authView, setAuthView] = useState<'customer' | 'login'>('customer');
  const [hash, setHash] = useState<string>(() => window.location.hash);

  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  // 异站还车是独立 hash 工作台（位图/确认/历史可独立打开、可收藏书签）。
  if (isCrossHash(hash)) {
    return (
      <div className="app-shell">
        <Header onStaffEntry={() => setAuthView('login')} />
        <CrossWorkbench />
        <FooterNote />
      </div>
    );
  }

  let page: React.ReactNode;
  if (session?.role === 'staff') {
    page = <StaffPage />;
  } else if (session?.role === 'dispatcher') {
    page = <DispatcherPage />;
  } else if (authView === 'login') {
    page = <LoginPage onBack={() => setAuthView('customer')} />;
  } else {
    page = <CustomerPage onOpenStaff={() => setAuthView('login')} />;
  }

  return (
    <div className="app-shell">
      <Header onStaffEntry={() => setAuthView('login')} />
      {page}
      <FooterNote />
    </div>
  );
}

export default function App() {
  return (
    <LangProvider>
      <SessionProvider>
        <StoreProvider>
          <Shell />
        </StoreProvider>
      </SessionProvider>
    </LangProvider>
  );
}
