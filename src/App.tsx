import { Routes, Route, Navigate } from 'react-router-dom';
import StoreLayout from './store/StoreLayout.tsx';
import Home from './store/Home.tsx';
import Catalog from './store/Catalog.tsx';
import Product from './store/Product.tsx';
import Cart from './store/Cart.tsx';
import Checkout from './store/Checkout.tsx';
import OrderConfirmed from './store/OrderConfirmed.tsx';
import Account from './store/Account.tsx';
import OrderDetail from './store/OrderDetail.tsx';
import OrderLookup from './store/OrderLookup.tsx';
import { CartProvider } from './store/cart-state.tsx';
import StaffLayout from './staff/StaffLayout.tsx';
import Settings from './staff/Settings.tsx';
import Tickets from './staff/Tickets.tsx';
import Orders from './staff/Orders.tsx';
import Stock from './staff/Stock.tsx';
import Returns from './staff/Returns.tsx';
import PromoCodes from './staff/PromoCodes.tsx';
import DevTools from './staff/DevTools.tsx';

export default function App() {
  return (
    <CartProvider>
      <Routes>
        <Route path="/dev" element={<Navigate to="/staff/dev" replace />} />
        <Route path="/staff" element={<StaffLayout />}>
          <Route index element={<Navigate to="/staff/tickets" replace />} />
          <Route path="tickets" element={<Tickets />} />
          <Route path="tickets/:id" element={<Tickets />} />
          <Route path="orders" element={<Orders />} />
          <Route path="orders/:id" element={<Orders />} />
          <Route path="stock" element={<Stock />} />
          <Route path="returns" element={<Returns />} />
          <Route path="promo-codes" element={<PromoCodes />} />
          <Route path="dev" element={<DevTools />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        <Route element={<StoreLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/catalog" element={<Catalog />} />
          <Route path="/product/:slug" element={<Product />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/order-confirmed/:number" element={<OrderConfirmed />} />
          <Route path="/account" element={<Account />} />
          <Route path="/account/orders/:number" element={<OrderDetail />} />
          <Route path="/order-lookup" element={<OrderLookup />} />
          <Route path="*" element={<Home />} />
        </Route>
      </Routes>
    </CartProvider>
  );
}
