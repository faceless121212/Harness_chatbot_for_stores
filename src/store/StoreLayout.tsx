import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import ClockBanner from '../ClockBanner.tsx';
import { useCart } from './cart-state.tsx';
import { SessionProvider, useSession } from './session.tsx';
import ChatWidget from './ChatWidget.tsx';
import './store.css';

function Header() {
  const { count } = useCart();
  const { customer } = useSession();
  return (
    <header className="store-header">
      <Link to="/" className="wordmark">Lacehouse</Link>
      <nav className="store-nav" aria-label="Main">
        <NavLink to="/catalog">Catalog</NavLink>
        <NavLink to="/order-lookup">Order lookup</NavLink>
        <NavLink to="/account" className="nav-account">
          {customer ? <><span className="nav-avatar" aria-hidden>{customer.name.slice(0, 1).toUpperCase()}</span>{customer.name.split(' ')[0]}</> : 'Account'}
        </NavLink>
        <NavLink to="/cart" className="nav-cart">
          Cart <span className={`nav-count${count ? ' has' : ''}`}>{count}</span>
        </NavLink>
      </nav>
    </header>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

export default function StoreLayout() {
  return (
    <SessionProvider>
      <div className="store">
        <ClockBanner />
        <ScrollToTop />
        <Header />
        <main className="store-main">
          <Outlet />
        </main>
        <footer className="store-footer">
          <div className="footer-cols">
            <div>
              <div className="wordmark small">Lacehouse</div>
              <p className="muted small">Sneakers picked in Prague. Courier delivery across the EU, Switzerland, the UK, Norway and the US.</p>
            </div>
            <div className="footer-links">
              <Link to="/catalog">Catalog</Link>
              <Link to="/order-lookup">Order lookup</Link>
              <Link to="/account">Account</Link>
              <Link to="/cart">Cart</Link>
            </div>
          </div>
          <div className="footer-bottom">
            <span>Lacehouse · Prague</span>
            <Link to="/staff">Staff panel</Link>
          </div>
        </footer>
        <ChatWidget />
      </div>
    </SessionProvider>
  );
}
