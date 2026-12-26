import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiRequestError } from '../api.ts';
import { useSession } from './session.tsx';
import { errorMessage, type Order } from './lib.ts';
import { Loading } from './ui.tsx';
import OrderView from './OrderView.tsx';
import { AuthForms } from './Account.tsx';

export default function OrderDetail() {
  const { number = '' } = useParams();
  const { customer, loading } = useSession();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ order: Order }>(`/account/orders/${encodeURIComponent(number)}`);
      setOrder(r.order); setError(null);
    } catch (e) {
      setError(e instanceof ApiRequestError && e.status === 401 ? null : errorMessage(e));
    }
  }, [number]);

  useEffect(() => {
    if (loading) return;
    setOrder(null);
    if (customer) void load();
  }, [customer, loading, load]);

  if (loading) return <Loading />;
  if (!customer) {
    return (
      <div className="account-page">
        <div className="account-intro">
          <h1>Sign in to see order {number}</h1>
          <p className="muted">Ordered as a guest? Use <Link to={`/order-lookup?number=${encodeURIComponent(number)}`}>Order lookup</Link>.</p>
        </div>
        <AuthForms />
      </div>
    );
  }
  if (error) {
    return (
      <div className="page-narrow center-block">
        <h1>Order {number}</h1>
        <p className="error-box">{error}</p>
        <Link to="/account" className="btn">Back to account</Link>
      </div>
    );
  }
  if (!order) return <Loading />;
  return (
    <div className="order-page">
      <Link to="/account" className="back-link">← All orders</Link>
      <OrderView order={order} reload={load} />
    </div>
  );
}
